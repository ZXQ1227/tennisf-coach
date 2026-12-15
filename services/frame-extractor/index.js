'use strict'
// CloudBase Run 容器服务：接收服务端签发的视频 GET URL，使用 FFmpeg 抽帧，
// 将帧图以服务端签发的 PUT URL 上传回私有 COS，只返回时间戳与存储键元信息。
// 本服务不产生任何动作语义结论，不做 AI 分析。

const http = require('http')
const https = require('https')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { promisify } = require('util')
const { signRequest } = require('./cos-sign')
const plan = require('./plan')

const run = promisify(execFile)
const PORT = Number(process.env.PORT) || 8080
const MAX_VIDEO_BYTES = 200 * 1024 * 1024
const MAX_FRAME_FILES = 1000

function readBody(req) {
  return new Promise(function(resolve, reject) {
    let raw = ''
    req.on('data', function(chunk) {
      raw += chunk
      if (raw.length > 64 * 1024) reject(new Error('request too large'))
    })
    req.on('end', function() {
      try { resolve(JSON.parse(raw || '{}')) } catch (error) { reject(new Error('invalid json')) }
    })
    req.on('error', reject)
  })
}

function downloadVideo(url, dest, headers) {
  return new Promise(function(resolve, reject) {
    let received = 0
    const file = fs.createWriteStream(dest)
    function fetch(current, redirects) {
      if (redirects > 3) return reject(new Error('too many redirects'))
      const options = headers && Object.keys(headers).length ? { headers } : {}
      https.get(current, options, function(res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume(); file.close(); return fetch(res.headers.location, redirects + 1)
        }
        if (res.statusCode !== 200) { res.resume(); file.close(); return reject(new Error('download HTTP ' + res.statusCode)) }
        const limit = Number(res.headers['content-length']) || 0
        if (limit > MAX_VIDEO_BYTES) { res.destroy(); file.close(); return reject(new Error('video too large')) }
        res.on('data', function(chunk) {
          received += chunk.length
          if (received > MAX_VIDEO_BYTES) { res.destroy(); file.close(); return reject(new Error('video too large')) }
          file.write(chunk)
        })
        res.on('end', function() { file.end(); resolve() })
        res.on('error', reject)
      }).on('error', reject)
    }
    fetch(url, 0)
  })
}

function parseYdif(raw) {
  let current = null
  const samples = []
  for (const line of String(raw || '').split(/\r?\n/)) {
    const pts = /pts_time:([0-9.]+)/.exec(line)
    if (pts) current = Number(pts[1])
    const ydif = /lavfi\.signalstats\.YDIF=([0-9.]+)/.exec(line)
    if (ydif && Number.isFinite(current)) samples.push({ timestampSec: current, value: Number(ydif[1]) })
  }
  return samples
}

function safePrefix(value) {
  const prefix = String(value || '')
  if (!/^[A-Za-z0-9/_-]+$/.test(prefix) || prefix.indexOf('..') !== -1) throw new Error('invalid key prefix')
  return prefix.replace(/^\/+|\/+$/g, '')
}

function listFrames(dir, prefix) {
  return fs.readdirSync(dir).filter(function(name) { return name.indexOf(prefix) === 0 && /\.jpg$/.test(name) }).sort()
}

async function putFrame(filePath, key, cos) {
  const signed = signRequest('put', Object.assign({ key }, cos))
  const body = fs.readFileSync(filePath)
  return new Promise(function(resolve, reject) {
    const url = new URL(signed.url)
    const req = https.request({
      hostname: url.hostname, path: url.pathname, method: 'PUT',
      headers: Object.assign({ 'Content-Length': body.length, 'Content-Type': 'image/jpeg' }, signed.headers)
    }, function(res) {
      res.resume()
      res.on('end', function() { resolve(res.statusCode >= 200 && res.statusCode < 300) })
    })
    req.on('error', reject)
    req.setTimeout(15000, function() { req.destroy(new Error('frame upload timeout')) })
    req.end(body)
  })
}

