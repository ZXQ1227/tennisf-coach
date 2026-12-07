'use strict'
const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const core = require('./core')
const { id, optional, markDirty } = require('./signals')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const PAGE_SIZE = 100
const MAX_RECORDS = 5000
const PLAN_TTL_MS = 30 * 60 * 1000
const MAX_JOB_ATTEMPTS = 5
const REQUIRED_COLLECTIONS = ['players', 'workouts', 'training_sessions', 'match_results', 'player_profiles', 'player_profile_state', 'profile_update_jobs', 'training_recommendations']

/** Deployment probe reads only a reserved, nonexistent ID and never returns personal records. */
async function health() {
  const unavailable = []
  for (const name of REQUIRED_COLLECTIONS) {
    try { await db.collection(name).where({ _id: '__player_data_readiness_probe__' }).limit(1).get() }
    catch (error) { unavailable.push(name) }
  }
  return { success: true, ready: unavailable.length === 0, serviceVersion: '2026-11-05', ruleVersion: core.RULE_VERSION, unavailableCollections: unavailable }
}

/** Paginate explicitly; never publish a silently truncated personal archive. */
async function all(collection, filter) {
  const rows = []
  for (let offset = 0; offset < MAX_RECORDS; offset += PAGE_SIZE) {
    const page = await db.collection(collection).where(filter).orderBy('_id', 'asc').skip(offset).limit(PAGE_SIZE).get()
    rows.push(...page.data)
    if (page.data.length < PAGE_SIZE) return rows
  }
  throw new Error('记录量超过当前重算上限，请联系维护者处理，旧档案仍保留')
}

async function acknowledge(playerId, seq) {
  try { await db.collection('profile_update_jobs').where({ playerId, changeSeq: db.command.lte(seq) }).update({ data: { status: 'applied', appliedAt: Date.now() } }) }
  catch (error) { console.error('[playerData] job acknowledgement pending:', error.message) }
}

/** Publish only if the source sequence still matches; old workers cannot overwrite newer profiles. */
async function context(playerId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    // Read the sequence before facts so a concurrent edit cannot be tagged with its newer sequence.
    const state = await optional(db.collection('player_profile_state').doc(id(playerId))) || { changeSeq: 0 }
    const player = await optional(db.collection('players').doc(playerId))
    if (!player) throw new Error('请先完成球员档案')
    const saved = await optional(db.collection('player_profiles').doc(id(playerId)))
    if (saved && saved.appliedChangeSeq === state.changeSeq && saved.validUntil > Date.now() && saved.ruleVersion === core.RULE_VERSION && saved.selfReportRevision === (player.selfReportRevision || 0)) { await acknowledge(playerId, state.changeSeq); return { player, profile: saved } }
    const [sessions, matches, workouts] = await Promise.all([
      all('training_sessions', { _openid: playerId }),
      all('match_results', { participantIds: playerId }),
      all('workouts', { _openid: playerId })
    ])
    const known = new Set(sessions.map(s => s.sessionId))
    for (const snapshot of player.scoreSnapshots || []) {
      const data = snapshot.sessionData || {}
      if (data.elapsed < 0) continue
      if (!snapshot.sessionId || known.has(snapshot.sessionId) || !Number.isFinite(data.elapsed) || !Number.isFinite(snapshot.timestamp)) continue
      known.add(snapshot.sessionId)
      sessions.push({ sessionId: snapshot.sessionId, trainingType: data.trainingType || 'free', durationSec: data.elapsed, swingCount: Number.isFinite(data.swingCount) && data.swingCount >= 0 ? data.swingCount : null, occurredAt: snapshot.timestamp, drills: [], status: 'completed', source: 'legacy_snapshot' })
    }
    const profile = core.buildProfile(Object.assign({}, player, { playerId }), sessions, matches, workouts, Date.now())
    profile.selfReportRevision = player.selfReportRevision || 0
    profile.historyScope = '新模型运动记录及有稳定会话标识的历史训练摘要；旧比赛未批量迁移。'

    let published = false
    await db.runTransaction(async function(tx) {
      published = false
      const stateRef = tx.collection('player_profile_state').doc(id(playerId))
      const storedState = await optional(stateRef)
      const latest = storedState || { changeSeq: 0 }
      if (latest.changeSeq !== state.changeSeq) return
      const ref = tx.collection('player_profiles').doc(id(playerId))
      const current = await optional(ref)
      if (current && current.appliedChangeSeq === state.changeSeq && current.validUntil > Date.now() && current.ruleVersion === core.RULE_VERSION) {
        Object.assign(profile, current)
        delete profile._id
        published = true
        return
      }
      profile.profileVersion = (current && current.profileVersion || 0) + 1
      profile.appliedChangeSeq = state.changeSeq
      if (!storedState) await stateRef.set({ data: { playerId, changeSeq: 0, updatedAt: Date.now() } })
      await ref.set({ data: profile })
      published = true
    })
    if (published) {
      // Pending jobs are an audit/outbox, not the source of truth. A failed acknowledgement is retryable.
      await acknowledge(playerId, state.changeSeq)
      return { player, profile }
    }
  }
  throw new Error('记录正在更新，请稍后重试')
}

