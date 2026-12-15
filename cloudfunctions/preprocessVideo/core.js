'use strict'
const crypto = require('crypto')
const { signRequest } = require('./cos-sign')
const task = require('./task')

const DEFAULT_MAX_SIZE = 200 * 1024 * 1024
const DEFAULT_MAX_DURATION = 60
const ALLOWED_MIME = new Set(['video/mp4', 'video/quicktime'])
const ALLOWED_EXT = new Set(['.mp4', '.mov'])
const RELATED_COLLECTIONS = ['frame_sets', 'evidence_frames', 'motion_analyses', 'analysis_tasks', 'coach_conversations', 'coach_messages', 'analysis_events']

function newId() {
  return crypto.randomBytes(16).toString('hex')
}

function sanitizeFilename(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f]/g, '').trim()
  const ext = (base.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase()
  const stem = base.slice(0, base.length - ext.length).replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_').slice(0, 60) || 'video'
  return stem + ext
}

function validateMeta(meta, limits) {
  const maxSize = Number(limits && limits.maxSize) || DEFAULT_MAX_SIZE
  const maxDuration = Number(limits && limits.maxDuration) || DEFAULT_MAX_DURATION
  const source = meta || {}
  const filename = sanitizeFilename(source.filename)
  const ext = (filename.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase()
  if (!ALLOWED_EXT.has(ext)) return { ok: false, error: '仅支持 mp4 / mov 视频' }

  const mime = String(source.mime || '').toLowerCase().split(';')[0].trim()
  if (mime && !ALLOWED_MIME.has(mime)) return { ok: false, error: '不支持的视频 MIME 类型' }

  const size = Number(source.size)
  if (!Number.isFinite(size) || size <= 0 || size > maxSize) return { ok: false, error: '视频大小不符合要求' }

  let durationSec = null
  if (source.durationSec !== undefined && source.durationSec !== null && String(source.durationSec) !== '') {
    durationSec = Number(source.durationSec)
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > maxDuration) return { ok: false, error: '视频时长不符合要求' }
  }

  const sha256 = /^[a-f0-9]{64}$/i.test(String(source.sha256 || '')) ? String(source.sha256).toLowerCase() : null
  return { ok: true, value: { filename, mime, size, durationSec, sha256 } }
}

function publicAsset(asset) {
  if (!asset) return null
  return {
    assetId: asset._id,
    filename: asset.filename,
    size: asset.size,
    mime: asset.mime,
    durationSec: asset.durationSec,
    status: asset.status,
    createdAt: asset.createdAt,
    uploadedAt: asset.uploadedAt || null
  }
}

async function findByClientRequestId(db, openId, clientRequestId) {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(String(clientRequestId || ''))) return null
  const res = await db.collection('video_assets').where({ openId, clientRequestId }).limit(20).get()
  return (res.data || []).find(function(row) { return row.status !== 'deleted' }) || null
}

