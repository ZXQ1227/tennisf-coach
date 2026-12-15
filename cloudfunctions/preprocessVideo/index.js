'use strict'
const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const https = require('https')
const core = require('./core')
const { signRequest } = require('./cos-sign')
const task = require('./task')

const ENV_ID = 'cloud1-d0g1q4d5p6fc28083'
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const ALLOWED_ORIGINS = new Set(['https://zxq1227.github.io'])
const RATE_LIMIT_PER_MINUTE = 10
const COS = {
  bucket: process.env.COS_BUCKET || '',
  region: process.env.COS_REGION || '',
  secretId: process.env.COS_SECRET_ID || '',
  secretKey: process.env.COS_SECRET_KEY || '',
  token: process.env.COS_TOKEN || '',
  expireSec: 600
}
const EXTRACTOR_URL = process.env.FRAME_EXTRACTOR_URL || ''
const STRATEGY = {
  coarseFps: 2,
  denseFps: 10,
  peakWindowSec: 0.6,
  maxPeaks: 3,
  minYdif: 3,
  maxFrames: 240,
  strategyVersion: 'coarse2-dense10-v1'
}
const FORBIDDEN_FIELDS = ['serveSpeed', 'speedKmh', 'spinRate', 'spin', 'jointAngle', 'racketAngle', 'threeD']

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function responseHeaders(event) {
  const headers = event.headers || {}
  const origin = headers.origin || headers.Origin || ''
  const result = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Content-Type': 'application/json',
    'Vary': 'Origin'
  }
  if (ALLOWED_ORIGINS.has(origin)) result['Access-Control-Allow-Origin'] = origin
  return result
}

function reply(event, statusCode, data) {
  return { statusCode, headers: responseHeaders(event), body: JSON.stringify(data) }
}

function parseBody(event) {
  if (event.body && typeof event.body === 'object') return event.body
  let raw = event.body || '{}'
  if (event.isBase64Encoded && typeof raw === 'string') raw = Buffer.from(raw, 'base64').toString('utf8')
  return JSON.parse(raw)
}

function getBearerToken(event) {
  const headers = event.headers || {}
  const value = headers.authorization || headers.Authorization || ''
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(value)
  return match ? match[1] : ''
}

async function authorizeSession(event) {
  const token = getBearerToken(event)
  if (!token) return null
  try {
    const session = (await db.collection('ai_tokens').doc('session_' + hashToken(token)).get()).data
    if (!session || !session.openId || session.expiresAt <= Date.now()) return null
    return session
  } catch (error) { return null }
}

async function checkRateLimit(openId) {
  const now = Date.now()
  const bucket = Math.floor(now / 60000)
  const key = 'preprocess_' + hashToken(openId).slice(0, 32) + '_' + bucket
  let allowed = false
  await db.runTransaction(async function(tx) {
    const ref = tx.collection('rateLimits').doc(key)
    let current = null
    try { current = (await ref.get()).data } catch (error) { current = null }
    if (!current) {
      await ref.set({ data: { count: 1, windowStart: now, expiresAt: now + 120000 } })
      allowed = true
      return
    }
    if ((current.count || 0) >= RATE_LIMIT_PER_MINUTE) return
    await ref.update({ data: { count: _.inc(1) } })
    allowed = true
  })
  return allowed
}

