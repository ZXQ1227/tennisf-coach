'use strict'
const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const https = require('https')
const core = require('../h5VideoAsset/core')
const { signRequest } = require('./cos-sign')
const { buildMessages, selectFrames } = require('./prompt')
const { buildReport } = require('./degrade')
const { SCHEMA_VERSION, CAPABILITY } = require('./schema')
const task = require('./task')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const ALLOWED_ORIGINS = new Set(['https://zxq1227.github.io'])
const RATE_LIMIT_PER_MINUTE = 5
const COS = {
  bucket: process.env.COS_BUCKET || '',
  region: process.env.COS_REGION || '',
  secretId: process.env.COS_SECRET_ID || '',
  secretKey: process.env.COS_SECRET_KEY || '',
  expireSec: 600
}
const ANALYSIS = {
  url: process.env.ANALYSIS_API_URL || '',
  key: process.env.ANALYSIS_API_KEY || '',
  model: process.env.ANALYSIS_MODEL || '',
  maxFrames: Math.max(1, Math.min(60, Number(process.env.MAX_ANALYSIS_FRAMES) || 24))
}

function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex') }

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
  const key = 'analysis_' + hashToken(openId).slice(0, 32) + '_' + bucket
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

function downloadFrame(url, authorization) {
  return new Promise(function(resolve, reject) {
    const options = authorization ? { headers: { Authorization: authorization } } : {}
    https.get(url, options, function(res) {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('frame HTTP ' + res.statusCode)) }
      const chunks = []
      let total = 0
      res.on('data', function(chunk) {
        total += chunk.length
        if (total > 8 * 1024 * 1024) { res.destroy(); return reject(new Error('frame too large')) }
        chunks.push(chunk)
      })
      res.on('end', function() { resolve(Buffer.concat(chunks).toString('base64')) })
      res.on('error', reject)
    }).on('error', reject)
  })
}

function defaultCallModel(messages) {
  return new Promise(function(resolve, reject) {
    const payload = JSON.stringify({
      model: ANALYSIS.model,
      messages,
      temperature: 0.2,
      max_tokens: 1600,
      response_format: { type: 'json_object' }
    })
    const target = new URL(ANALYSIS.url)
    const req = https.request({
      hostname: target.hostname,
      path: target.pathname + target.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + ANALYSIS.key,
        'Content-Length': Buffer.byteLength(payload)
      }
    }, function(res) {
      let raw = ''
      res.on('data', function(chunk) { raw += chunk })
      res.on('end', function() {
        let data
        try { data = JSON.parse(raw) } catch (error) { return reject(new Error('invalid model response')) }
        if (res.statusCode !== 200) return reject(new Error((data.error && data.error.message) || ('HTTP ' + res.statusCode)))
        resolve(data)
      })
    })
    req.on('error', reject)
    req.setTimeout(60000, function() { req.destroy(new Error('model timeout')) })
    req.end(payload)
  })
}

function extractContent(data) {
  let content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content
  if (typeof content !== 'string') return data
  content = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(content) } catch (error) { return null }
}

async function latestFrameSet(openId, assetId) {
  const res = await db.collection('frame_sets').where({ openId, assetId }).orderBy('createdAt', 'desc').limit(1).get()
  return (res.data || [])[0] || null
}

async function loadFrames(frameSetId) {
  const res = await db.collection('evidence_frames').where({ frameSetId }).limit(240).get()
  return (res.data || []).sort(function(a, b) { return a.timestampMs - b.timestampMs })
}

async function existingAnalysis(openId, assetId, frameSetId) {
  const filter = frameSetId ? { openId, assetId, frameSetId } : { openId, assetId }
  const res = await db.collection('motion_analyses').where(filter).orderBy('createdAt', 'desc').limit(1).get()
  return (res.data || [])[0] || null
}

function evidenceSummary(frames, probe) {
  const stamps = frames.map(function(frame) { return frame.timestampMs })
  return {
    frameCount: frames.length,
    timeRangeMs: stamps.length ? [Math.min.apply(null, stamps), Math.max.apply(null, stamps)] : [0, 0],
    probe: probe || null
  }
}

