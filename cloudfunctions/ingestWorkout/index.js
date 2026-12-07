const cloud = require('wx-server-sdk')
const { markDirty } = require('./profile-signals')
const crypto = require('crypto')

// The standalone HTTP runtime has no invocation environment to resolve dynamically.
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

const db = cloud.database()
const ALLOWED_SOURCES = new Set([
  'apple_health', 'health_connect', 'garmin', 'huawei', 'suunto', 'polar', 'tennisf_sensor', 'manual_import'
])
const MAX_DURATION_SEC = 24 * 60 * 60
const HEALTH_SYNC_TOKENS = 'health_sync_tokens'

function fail(message) { return { success: false, error: message } }

function asNumber(value, min, max, integer) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n < min || n > max) return null
  return integer ? Math.round(n) : Math.round(n * 100) / 100
}

function parseTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || !value.trim()) return null
  const ts = Date.parse(value)
  return Number.isFinite(ts) ? ts : null
}

function cleanText(value, max) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max)
    : ''
}

function normalizeSamples(samples, startedAt, endedAt) {
  if (!Array.isArray(samples)) return []
  return samples.slice(0, 1000).reduce(function(result, item) {
    if (!item || typeof item !== 'object') return result
    const ts = parseTimestamp(item.timestamp || item.ts)
    const bpm = asNumber(item.bpm || item.heartRate, 30, 250, true)
    if (!ts || !bpm || ts < startedAt || ts > endedAt) return result
    result.push({ timestamp: ts, bpm: bpm })
    return result
  }, [])
}

function buildWorkoutId(openId, source, externalId) {
  return 'workout_' + crypto.createHash('sha256')
    .update(openId + '|' + source + '|' + externalId)
    .digest('hex')
}

function buildEventId(workoutId) { return 'workout_ingested_' + workoutId.slice(-48) }

function isCollectionAlreadyExists(error) {
  const message = error && error.message ? error.message : ''
  return !!error && (
    error.errCode === -502002 ||
    error.code === -502002 ||
    error.errCode === -501001 ||
    error.code === -501001 ||
    /already exists|table exist|ResourceExist|DATABASE_COLLECTION_ALREADY_EXIST|已存在/i.test(message)
  )
}

async function ensureHealthSyncTokensCollection() {
  try {
    await db.createCollection(HEALTH_SYNC_TOKENS)
  } catch (error) {
    if (!isCollectionAlreadyExists(error)) throw error
  }
}

const INGEST_COLLECTIONS = ['workouts', 'workout_events', 'memories', 'profile_update_jobs', 'player_profile_state']
async function ensureIngestCollections() {
  for (const name of INGEST_COLLECTIONS) {
    try {
      await db.createCollection(name)
    } catch (error) {
      if (!isCollectionAlreadyExists(error)) throw error
    }
  }
}