async function extract(payload, cos) {
  const url = String(payload.videoUrl || '')
  if (!/^https:\/\//.test(url)) throw new Error('invalid video url')
  const prefix = safePrefix(payload.keyPrefix)
  const assetId = String(payload.assetId || '')
  if (!/^[a-f0-9]{32}$/.test(assetId)) throw new Error('invalid asset id')
  const strategy = plan.normalizeStrategy(payload.strategy)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-frames-'))
  const videoPath = path.join(tmpDir, 'input.video')

  try {
    await downloadVideo(url, videoPath, payload.videoHeaders)
    const probeResult = await run('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=index,codec_type,codec_name,width,height,r_frame_rate',
      '-of', 'json', videoPath
    ], { maxBuffer: 4 * 1024 * 1024, timeout: 30000 })
    const probe = plan.parseProbe(probeResult.stdout)
    if (!probe.durationSec) throw new Error('无法读取视频时长')

    const metadataPath = path.join(tmpDir, 'ydif.txt')
    await run('ffmpeg', [
      '-y', '-v', 'error', '-i', videoPath,
      '-vf', 'fps=' + strategy.coarseFps + ',signalstats,metadata=print:file=' + metadataPath,
      '-f', 'null', '-'
    ], { maxBuffer: 8 * 1024 * 1024, timeout: 120000 })
    await run('ffmpeg', [
      '-y', '-v', 'error', '-i', videoPath,
      '-vf', 'fps=' + strategy.coarseFps, '-q:v', '5',
      path.join(tmpDir, 'coarse_%04d.jpg')
    ], { maxBuffer: 8 * 1024 * 1024, timeout: 120000 })

    const peaks = plan.detectPeaks(parseYdif(fs.readFileSync(metadataPath, 'utf8')), strategy)
    const intervals = plan.denseIntervals(peaks, strategy)

    for (let i = 0; i < intervals.length; i++) {
      const item = intervals[i]
      const duration = item.endSec - item.startSec
      await run('ffmpeg', [
        '-y', '-v', 'error',
        '-ss', item.startSec.toFixed(3), '-t', duration.toFixed(3),
        '-i', videoPath, '-vf', 'fps=' + strategy.denseFps, '-q:v', '5',
        path.join(tmpDir, 'dense_' + i + '_%04d.jpg')
      ], { maxBuffer: 8 * 1024 * 1024, timeout: 120000 })
    }

    const frames = []
    for (const name of listFrames(tmpDir, 'coarse_')) {
      const index = Number(name.match(/(\d+)\.jpg$/)[1]) - 1
      frames.push({ timestampMs: Math.round(index / strategy.coarseFps * 1000), source: 'coarse', file: path.join(tmpDir, name) })
    }
    for (let i = 0; i < intervals.length; i++) {
      for (const name of listFrames(tmpDir, 'dense_' + i + '_')) {
        const index = Number(name.match(/(\d+)\.jpg$/)[1]) - 1
        frames.push({
          timestampMs: Math.round((intervals[i].startSec + index / strategy.denseFps) * 1000),
          source: 'dense', file: path.join(tmpDir, name)
        })
      }
    }
    frames.sort(function(a, b) { return a.timestampMs - b.timestampMs })

    const unique = []
    for (const frame of frames) {
      if (unique.length && unique[unique.length - 1].timestampMs === frame.timestampMs) {
        unique[unique.length - 1].source = 'dense+coarse'
        continue
      }
      unique.push(frame)
      if (unique.length >= strategy.maxFrames) break
    }

    const stored = []
    for (let i = 0; i < unique.length && i < MAX_FRAME_FILES; i++) {
      const frame = unique[i]
      const key = prefix + '/frames/' + frame.timestampMs + '.jpg'
      const ok = await putFrame(frame.file, key, cos)
      if (!ok) throw new Error('帧上传失败：' + key)
      stored.push({
        evidenceId: plan.evidenceId(assetId, frame.timestampMs, frame.source),
        timestampMs: frame.timestampMs,
        frameIndex: i,
        source: frame.source,
        storageKey: key
      })
    }

    return {
      ok: true,
      probe,
      strategyVersion: strategy.strategyVersion,
      coarseCount: unique.filter(function(f) { return f.source !== 'dense' }).length,
      peakCount: peaks.length,
      frames: stored
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

const server = http.createServer(async function(req, res) {
  if (req.method !== 'POST' || req.url !== '/extract') {
    res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"not found"}'); return
  }
  try {
    const payload = await readBody(req)
    const cos = {
      bucket: process.env.COS_BUCKET || payload.cos && payload.cos.bucket,
      region: process.env.COS_REGION || payload.cos && payload.cos.region,
      secretId: process.env.COS_SECRET_ID || payload.cos && payload.cos.secretId,
      secretKey: process.env.COS_SECRET_KEY || payload.cos && payload.cos.secretKey,
      token: process.env.COS_TOKEN || payload.cos && payload.cos.token || '',
      expireSec: 600
    }
    const result = await extract(payload, cos)
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result))
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: String(error && error.message || error) }))
  }
})

if (require.main === module) server.listen(PORT, function() { console.log('frame-extractor listening on ' + PORT) })

module.exports = { server, extract, parseYdif, safePrefix }
