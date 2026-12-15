'use strict'
// 纯函数：粗采样 + 基于帧间差（YDIF）的候选区间密集采样决策。
// 不依赖 ffmpeg 二进制，便于离线单测；不产生任何动作语义结论。

const DEFAULT_STRATEGY = {
  coarseFps: 2,
  denseFps: 10,
  peakWindowSec: 0.6,
  maxPeaks: 3,
  minYdif: 3,
  maxFrames: 240,
  strategyVersion: 'coarse2-dense10-v1'
}

function normalizeStrategy(input) {
  const s = Object.assign({}, DEFAULT_STRATEGY, input || {})
  s.coarseFps = Math.max(1, Math.min(10, Number(s.coarseFps) || DEFAULT_STRATEGY.coarseFps))
  s.denseFps = Math.max(s.coarseFps, Math.min(30, Number(s.denseFps) || DEFAULT_STRATEGY.denseFps))
  s.peakWindowSec = Math.max(0.2, Math.min(2, Number(s.peakWindowSec) || DEFAULT_STRATEGY.peakWindowSec))
  s.maxPeaks = Math.max(0, Math.min(8, Number(s.maxPeaks) || DEFAULT_STRATEGY.maxPeaks))
  s.minYdif = Math.max(0, Number(s.minYdif) || DEFAULT_STRATEGY.minYdif)
  s.maxFrames = Math.max(1, Math.min(1000, Number(s.maxFrames) || DEFAULT_STRATEGY.maxFrames))
  return s
}

function parseProbe(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json
  const format = (data && data.format) || {}
  const stream = (data && data.streams && data.streams.find(function(s) { return s.codec_type === 'video' })) || {}
  const duration = Number(format.duration)
  return {
    durationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
    width: Number(stream.width) > 0 ? Number(stream.width) : null,
    height: Number(stream.height) > 0 ? Number(stream.height) : null,
    fps: typeof stream.r_frame_rate === 'string' && /\d+\/\d+/.test(stream.r_frame_rate) ? stream.r_frame_rate : null,
    codec: stream.codec_name || null
  }
}

function coarseTimes(durationSec, fps) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return []
  const rate = Math.max(1, Number(fps) || 1)
  const times = []
  for (let t = 0; t < durationSec; t += 1 / rate) times.push(Math.round(t * 1000) / 1000)
  return times
}

// samples: [{ timestampSec, value }]，来自 ffmpeg signalstats 的 YDIF。
function detectPeaks(samples, strategy) {
  const s = normalizeStrategy(strategy)
  const valid = (Array.isArray(samples) ? samples : []).filter(function(item) {
    return item && Number.isFinite(item.timestampSec) && Number.isFinite(item.value)
  })
  if (valid.length === 0 || s.maxPeaks === 0) return []
  const candidates = valid.filter(function(item) { return item.value >= s.minYdif })
  if (candidates.length === 0) return []
  candidates.sort(function(a, b) { return b.value - a.value })

  const chosen = []
  for (const item of candidates) {
    const separated = chosen.every(function(peak) {
      return Math.abs(peak.timestampSec - item.timestampSec) >= s.peakWindowSec
    })
    if (separated) chosen.push({ timestampSec: item.timestampSec, timestampMs: Math.round(item.timestampSec * 1000), value: item.value })
    if (chosen.length >= s.maxPeaks) break
  }
  return chosen.sort(function(a, b) { return a.timestampSec - b.timestampSec })
}

function denseIntervals(peaks, strategy) {
  const s = normalizeStrategy(strategy)
  return peaks.map(function(peak) {
    return {
      startSec: Math.max(0, peak.timestampSec - s.peakWindowSec),
      endSec: peak.timestampSec + s.peakWindowSec,
      peakTimestampMs: peak.timestampMs,
      evidence: 'motion-difference'
    }
  })
}

function mergeFrameTimes(coarse, intervals, strategy) {
  const s = normalizeStrategy(strategy)
  const times = (coarse || []).map(function(t) { return { timestampMs: Math.round(Number(t) * 1000), source: 'coarse' } })
  for (const interval of intervals || []) {
    const start = Number(interval.startSec)
    const end = Number(interval.endSec)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    const steps = Math.max(1, Math.round((end - start) * s.denseFps))
    for (let i = 0; i <= steps; i++) {
      const ms = Math.round((start + i / s.denseFps) * 1000)
      const existing = times.find(function(item) { return item.timestampMs === ms })
      if (existing) { existing.source = 'dense+coarse'; continue }
      times.push({ timestampMs: ms, source: 'dense' })
    }
  }
  times.sort(function(a, b) { return a.timestampMs - b.timestampMs })
  return times.slice(0, s.maxFrames)
}

function evidenceId(assetId, timestampMs, source) {
  const crypto = require('crypto')
  return crypto.createHash('sha256')
    .update(String(assetId) + ':' + Number(timestampMs) + ':' + String(source || ''))
    .digest('hex').slice(0, 32)
}

module.exports = {
  DEFAULT_STRATEGY, normalizeStrategy, parseProbe, coarseTimes,
  detectPeaks, denseIntervals, mergeFrameTimes, evidenceId
}