/** Atomically save a full session and invalidate its owner, using an enduring session key. */
async function saveTraining(playerId, event) {
  const now = Date.now()
  const record = core.validateTraining(event.session, now)
  const revision = event.revision == null ? 1 : event.revision
  if (!Number.isInteger(revision) || revision < 1) throw new Error('训练版本无效')
  const digest = crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex')
  let duplicate = false
  await db.runTransaction(async function(tx) {
    duplicate = false
    const ref = tx.collection('training_sessions').doc(id(playerId + ':' + record.sessionId))
    const existing = await optional(ref)
    if (existing && existing.revision === revision && existing.digest === digest && existing.status !== 'void') { duplicate = true; return }
    if (revision !== (existing ? existing.revision + 1 : 1)) throw new Error('训练记录已变更，请刷新后重试')
    if (record.recommendationId) {
      const rec = await optional(tx.collection('training_recommendations').doc(record.recommendationId))
      if (!rec || rec.playerId !== playerId || !rec.startedAt) throw new Error('训练建议尚未确认开始')
      if (rec.plan.type !== record.trainingType) throw new Error('训练类型与建议不一致')
      if (record.drills.some(d => !rec.plan.protocol || d.protocolId !== rec.plan.protocol.id)) throw new Error('训练结果与协议不一致')
      if (rec.completedSessionId && rec.completedSessionId !== record.sessionId) throw new Error('本次建议已关联其他训练')
      await tx.collection('training_recommendations').doc(record.recommendationId).update({ data: { completedAt: now, completedSessionId: record.sessionId } })
    }
    await ref.set({ data: Object.assign({}, record, { _openid: playerId, revision, digest, status: 'completed', updatedAt: now, createdAt: existing ? existing.createdAt : now }) })
    await markDirty(tx, [playerId], 'training:' + record.sessionId + ':' + revision, now)
  })
  let profileStatus = 'updating'
  try { await context(playerId); profileStatus = 'ready' } catch (error) { console.error('[playerData] projection pending:', error.message) }
  return { success: true, duplicate, sessionId: record.sessionId, revision, profileStatus }
}

async function voidTraining(playerId, event) {
  if (typeof event.sessionId !== 'string' || !Number.isInteger(event.revision)) throw new Error('缺少训练标识或版本')
  await db.runTransaction(async function(tx) {
    const ref = tx.collection('training_sessions').doc(id(playerId + ':' + event.sessionId))
    const row = await optional(ref)
    if (!row) throw new Error('训练不存在')
    if (row.status === 'void') return
    if (row.revision !== event.revision) throw new Error('训练记录已变更，请刷新')
    await ref.update({ data: { status: 'void', revision: row.revision + 1, updatedAt: Date.now() } })
    await markDirty(tx, [playerId], 'training:' + row.sessionId + ':void:' + row.revision, Date.now())
  })
  return { success: true }
}

/** Read current facts at preparation; keep each accepted plan immutable during training. */
async function recommendation(playerId, event) {
  const { player, profile } = await context(playerId)
  const options = event.options || {}
  const safe = { trainingType: options.trainingType, availableMinutes: options.availableMinutes, hasCourt: options.hasCourt !== false, hasPartner: options.hasPartner !== false, discomfort: options.discomfort === true }
  const plan = core.recommend(profile, player, safe)
  const recommendationId = id(playerId + ':' + profile.appliedChangeSeq + ':' + crypto.randomBytes(16).toString('hex'))
  const ref = db.collection('training_recommendations').doc(recommendationId)
  await ref.set({ data: { playerId, profileSeq: profile.appliedChangeSeq, profileVersion: profile.profileVersion, plan, createdAt: Date.now(), expiresAt: Date.now() + PLAN_TTL_MS } })
  return { success: true, plan, recommendationId, profile }
}