async function persist(analysisId, openId, assetId, frameSetId, report) {
  const row = {
    _id: analysisId,
    analysisId,
    openId,
    assetId,
    frameSetId,
    schemaVersion: SCHEMA_VERSION,
    capability: CAPABILITY,
    status: report.status,
    report,
    createdAt: report.createdAt
  }
  const stored = Object.assign({}, row)
  delete stored._id
  await db.collection('motion_analyses').doc(analysisId).set({ data: stored })
  return row
}

function publicResult(row, degraded) {
  return {
    analysisId: row.analysisId,
    assetId: row.assetId,
    frameSetId: row.frameSetId,
    status: row.status,
    schemaVersion: row.schemaVersion,
    report: row.report,
    degraded: !!degraded
  }
}

exports.main = async function(event, runtime) {
  if (event && event.httpMethod === 'OPTIONS') return reply(event, 200, { ok: true })

  const origin = ((event && event.headers && event.headers.origin) || (event && event.headers && event.headers.Origin) || '')
  if (!ALLOWED_ORIGINS.has(origin)) return reply(event, 403, { error: 'forbidden origin' })

  const session = await authorizeSession(event)
  if (!session) return reply(event, 401, { error: 'unauthorized' })

  let body
  try { body = parseBody(event) } catch (error) { return reply(event, 400, { error: 'invalid body' }) }
  if (await checkRateLimit(session.openId) === false) return reply(event, 429, { error: 'rate limit exceeded' })

  const callModel = (runtime && runtime.callModel) || function(messages) {
    if (!ANALYSIS.url || !ANALYSIS.key || !ANALYSIS.model) return Promise.reject(new Error('视觉分析模型未配置'))
    return defaultCallModel(messages).then(extractContent)
  }

  const action = String(body.action || '')
  try {
    if (action === 'health') {
      return reply(event, 200, { ok: true, serviceVersion: '2026-12-10-phase3', modelConfigured: !!(ANALYSIS.url && ANALYSIS.key && ANALYSIS.model), cosConfigured: !!(COS.bucket && COS.secretId) })
    }

    if (action === 'getTask') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      let row = null
      try { row = (await db.collection('analysis_tasks').doc(asset._id).get()).data } catch (error) { row = null }
      if (!row || row.openId !== session.openId) return reply(event, 404, { error: 'task not found' })
      return reply(event, 200, {
        assetId: asset._id,
        status: row.status,
        reportStatus: row.reportStatus || null,
        preprocessStatus: asset.preprocessStatus || null,
        error: row.error || null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      })
    }

    if (action === 'retryTask') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      let row = null
      try { row = (await db.collection('analysis_tasks').doc(asset._id).get()).data } catch (error) { row = null }
      if (!row || row.openId !== session.openId) return reply(event, 404, { error: 'task not found' })
      if (!['failed', 'partial'].includes(row.status)) return reply(event, 400, { error: '当前状态不可重试' })
      await db.collection('motion_analyses').where({ assetId: asset._id, openId: session.openId }).remove()
      await db.collection('video_assets').doc(asset._id).update({ data: { preprocessStatus: null, preprocessedAt: null, preprocessError: null } })
      await task.touch(db, asset._id, { status: 'uploaded', reportStatus: null, error: null, analysisId: null, completedAt: null })
      return reply(event, 200, { ok: true, retried: true })
    }

    if (action === 'getFrameUrls') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      const frameSet = await latestFrameSet(session.openId, asset._id)
      if (!frameSet) return reply(event, 404, { error: 'frame set not found' })
      const requested = Array.isArray(body.evidenceIds) ? body.evidenceIds.slice(0, 20) : []
      if (requested.length === 0) return reply(event, 400, { error: '未提供证据帧 ID' })
      if (!COS.bucket || !COS.secretId) return reply(event, 503, { error: '对象存储未配置' })
      const frames = await loadFrames(frameSet._id)
      const urls = []
      for (const frame of frames) {
        if (requested.indexOf(frame._id) === -1) continue
        const signed = signRequest('get', Object.assign({ key: frame.storageKey }, COS))
        urls.push({ evidenceId: frame._id, timestampMs: frame.timestampMs, url: signed.url, expiresAt: signed.expiresAt })
        if (urls.length >= 20) break
      }
      return reply(event, 200, { urls, expiresAt: urls.length ? urls[0].expiresAt : null })
    }

    if (action === 'getAnalysis') {
      let row = null
      if (body.analysisId) {
        try { row = (await db.collection('motion_analyses').doc(String(body.analysisId)).get()).data } catch (error) { row = null }
        if (row && row.openId !== session.openId) row = null
      } else if (body.assetId) {
        const asset = await core.getAsset(db, session.openId, body.assetId)
        if (asset) row = await existingAnalysis(session.openId, asset._id, null)
      }
      if (!row) return reply(event, 404, { error: 'analysis not found' })
      return reply(event, 200, publicResult(row, false))
    }

    if (action === 'analyze') {
      const asset = await core.getAsset(db, session.openId, body.assetId)
      if (!asset) return reply(event, 404, { error: 'video asset not found' })
      if (asset.status !== 'uploaded') return reply(event, 400, { error: '视频尚未上传完成' })
      if (asset.preprocessStatus !== 'completed') return reply(event, 400, { error: '视频尚未完成抽帧预处理' })

      const frameSet = await latestFrameSet(session.openId, asset._id)
      if (!frameSet) return reply(event, 404, { error: 'frame set not found' })
      const frames = await loadFrames(frameSet._id)
      if (frames.length === 0) return reply(event, 502, { error: '无证据帧，拒绝生成分析结论' })

      const cached = await existingAnalysis(session.openId, asset._id, frameSet._id)
      if (cached) return reply(event, 200, publicResult(cached, false))

      const analysisId = core.newId()
      const summary = evidenceSummary(frames, frameSet.probe)
      const context = {
        analysisId,
        assetId: asset._id,
        frameSetId: frameSet._id,
        evidenceIds: frames.map(function(frame) { return frame._id }),
        durationMs: Number((frameSet.probe && frameSet.probe.durationSec || 0) * 1000),
        evidenceSummary: summary
      }

      if (!COS.bucket || !COS.secretId) return reply(event, 503, { error: '对象存储未配置，无法签发证据帧链接' })

      const download = (runtime && runtime.downloadFrame) || downloadFrame
      const selected = []
      for (const frame of selectFrames(frames, ANALYSIS.maxFrames)) {
        const signed = signRequest('get', Object.assign({ key: frame.storageKey }, COS))
        try {
          const base64 = await download(signed.url, signed.headers.Authorization)
          selected.push({
            evidenceId: frame._id,
            timestampMs: frame.timestampMs,
            dataUrl: 'data:image/jpeg;base64,' + base64
          })
        } catch (error) {
          console.error('[tennisServeMotionAnalysis] frame download failed:', error && error.message)
        }
      }
      if (selected.length === 0) return reply(event, 502, { error: '证据帧均不可读取，拒绝生成分析结论' })

      const messages = buildMessages(Object.assign({}, context, { frames: selected, maxFrames: ANALYSIS.maxFrames }))
      await task.touch(db, asset._id, { status: 'analyzing', step: 'analysis' })

      let raw = null
      let degraded = false
      try {
        raw = await callModel(messages)
      } catch (error) {
        degraded = true
        console.error('[tennisServeMotionAnalysis] model call failed:', error && error.message)
      }

      const report = buildReport(raw && typeof raw === 'object' ? raw : null, context)
      if (degraded) report.uncertainties.push({ reason: '视觉模型调用失败，本次未生成任何动作结论' })
      const stored = await persist(analysisId, session.openId, asset._id, frameSet._id, report)
      await task.touch(db, asset._id, {
        status: report.status === 'completed' ? 'completed' : 'partial',
        reportStatus: report.status,
        analysisId,
        completedAt: Date.now()
      })
      return reply(event, 200, publicResult(stored, degraded))
    }

    return reply(event, 400, { error: 'unknown action' })
  } catch (error) {
    console.error('[tennisServeMotionAnalysis]', error && error.message)
    return reply(event, 500, { error: 'internal error' })
  }
}
