'use strict'
const assert = require('assert')
const Module = require('module')
const { createDb } = require('./helpers/fake-cloud')
const db = createDb()
let owner = 'p1'
const original = Module._load
Module._load = function(name) {
  if (name === 'wx-server-sdk') return { init() {}, database: () => db, getWXContext: () => ({ OPENID: owner }) }
  return original.apply(this, arguments)
}
const api = require('../cloudfunctions/playerData')
const scoreApi = require('../cloudfunctions/updateLiveScore')
const acceptApi = require('../cloudfunctions/respondInvite')
const cancelApi = require('../cloudfunctions/cancelPost')
const savePlayer = require('../cloudfunctions/savePlayer')
const S = require('../utils/scoring')
const { id } = require('../cloudfunctions/playerData/signals')
Module._load = original
let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }
const now = Date.now()
const session = key => ({ sessionId: key, trainingType: 'serve', trainingName: '发球', durationSec: 600, occurredAt: now, swingCount: null, drills: [{ protocolId: 'serve.in.v1', attempts: 20, successes: 14 }] })
async function call(action, data) { return api.main(Object.assign({ action }, data || {})) }
function seed() { db.tables = { players: { p1: { nickname: 'one', ntrpLevel: '3.0', goals: ['提升发球威胁'], injuries: [] }, p2: { nickname: 'two', injuries: [] } } }; owner = 'p1'; db.failure = null }
async function run() {
  seed()
  await test('训练保存与更新任务同一事务；纯时长和质量记录进入档案', async () => {
    const saved = await call('saveTraining', { session: session('session-1') })
    assert.strictEqual(saved.success, true); assert.strictEqual(saved.profileStatus, 'ready')
    const result = await call('context'); assert.strictEqual(result.profile.activity.trainingSessions28d, 1)
    assert.strictEqual(result.profile.capabilities.serve.metrics[0].value, .7)
    assert.strictEqual(Object.values(db.tables.profile_update_jobs)[0].status, 'applied')
  })
  await test('重复提交不增加记录或版本；并发相同提交仍只有一条', async () => {
    const before = (await call('context')).profile.profileVersion
    const responses = await Promise.all([call('saveTraining', { session: session('session-1') }), call('saveTraining', { session: session('session-1') })])
    assert.ok(responses.every(r => r.duplicate)); assert.strictEqual(Object.keys(db.tables.training_sessions).length, 1)
    assert.strictEqual((await call('context')).profile.profileVersion, before)
  })
  await test('旧版本修改被拒绝，显式下一版本替换贡献而非累加', async () => {
    const changed = session('session-1'); changed.durationSec = 1200
    assert.match((await call('saveTraining', { session: changed })).error, /已变更/)
    assert.strictEqual((await call('saveTraining', { session: changed, revision: 2 })).success, true)
    assert.strictEqual((await call('context')).profile.activity.trainingMinutes28d, 20)
  })
  await test('任务持久化失败会回滚训练事实，不能报告保存成功', async () => {
    db.failure = (table, op) => table === 'profile_update_jobs' && op === 'set'
    const result = await call('saveTraining', { session: session('session-fail') })
    assert.ok(result.error); assert.ok(!db.tables.training_sessions[id('p1:session-fail')]); db.failure = null
  })
  await test('作废原记录后，下次档案重算撤回贡献', async () => {
    assert.strictEqual((await call('voidTraining', { sessionId: 'session-1', revision: 2 })).success, true)
    assert.strictEqual((await call('context')).profile.activity.trainingSessions28d, 0)
  })
  await test('请求内伪造其他玩家ID不能读取其档案', async () => {
    const value = await call('context', { playerId: 'p2', openId: 'p2' }); assert.strictEqual(value.profile.playerId, 'p1')
    owner = ''; assert.ok((await call('context')).error); owner = 'p1'
  })
  await test('准备页建议引用档案，档案修改后旧建议不能开始', async () => {
    const rec = await call('recommend', { options: { trainingType: 'serve' } }); assert.strictEqual(rec.plan.mode, 'calibration')
    assert.strictEqual((await savePlayer.main({ goals: ['改善反手'] })).success, true)
    assert.match((await call('start', { recommendationId: rec.recommendationId })).error, /已更新/)
  })
  await test('确认开始后的计划可关联结果，协议错配被拒绝', async () => {
    const rec = await call('recommend', { options: { trainingType: 'serve' } })
    assert.strictEqual((await call('start', { recommendationId: rec.recommendationId })).success, true)
    const value = session('session-plan'); value.recommendationId = rec.recommendationId
    assert.strictEqual((await call('saveTraining', { session: value })).success, true)
    const bad = session('session-wrong'); bad.recommendationId = rec.recommendationId; bad.trainingType = 'forehand'; bad.drills = []
    assert.ok((await call('saveTraining', { session: bad })).error)
  })
  await test('单场完成在整个球局结束前更新双方，组织者未上场不计入', async () => {
    let ls = S.initLiveScore({ teamA: ['one'], teamB: ['two'], roster: [{ openid: 'p1', accepted: true }, { openid: 'p2', accepted: true }], ruleMode: 'quick' })
    for (let i = 0; i < 16; i++) ls = S.addPoint(ls, 'A')
    ls.v = 1
    db.tables.posts = { post1: { _openid: 'p1', joinerOpenids: ['p2'], liveScore: Object.assign({}, ls, { v: 0 }) } }
    const result = await scoreApi.main({ postId: 'post1', liveScore: ls, expectV: 0 })
    assert.strictEqual(result.success, true)
    const match = db.tables.match_results[id('post1:1')]
    assert.deepStrictEqual(match.participantIds, ['p1','p2'])
    owner = 'p2'; assert.strictEqual((await call('context')).profile.activity.singles28d, 1); owner = 'p1'
  })
  await test('冲突比分不覆盖已保存的比赛事实', async () => {
    const before = JSON.stringify(db.tables.match_results)
    const ls = Object.assign({}, db.tables.posts.post1.liveScore, { v: 1 })
    const conflict = await scoreApi.main({ postId: 'post1', liveScore: ls, expectV: 0 })
    assert.strictEqual(conflict.conflict, true); assert.strictEqual(JSON.stringify(db.tables.match_results), before)
  })
  await test('完成比赛后撤销最后一分会撤回完成结果，重赛完成可再次计入', async () => {
    const prior = db.tables.posts.post1.liveScore
    const undone = S.undoPoint(prior); undone.v = prior.v + 1
    assert.strictEqual((await scoreApi.main({ postId: 'post1', liveScore: undone, expectV: prior.v })).success, true)
    assert.strictEqual(db.tables.match_results[id('post1:1')].status, 'in_progress')
    assert.strictEqual((await call('context')).profile.activity.singles28d, 0)
    const redone = S.addPoint(undone, 'A'); redone.v = undone.v + 1
    assert.strictEqual((await scoreApi.main({ postId: 'post1', liveScore: redone, expectV: undone.v })).success, true)
    assert.strictEqual((await call('context')).profile.activity.singles28d, 1)
  })
  await test('接受历史邀请只认领实际上场身份，同名旁观者不获得结果', async () => {
    const row = db.tables.match_results[id('post1:1')]; row.participantIds = ['p1']
    db.tables.posts.post1.joinerOpenids = []
    db.tables.invitations = { invite1: { toOpenId: 'p2', toNickname: 'two', fromNickname: 'one', postId: 'post1', status: 'pending' } }
    owner = 'p2'; assert.strictEqual((await acceptApi.main({ inviteId: 'invite1', action: 'accept' })).ok, true)
    assert.ok(db.tables.match_results[id('post1:1')].participantIds.includes('p2')); owner = 'p1'
  })
  await test('取消球局使双方档案重算，不保留已取消的胜负', async () => {
    assert.strictEqual((await cancelApi.main({ postId: 'post1' })).success, true)
    assert.strictEqual((await call('context')).profile.activity.singles28d, 0)
    owner = 'p2'; assert.strictEqual((await call('context')).profile.activity.singles28d, 0); owner = 'p1'
  })
  await test('并发首次读取不会给同一份依据重复发布不同档案版本', async () => {
    seed()
    const values = await Promise.all([call('context'), call('context')])
    assert.strictEqual(values[0].profile.profileVersion, values[1].profile.profileVersion)
  })
  await test('已作废训练的ID会返回给历史适配器，避免旧快照重新出现', async () => {
    const value = session('void-legacy')
    await call('saveTraining', { session: value })
    await call('voidTraining', { sessionId: value.sessionId, revision: 1 })
    const rows = await call('sessions')
    assert.ok(rows.voidedSessionIds.includes(value.sessionId))
    assert.ok(!rows.sessions.some(s => s.sessionId === value.sessionId))
  })
  await test('已完成建议不能关联另一次训练，但原会话重试保持幂等', async () => {
    const rec = await call('recommend', { options: { trainingType: 'serve' } })
    await call('start', { recommendationId: rec.recommendationId })
    const first = session('plan-unique-1'); first.recommendationId = rec.recommendationId
    assert.strictEqual((await call('saveTraining', { session: first })).success, true)
    const second = session('plan-unique-2'); second.recommendationId = rec.recommendationId
    assert.match((await call('saveTraining', { session: second })).error, /已关联/)
    assert.strictEqual((await call('saveTraining', { session: first })).duplicate, true)
  })
  await test('定时任务失败会退避，累计失败进入明确失败状态', async () => {
    seed()
    const stateKey = id('p1')
    db.tables.player_profile_state = { [stateKey]: { playerId: 'p1', changeSeq: 1 } }
    db.tables.profile_update_jobs = { pending1: { playerId: 'p1', sourceKey: 'test', changeSeq: 1, status: 'pending', nextAttemptAt: 0, attempts: 4 } }
    db.failure = (table, op) => table === 'training_sessions' && op === 'query'
    owner = ''
    const result = await api.main({ Type: 'Timer', TriggerName: 'profile-refresh' })
    assert.strictEqual(result.failed, 1); assert.strictEqual(db.tables.profile_update_jobs.pending1.status, 'failed')
    assert.ok(db.tables.profile_update_jobs.pending1.nextAttemptAt > Date.now())
    db.failure = null; owner = 'p1'
    assert.strictEqual((await call('context')).success, true)
    assert.strictEqual(db.tables.profile_update_jobs.pending1.status, 'applied')
  })
  await test('数据库自动重试遇到新来源版本时，旧计算不能被标记为已发布', async () => {
    seed()
    db.tables.player_profile_state = { [id('p1')]: { playerId: 'p1', changeSeq: 1 } }
    db.retryHook = tables => {
      tables.player_profile_state[id('p1')].changeSeq = 2
      tables.players.p1.ntrpLevel = '4.0'
      tables.players.p1.selfReportRevision = 1
    }
    const value = await call('context')
    assert.strictEqual(value.profile.appliedChangeSeq, 2)
    assert.strictEqual(value.profile.selfReportedNtrp, '4.0')
    assert.strictEqual(value.profile.selfReportRevision, 1)
  })
  await test('跨日重算后，即使来源序号未变也会阻止使用昨日建议', async () => {
    seed()
    const rec = await call('recommend', { options: { trainingType: 'serve' } })
    db.tables.player_profiles[id('p1')].validUntil = Date.now() - 1
    assert.match((await call('start', { recommendationId: rec.recommendationId })).error, /已更新/)
  })
  await test('持续保存超过缓存窗口后，最早的会话仍然幂等', async () => {
    seed()
    for (let i = 0; i < 105; i++) assert.strictEqual((await call('saveTraining', { session: session('session-' + i) })).success, true)
    const duplicate = await call('saveTraining', { session: session('session-0') })
    assert.strictEqual(duplicate.duplicate, true)
    assert.strictEqual((await call('context')).profile.activity.trainingSessions28d, 105)
  })
  await test('部署健康检查不要求伪造用户身份，不返回任何个人档案', async () => {
    seed(); owner = ''
    const result = await call('health')
    assert.strictEqual(result.ready, true)
    assert.strictEqual(result.profile, undefined)
    assert.strictEqual(result.player, undefined)
    assert.strictEqual(result.serviceVersion, '2026-11-05')
    owner = 'p1'
  })
  await test('用户改选正手可覆盖发球目标，完成后只给正手协议增加观测', async () => {
    seed()
    const rec = await call('recommend', { options: { trainingType: 'forehand' } })
    assert.strictEqual(rec.plan.type, 'forehand')
    assert.strictEqual(rec.plan.protocol.id, 'forehand.target.v1')
    assert.strictEqual((await call('start', { recommendationId: rec.recommendationId })).success, true)
    const value = session('chosen-forehand')
    value.trainingType = 'forehand'; value.trainingName = '正手目标区校准'; value.recommendationId = rec.recommendationId
    value.drills = [{ protocolId: 'forehand.target.v1', attempts: 20, successes: 12 }]
    assert.strictEqual((await call('saveTraining', { session: value })).success, true)
    const profile = (await call('context')).profile
    assert.strictEqual(profile.capabilities.forehand.metrics[0].numerator, 12)
    assert.strictEqual(profile.capabilities.serve.metrics.length, 0)
  })
  await test('部署健康检查明确指出未就绪集合，且不会写入用户记录', async () => {
    seed(); owner = ''
    db.failure = (table, op) => table === 'training_sessions' && op === 'query'
    const result = await call('health')
    assert.strictEqual(result.ready, false)
    assert.deepStrictEqual(result.unavailableCollections, ['training_sessions'])
    assert.strictEqual(Object.keys(db.tables.players).length, 2)
    db.failure = null; owner = 'p1'
  })
  await test('好友一键认领手输球员席位：入册、更新比赛结果、防止重复认领', async () => {
    seed(); owner = 'p1'
    const postId = 'post-claim-1'
    const score = {
      v: 1, matchNo: 1, format: 'singles', ruleMode: 'quick',
      teamA: ['A'], teamB: ['小王'],
      roster: [{ name: 'A', openid: 'p1', accepted: true }, { name: '小王', openid: '', accepted: false }],
      gameA: 0, gameB: 0, sets: [{ gamesA: 4, gamesB: 2 }], winner: 'A', matchOver: true, status: 'completed',
      points: [], pointLog: [], perfRecords: [], history: [], pointCoverage: 'legacy',
      startedAt: Date.now() - 1800000, matchEndedAt: Date.now(), endedAt: Date.now()
    }
    db.tables.posts = { [postId]: { _id: postId, _openid: 'p1', joiners: ['A'], joinerOpenids: ['p1'], cancelled: false } }
    assert.strictEqual((await scoreApi.main({ postId, liveScore: score, finalize: true })).success, true)
    owner = 'p2'
    const claimRes = await acceptApi.main({ action: 'claimRoster', postId, slotIndex: 1 })
    assert.strictEqual(claimRes.ok, true)
    assert.strictEqual(claimRes.claimedName, '小王')
    assert.strictEqual(db.tables.posts[postId].liveScore.roster[1].openid, 'p2')
    const p2Profile = (await call('context')).profile
    assert.strictEqual(p2Profile.activity.singles28d, 1)
    // 同一人再次认领或他人认领已被占席位均被拒绝
    const dup = await acceptApi.main({ action: 'claimRoster', postId, slotIndex: 1 })
    assert.ok(dup.error)
    owner = 'p1'
  })
  console.log('profile-service: ' + pass + ' passed')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