async function startRecommendation(playerId, event) {
  const latestContext = await context(playerId)
  let plan
  await db.runTransaction(async function(tx) {
    const row = await optional(tx.collection('training_recommendations').doc(String(event.recommendationId || '')))
    if (!row || row.playerId !== playerId) throw new Error('训练建议不存在')
    const state = await optional(tx.collection('player_profile_state').doc(id(playerId))) || { changeSeq: 0 }
    if (row.expiresAt < Date.now() || row.profileSeq !== state.changeSeq || row.profileVersion !== latestContext.profile.profileVersion) throw new Error('档案已更新，请刷新训练建议')
    if (row.plan.status !== 'ready') throw new Error('请先确认身体状态')
    if (row.startedAt) throw new Error('本次建议已开始，请重新生成')
    await tx.collection('training_recommendations').doc(String(event.recommendationId)).update({ data: { startedAt: Date.now() } })
    plan = row.plan
  })
  return { success: true, plan }
}

async function processJobs() {
  const startedAt = Date.now()
  const rows = await db.collection('profile_update_jobs').where({ status: 'pending', nextAttemptAt: db.command.lte(startedAt) }).limit(20).get()
  const expired = await db.collection('player_profiles').where({ validUntil: db.command.lte(startedAt) }).limit(10).get()
  const ids = Array.from(new Set(rows.data.map(r => r.playerId).concat(expired.data.map(r => r.playerId))))
  const results = []
  for (const playerId of ids) {
    if (Date.now() - startedAt > 45000) break
    try { await context(playerId); results.push({ success: true }) } catch (error) {
      console.error('[playerData] retry:', error.message)
      results.push({ success: false })
      for (const row of rows.data.filter(r => r.playerId === playerId)) {
        const attempts = (row.attempts || 0) + 1
        await db.collection('profile_update_jobs').doc(row._id).update({ data: {
          attempts, status: attempts >= MAX_JOB_ATTEMPTS ? 'failed' : 'pending',
          lastAttemptAt: Date.now(), nextAttemptAt: Date.now() + Math.min(3600000, 300000 * Math.pow(2, attempts - 1))
        } })
      }
    }
  }
  return { processed: results.length, failed: results.filter(r => !r.success).length }
}

exports.main = async function(event) {
  event = event || {}
  const { OPENID } = cloud.getWXContext()
  try {
    if (event.action === 'health') return await health()
    if (event.Type === 'Timer' && event.TriggerName === 'profile-refresh' && !OPENID) return await processJobs()
    if (!OPENID) return { error: '请先登录' }
    switch (event.action) {
      case 'saveTraining': return await saveTraining(OPENID, event)
      case 'voidTraining': return await voidTraining(OPENID, event)
      case 'recommend': return await recommendation(OPENID, event)
      case 'start': return await startRecommendation(OPENID, event)
      case 'sessions': { const rows = await all('training_sessions', { _openid: OPENID }); return { success: true, sessions: rows.filter(s => s.status !== 'void').sort((a, b) => b.occurredAt - a.occurredAt), voidedSessionIds: rows.filter(s => s.status === 'void').map(s => s.sessionId) } }
      case 'matches': {
        const rows = await all('match_results', { participantIds: OPENID })
        return { success: true, matches: rows.filter(m => ['completed', 'interrupted'].includes(m.status)).map(m => ({ matchId: m.matchId, postId: m.postId, matchNo: m.matchNo, teamA: m.teamA, teamB: m.teamB, sets: m.sets, winner: m.winner, status: m.status, occurredAt: m.occurredAt, durationSec: m.durationSec, format: m.format, myTeam: (m.teamAPlayerIds || []).includes(OPENID) ? 'A' : (m.teamBPlayerIds || []).includes(OPENID) ? 'B' : null })) }
      }
      case 'context': { const value = await context(OPENID); return { success: true, profile: value.profile } }
      default: return { error: '不支持的操作' }
    }
  } catch (error) { console.error('[playerData]', error.message); return { error: error.message || '档案服务暂不可用' } }
}

exports.__test = { context, saveTraining, recommendation, startRecommendation, voidTraining }