exports.main = async function(event) {
  const context = cloud.getWXContext()
  let OPENID = context.OPENID
  let request = event || {}
  if (typeof request.body === 'string') {
    try {
      const parsed = JSON.parse(request.isBase64Encoded ? Buffer.from(request.body, 'base64').toString('utf8') : request.body)
      request = Object.assign({}, parsed, { headers: request.headers, isBase64Encoded: request.isBase64Encoded })
    } catch (error) { return fail('请求格式错误') }
  }
  const input = request && request.workout && typeof request.workout === 'object' ? request.workout : request
  // HTTP bridge sends the token beside the workout object; accept the legacy nested form too.
  const syncToken = cleanText((request && request.syncToken) || input.syncToken, 128)
  if (!OPENID && !syncToken) return fail('未登录')
  // 授权码在这一步只做「读取校验」，不消费：
  // 早先的实现先消费再校验训练数据，任何一条校验不通过都会白白烧掉一次性授权码，
  // 用户重试时只会看到「同步授权已失效」，完全看不到真实原因。
  // 查询也不再带 used:false 过滤，否则「无效 / 已使用」无法区分。
  if (syncToken) {
    let tokenDoc = null
    try {
      await ensureHealthSyncTokensCollection()
      const tokenRes = await db.collection(HEALTH_SYNC_TOKENS).where({ token: syncToken }).limit(1).get()
      tokenDoc = (tokenRes.data && tokenRes.data[0]) || null
    } catch (error) {
      console.error('[ingestWorkout] sync token lookup failed:', error.message)
      return fail('同步授权校验失败')
    }
    if (!tokenDoc) return fail('同步授权码无效，请在小程序重新生成')
    if (tokenDoc.used) return fail('同步授权码已使用，请在小程序重新生成')
    if (tokenDoc.expiresAt <= Date.now()) return fail('同步授权码已过期，请在小程序重新生成')
    if (OPENID && tokenDoc.openId !== OPENID) return fail('同步授权用户不匹配')
    OPENID = tokenDoc.openId
  }
  const source = cleanText(input.source, 30)
  const externalId = cleanText(input.externalId || input.sourceWorkoutId, 128)
  const sessionId = cleanText(input.sessionId, 80)
  if (!ALLOWED_SOURCES.has(source)) return fail('不支持的数据来源')
  if (!externalId) return fail('缺少 externalId')

  const startedAt = parseTimestamp(input.startedAt)
  const endedAt = parseTimestamp(input.endedAt)
  if (!startedAt || !endedAt || endedAt <= startedAt) return fail('训练时间无效')
  const durationSec = Math.round((endedAt - startedAt) / 1000)
  if (durationSec <= 0 || durationSec > MAX_DURATION_SEC) return fail('训练时长超出范围')

  const metricsInput = input.metrics && typeof input.metrics === 'object' ? input.metrics : input
  const heartRateInput = metricsInput.heartRate && typeof metricsInput.heartRate === 'object'
    ? metricsInput.heartRate
    : {}
  const heartRate = {
    avg: asNumber(heartRateInput.avg || metricsInput.avgHeartRate, 30, 250, true),
    min: asNumber(heartRateInput.min || metricsInput.minHeartRate, 30, 250, true),
    max: asNumber(heartRateInput.max || metricsInput.maxHeartRate, 30, 250, true),
  }
  if (heartRate.min !== null && heartRate.max !== null && heartRate.min > heartRate.max) return fail('心率范围无效')
  if (heartRate.avg !== null && heartRate.min !== null && heartRate.avg < heartRate.min) return fail('平均心率无效')
  if (heartRate.avg !== null && heartRate.max !== null && heartRate.avg > heartRate.max) return fail('平均心率无效')

  const caloriesKcal = asNumber(metricsInput.caloriesKcal || metricsInput.calories, 0, 10000, false)
  const distanceMeters = asNumber(metricsInput.distanceMeters || metricsInput.distance, 0, 100000, false)
  const consentGrantedAt = parseTimestamp(input.consentGrantedAt || input.consent && input.consent.grantedAt)
  if (!consentGrantedAt || consentGrantedAt > Date.now() + 5 * 60 * 1000) return fail('缺少健康数据授权记录')

  // 训练数据全部校验通过后才消费授权码：条件更新保证并发场景下只有一个请求能消费成功，
  // 但入库失败时会归还（见 releaseSyncToken），用户可在有效期内用同一个授权码重试。
  let tokenConsumed = false
  if (syncToken) {
    try {
      const consumed = await db.collection(HEALTH_SYNC_TOKENS).where({ token: syncToken, used: false }).update({ data: { used: true, usedAt: Date.now() } })
      if (!consumed.stats || consumed.stats.updated !== 1) return fail('同步授权码已被使用，请在小程序重新生成')
      tokenConsumed = true
    } catch (error) {
      console.error('[ingestWorkout] sync token consume failed:', error.message)
      return fail('同步授权校验失败')
    }
  }

  async function releaseSyncToken() {
    if (!tokenConsumed) return
    tokenConsumed = false
    try {
      await db.collection(HEALTH_SYNC_TOKENS).where({ token: syncToken, used: true }).update({ data: { used: false, usedAt: null } })
    } catch (error) {
      console.error('[ingestWorkout] release sync token failed:', error.message)
    }
  }

  const workoutId = buildWorkoutId(OPENID, source, externalId)
  const eventId = buildEventId(workoutId)
  const samples = normalizeSamples(input.heartRateSamples || metricsInput.heartRateSamples, startedAt, endedAt)
  const now = Date.now()
  // 兜底建集合：生产环境通常由 initCollections 一次性建好，但首次部署/迁移时
  // workouts / workout_events / memories 不存在会导致 -502005「database collection not exists」，
  // 事务整段回滚，用户只看到「训练数据保存失败」却看不到真实原因。
  try { await ensureIngestCollections() } catch (error) { console.error('[ingestWorkout] ensure collections:', error.message) }
  const workout = {
    // 文档 id 已由 .doc(workoutId) 指定；data 里再带 _id 会报 -501007「不能更新_id的值」，
    // 整条事务会被回滚（这正是线上「训练数据保存失败」的真实原因）。
    workoutId: workoutId,
    _openid: OPENID,
    sport: 'tennis',
    source,
    externalId,
    sessionId,
    startedAt,
    endedAt,
    durationSec,
    metrics: {
      heartRate: heartRate,
      heartRateSampleCount: samples.length,
      caloriesKcal,
      distanceMeters,
    },
    heartRateSamples: samples,
    device: {
      model: cleanText(input.deviceModel || input.device && input.device.model, 80),
      label: cleanText(input.deviceLabel || input.device && input.device.label, 80),
    },
    consent: { grantedAt: consentGrantedAt, scope: 'workout' },
    dataQuality: {
      sourceReported: true,
      hasHeartRate: heartRate.avg !== null || samples.length > 0,
      hasCalories: caloriesKcal !== null,
      hasDistance: distanceMeters !== null,
    },
    createdAt: now,
    updatedAt: now,
  }

  try {
    let duplicate = false
    await db.runTransaction(async function(transaction) {
      const workoutRef = transaction.collection('workouts').doc(workoutId)
      try {
        await workoutRef.get()
        duplicate = true
        return
      } catch (error) {
        // 首次接收，继续创建。
      }

      await workoutRef.set({ data: workout })
      await markDirty(transaction, [OPENID], 'workout:' + workoutId, now)
      await transaction.collection('workout_events').doc(eventId).set({
        data: {
          _openid: OPENID,
          type: 'workout_ingested',
          workoutId,
          source,
          occurredAt: now,
          createdAt: now,
        }
      })

      try {
        const playerRef = transaction.collection('players').doc(OPENID)
        const playerRes = await playerRef.get()
        const player = playerRes.data || {}
        const snapshots = Array.isArray(player.scoreSnapshots) ? player.scoreSnapshots : []
        const updatedSnapshots = sessionId && snapshots.length
          ? snapshots.map(function(snapshot) {
            if (snapshot.sessionId !== sessionId) return snapshot
            const sessionData = Object.assign({}, snapshot.sessionData || {}, {
              sessionId,
              elapsed: durationSec,
              calories: caloriesKcal,
              avgHeartRate: heartRate.avg,
              maxHeartRate: heartRate.max,
              distanceMeters,
              dataSource: Object.assign({}, (snapshot.sessionData || {}).dataSource || {}, {
                heartRate: heartRate.avg !== null || samples.length ? source : 'missing',
                calories: caloriesKcal !== null ? source : 'missing',
                distance: distanceMeters !== null ? source : 'missing',
              }),
            })
            return Object.assign({}, snapshot, { sessionData })
          })
          : snapshots
        await playerRef.update({ data: {
          healthSync: {
            status: 'authorized',
            source,
            lastConsentAt: consentGrantedAt,
            lastWorkoutAt: endedAt,
            updatedAt: now,
          },
          lastWorkoutAt: endedAt,
          scoreSnapshots: updatedSnapshots,
          updatedAt: db.serverDate(),
        } })
      } catch (error) {
        // 没有档案时不阻断训练数据入库，用户完成建档后可再关联。
      }
    })

    if (duplicate) return { success: true, duplicate: true, workoutId }

    await db.collection('memories').doc(OPENID).set({
      data: {
        _openid: OPENID,
        lastWorkout: {
          workoutId,
          source,
          endedAt,
          durationSec,
          metrics: workout.metrics,
        },
        updatedAt: now,
      },
    })
    return { success: true, duplicate: false, workoutId }
  } catch (error) {
    console.error('[ingestWorkout] failed:', error.message)
    await releaseSyncToken()
    return fail('训练数据保存失败')
  }
}