async function createAsset(db, openId, meta, options) {
  const checked = validateMeta(meta, options && options.limits)
  if (!checked.ok) return { ok: false, error: checked.error }
  const clientRequestId = String((options && options.clientRequestId) || '')
  const existing = await findByClientRequestId(db, openId, clientRequestId)
  if (existing) return { ok: true, asset: existing, reused: true }

  const assetId = newId()
  const value = checked.value
  const asset = {
    _id: assetId,
    openId,
    clientRequestId: clientRequestId || null,
    status: 'pending',
    filename: value.filename,
    mime: value.mime,
    size: value.size,
    durationSec: value.durationSec,
    sha256: value.sha256,
    cloudPath: 'serve-videos/' + openId + '/' + assetId + '/' + value.filename,
    fileId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    uploadedAt: null,
    deletedAt: null
  }
  const stored = Object.assign({}, asset)
  delete stored._id
  await db.collection('video_assets').doc(assetId).set({ data: stored })
  const taskRow = {
    _id: assetId,
    assetId,
    openId,
    status: 'created',
    reportStatus: null,
    steps: [],
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  const storedTask = Object.assign({}, taskRow)
  delete storedTask._id
  await db.collection('analysis_tasks').doc(assetId).set({ data: storedTask })
  return { ok: true, asset, reused: false }
}

async function getAsset(db, openId, assetId) {
  let res
  try { res = await db.collection('video_assets').doc(String(assetId || '')).get() }
  catch (error) { return null }
  const asset = res && res.data
  if (!asset || asset.openId !== openId || asset.status === 'deleted') return null
  return asset
}

async function listAssets(db, openId, limit) {
  const size = Math.max(1, Math.min(50, Number(limit) || 20))
  const res = await db.collection('video_assets').where({ openId }).orderBy('createdAt', 'desc').limit(size).get()
  return (res.data || []).filter(function(row) { return row.status !== 'deleted' }).map(publicAsset)
}

async function confirmUpload(db, openId, assetId, size, envId) {
  const asset = await getAsset(db, openId, assetId)
  if (!asset) return { ok: false, error: '视频资产不存在' }
  if (asset.status === 'uploaded') return { ok: true, asset }
  if (size !== undefined && size !== null && Number(size) !== Number(asset.size)) return { ok: false, error: '上传大小与资产记录不一致' }

  const now = Date.now()
  await db.collection('video_assets').doc(asset._id).update({
    data: {
      status: 'uploaded',
      uploadedAt: now,
      updatedAt: now,
      fileId: 'cloud://' + String(envId || '') + '/' + asset.cloudPath
    }
  })
  const fileId = 'cloud://' + String(envId || '') + '/' + asset.cloudPath
  const updated = Object.assign({}, asset, { status: 'uploaded', uploadedAt: now, updatedAt: now, fileId })
  await task.touch(db, asset._id, { status: 'uploaded', uploadedAt: now })
  return { ok: true, asset: updated }
}

// httpDelete 由调用方注入，便于测试；返回 {ok, error}。
async function deleteAsset(db, openId, assetId, options) {
  const asset = await getAsset(db, openId, assetId)
  if (!asset) return { ok: false, error: '视频资产不存在' }
  const opts = options || {}
  let storageError = null
  if (asset.status === 'uploaded' && opts.cos && typeof opts.httpDelete === 'function') {
    try {
      const signed = signRequest('delete', Object.assign({ key: asset.cloudPath }, opts.cos))
      const result = await opts.httpDelete(signed)
      if (result && result.ok === false) storageError = result.error || '对象存储删除失败'
    } catch (error) {
      storageError = error.message
    }
  }
  const now = Date.now()
  await db.collection('video_assets').doc(asset._id).update({
    data: { status: 'deleted', deletedAt: now, updatedAt: now, fileId: null }
  })

  const cleaned = {}
  for (const name of RELATED_COLLECTIONS) {
    try {
      const filter = { assetId: asset._id }
      const found = await db.collection(name).where(filter).limit(500).get()
      const rows = found.data || []
      if (rows.length) await db.collection(name).where(filter).remove()
      cleaned[name] = rows.length
    } catch (error) {
      cleaned[name] = 'error: ' + String(error && error.message || error).slice(0, 80)
    }
  }
  return {
    ok: true,
    deleted: true,
    assetId: asset._id,
    storageError,
    related: RELATED_COLLECTIONS.slice(),
    cleaned
  }
}

function buildUploadTicket(asset, cos) {
  if (!cos || !cos.bucket || !cos.region || !cos.secretId || !cos.secretKey) return { ok: false, error: '对象存储未配置，无法签发上传票据' }
  const signed = signRequest('put', Object.assign({ key: asset.cloudPath }, cos))
  return { ok: true, ticket: { method: signed.method, url: signed.url, headers: signed.headers, expiresAt: signed.expiresAt } }
}

module.exports = {
  newId, sanitizeFilename, validateMeta, publicAsset, createAsset, getAsset,
  listAssets, confirmUpload, deleteAsset, buildUploadTicket, RELATED_COLLECTIONS
}