function httpPost(url, payload) {
  return new Promise(function(resolve, reject) {
    const body = JSON.stringify(payload)
    const target = new URL(url)
    const req = https.request({
      hostname: target.hostname, path: target.pathname + target.search, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, function(res) {
      let raw = ''
      res.on('data', function(chunk) { raw += chunk })
      res.on('end', function() {
        let data
        try { data = JSON.parse(raw) } catch (error) { return reject(new Error('invalid extractor response')) }
        if (res.statusCode !== 200 || data.ok !== true) return reject(new Error((data && data.error) || ('extractor HTTP ' + res.statusCode)))
        resolve(data)
      })
    })
    req.on('error', reject)
    req.setTimeout(180000, function() { req.destroy(new Error('extractor timeout')) })
    req.end(body)
  })
}

function validateExtractorResult(data) {
  if (!data || !Array.isArray(data.frames)) return { ok: false, error: '抽帧结果缺少帧列表' }
  if (!data.probe || !Number.isFinite(data.probe.durationSec) || data.probe.durationSec <= 0) return { ok: false, error: '抽帧结果缺少有效时长' }
  for (const field of FORBIDDEN_FIELDS) {
    if (JSON.stringify(data).toLowerCase().indexOf(field.toLowerCase()) !== -1) {
      return { ok: false, error: '抽帧结果包含被禁止的运动学结论字段' }
    }
  }
  for (const frame of data.frames) {
    if (!/^[a-f0-9]{32}$/.test(String(frame.evidenceId || ''))) return { ok: false, error: '证据 ID 格式错误' }
    if (!Number.isFinite(frame.timestampMs) || frame.timestampMs < 0) return { ok: false, error: '帧时间戳无效' }
    if (!/^[A-Za-z0-9/_-]+\.jpg$/.test(String(frame.storageKey || ''))) return { ok: false, error: '帧存储键无效' }
    if (frame.timestampMs > Math.ceil(data.probe.durationSec * 1000) + 1000) return { ok: false, error: '帧时间戳超出视频时长' }
  }
  return { ok: true }
}

async function publicFrameSet(row) {
  if (!row) return null
  return {
    frameSetId: row._id,
    assetId: row.assetId,
    strategyVersion: row.strategyVersion,
    frameCount: row.frameCount,
    peakCount: row.peakCount,
    probe: row.probe,
    createdAt: row.createdAt
  }
}

async function findFrameSet(db, openId, assetId, strategyVersion) {
  const res = await db.collection('frame_sets').where({ assetId, openId }).orderBy('createdAt', 'desc').limit(20).get()
  const rows = res.data || []
  return strategyVersion ? rows.find(function(row) { return row.strategyVersion === strategyVersion }) || null : (rows[0] || null)
}

async function loadFrames(db, frameSetId) {
  const res = await db.collection('evidence_frames').where({ frameSetId }).limit(240).get()
  return (res.data || []).map(function(row) {
    return {
      evidenceId: row._id,
      timestampMs: row.timestampMs,
      frameIndex: row.frameIndex,
      source: row.source,
      storageKey: row.storageKey
    }
  }).sort(function(a, b) { return a.timestampMs - b.timestampMs })
}

async function setStatus(db, assetId, status, extra) {
  const data = Object.assign({ preprocessStatus: status, preprocessedAt: Date.now() }, extra || {})
  await db.collection('video_assets').doc(assetId).update({ data })
}

exports.main = async function(event, runtime) {
  // runtime 仅用于本地测试/注入，不参与生产调用约定
  const post = (runtime && runtime.httpPost) || httpPost
  const extractorUrl = (runtime && runtime.extractorUrl) || EXTRACTOR_URL
  if (event && event.httpMethod === 'OPTIONS') return reply(event, 200, { ok: true })

  const origin = ((event && event.headers && event.headers.origin) || (event && event.headers && event.headers.Origin) || '')
  if (!ALLOWED_ORIGINS.has(origin)) return reply(event, 403, { error: 'forbidden origin' })

  const session = await authorizeSession(event)
  if (!session) return reply(event, 401, { error: 'unauthorized' })

  let body
  try { body = parseBody(event) } catch (error) { return reply(event, 400, { error: 'invalid body' }) }
  if (await checkRateLimit(session.openId) === false) return reply(event, 429, { error: 'rate limit exceeded' })

  const action = String(body.action || '')
  try {
    if (action === 'health') {
      return reply(event, 200, { ok: true, serviceVersion: '2026-12-10-phase2', extractorConfigured: !!EXTRACTOR_URL, cosConfigured: !!(COS.bucket && COS.secretId) })
    }

    if (action === 'getFrameSet') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      const frameSet = await findFrameSet(db, session.openId, asset._id, null)
      if (!frameSet) return reply(event, 404, { error: 'frame set not found' })
      const frames = await loadFrames(db, frameSet._id)
      return reply(event, 200, { frameSet: await publicFrameSet(frameSet), frames })
    }

    if (action === 'startPreprocess') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      if (asset.status !== 'uploaded') return reply(event, 400, { error: '视频尚未上传完成' })
      if (!extractorUrl || !COS.bucket || !COS.secretId) return reply(event, 503, { error: '抽帧服务或对象存储未配置' })

      const existing = await findFrameSet(db, session.openId, asset._id, STRATEGY.strategyVersion)
      if (existing) {
        return reply(event, 200, { frameSet: await publicFrameSet(existing), frames: await loadFrames(db, existing._id), reused: true })
      }

      await setStatus(db, asset._id, 'processing')
      await task.touch(db, asset._id, { status: 'preprocessing', step: 'preprocess' })
      const signedGet = signRequest('get', Object.assign({ key: asset.cloudPath }, COS))
      let result
      try {
        result = await post(extractorUrl, {
          assetId: asset._id,
          videoUrl: signedGet.url,
          videoHeaders: signedGet.headers,
          keyPrefix: asset.cloudPath.replace(/\/[^/]+$/, ''),
          strategy: STRATEGY
        })
      } catch (error) {
        await setStatus(db, asset._id, 'failed', { preprocessError: String(error.message || error).slice(0, 300) })
        await task.fail(db, asset._id, error)
        return reply(event, 502, { error: '预处理失败：' + String(error.message || error).slice(0, 200) })
      }

      const checked = validateExtractorResult(result)
      if (!checked.ok) {
        await setStatus(db, asset._id, 'failed', { preprocessError: checked.error })
        await task.fail(db, asset._id, checked.error)
        return reply(event, 502, { error: checked.error })
      }

      const frameSetId = core.newId()
      const now = Date.now()
      const frameSet = {
        _id: frameSetId,
        assetId: asset._id,
        openId: session.openId,
        strategyVersion: String(result.strategyVersion || STRATEGY.strategyVersion).slice(0, 80),
        probe: result.probe,
        frameCount: result.frames.length,
        peakCount: Number(result.peakCount) || 0,
        status: 'completed',
        createdAt: now
      }
      const storedFrameSet = Object.assign({}, frameSet)
      delete storedFrameSet._id
      await db.collection('frame_sets').doc(frameSetId).set({ data: storedFrameSet })

      for (const frame of result.frames) {
        const row = {
          _id: frame.evidenceId,
          frameSetId,
          assetId: asset._id,
          openId: session.openId,
          timestampMs: frame.timestampMs,
          frameIndex: frame.frameIndex,
          source: frame.source,
          storageKey: frame.storageKey,
          createdAt: now
        }
        const stored = Object.assign({}, row)
        delete stored._id
        await db.collection('evidence_frames').doc(frame.evidenceId).set({ data: stored })
      }

      await setStatus(db, asset._id, 'completed')
      await task.touch(db, asset._id, { status: 'preprocessed', preprocessedAt: Date.now() })
      return reply(event, 200, { frameSet: await publicFrameSet(frameSet), frames: await loadFrames(db, frameSetId), reused: false })
    }

    return reply(event, 400, { error: 'unknown action' })
  } catch (error) {
    console.error('[preprocessVideo]', error && error.message)
    return reply(event, 500, { error: 'internal error' })
  }
}
