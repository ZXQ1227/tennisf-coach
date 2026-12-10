'use strict'
const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const https = require('https')
const core = require('./core')

const ENV_ID = 'cloud1-d0g1q4d5p6fc28083'
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const ALLOWED_ORIGINS = new Set(['https://zxq1227.github.io'])
const SESSION_TTL_MS = 60 * 60 * 1000
const RATE_LIMIT_PER_MINUTE = 20
const LIMITS = {
  maxSize: Number(process.env.VIDEO_MAX_BYTES) || 200 * 1024 * 1024,
  maxDuration: Number(process.env.VIDEO_MAX_DURATION_SEC) || 60
}
const COS = {
  bucket: process.env.COS_BUCKET || '',
  region: process.env.COS_REGION || '',
  secretId: process.env.COS_SECRET_ID || '',
  secretKey: process.env.COS_SECRET_KEY || '',
  token: process.env.COS_TOKEN || '',
  expireSec: 600
}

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
    const res = await db.collection('ai_tokens').doc('session_' + hashToken(token)).get()
    const session = res && res.data
    if (!session || !session.openId || session.expiresAt <= Date.now()) return null
    return session
  } catch (error) {
    return null
  }
}

async function checkRateLimit(openId) {
  const now = Date.now()
  const bucket = Math.floor(now / 60000)
  const key = 'video_' + hashToken(openId).slice(0, 32) + '_' + bucket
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

function httpDelete(signed) {
  return new Promise(function(resolve) {
    const url = new URL(signed.url)
    const req = https.request({
      hostname: url.hostname,
      path: url.pathname,
      method: 'DELETE',
      headers: signed.headers
    }, function(res) {
      res.resume()
      res.on('end', function() { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode }) })
    })
    req.on('error', function(error) { resolve({ ok: false, error: error.message }) })
    req.setTimeout(10000, function() { req.destroy(new Error('COS 删除超时')) })
    req.end()
  })
}

exports.main = async function(event) {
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
    if (action === 'prepareUpload') {
      const created = await core.createAsset(db, session.openId, body, {
        limits: LIMITS,
        clientRequestId: body.clientRequestId
      })
      if (!created.ok) return reply(event, 400, { error: created.error })
      const ticket = core.buildUploadTicket(created.asset, COS)
      if (!ticket.ok) return reply(event, 503, { error: ticket.error })
      return reply(event, 200, { asset: core.publicAsset(created.asset), upload: ticket.ticket, reused: created.reused })
    }

    if (action === 'confirmUpload') {
      const result = await core.confirmUpload(db, session.openId, body.assetId, body.size, ENV_ID)
      if (!result.ok) return reply(event, 400, { error: result.error })
      return reply(event, 200, { asset: core.publicAsset(result.asset) })
    }

    if (action === 'getAsset') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      return reply(event, 200, { asset: core.publicAsset(asset) })
    }

    if (action === 'listAssets') {
      const assets = await core.listAssets(db, session.openId, body.limit)
      return reply(event, 200, { assets })
    }

    if (action === 'deleteAsset') {
      const result = await core.deleteAsset(db, session.openId, body.assetId, { cos: COS, httpDelete })
      if (!result.ok) return reply(event, 400, { error: result.error })
      return reply(event, 200, result)
    }

    if (action === 'health') {
      return reply(event, 200, { ok: true, serviceVersion: '2026-12-10-phase1', cosConfigured: !!(COS.bucket && COS.secretId) })
    }

    return reply(event, 400, { error: 'unknown action' })
  } catch (error) {
    console.error('[h5VideoAsset]', error && error.message)
    return reply(event, 500, { error: 'internal error' })
  }
}
