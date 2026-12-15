'use strict'
const assert = require('assert')
const crypto = require('crypto')
const Module = require('module')
const { createDb } = require('./helpers/fake-cloud')
const plan = require('../services/frame-extractor/plan')
const service = require('../services/frame-extractor')
const preCore = require('../cloudfunctions/preprocessVideo/core')

let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }

process.env.FRAME_EXTRACTOR_URL = 'http://extractor.local/extract'
process.env.COS_BUCKET = 'test-123'
process.env.COS_REGION = 'ap-shanghai'
process.env.COS_SECRET_ID = 'sid'
process.env.COS_SECRET_KEY = 'skey'

function loadHandler(db) {
  const sdk = {
    init: function() {},
    DYNAMIC_CURRENT_ENV: 'cloud1-d0g1q4d5p6fc28083',
    database: function() { return db },
    getWXContext: function() { return { OPENID: 'open1' } }
  }
  const original = Module._load
  Module._load = function(request) {
    if (request === 'wx-server-sdk') return sdk
    return original.apply(this, arguments)
  }
  const file = require.resolve('../cloudfunctions/preprocessVideo/index')
  delete require.cache[file]
  const handler = require(file)
  Module._load = original
  return handler
}

async function setup() {
  const db = createDb()
  const handler = loadHandler(db)
  const created = await preCore.createAsset(db, 'open1', { filename: 'serve.mp4', mime: 'video/mp4', size: 1024, durationSec: 30 }, {})
  await preCore.confirmUpload(db, 'open1', created.asset._id, 1024, 'cloud1-d0g1q4d5p6fc28083')
  const token = crypto.randomBytes(32).toString('hex')
  const hash = crypto.createHash('sha256').update(token).digest('hex')
  await db.collection('ai_tokens').doc('session_' + hash).set({ data: { openId: 'open1', expiresAt: Date.now() + 3600000 } })
  const event = function(action, extra) {
    return {
      httpMethod: 'POST',
      headers: { origin: 'https://zxq1227.github.io', authorization: 'Bearer ' + token },
      body: Object.assign({ action, assetId: created.asset._id }, extra || {})
    }
  }
  return { db, handler, assetId: created.asset._id, event }
}

function fakeResult(assetId) {
  const times = [0, 500, 1000, 1500, 3000, 3100, 3200]
  return {
    ok: true,
    probe: { durationSec: 30, width: 1280, height: 720, fps: '30/1', codec: 'h264' },
    strategyVersion: 'coarse2-dense10-v1',
    peakCount: 1,
    frames: times.map(function(ms, i) {
      return {
        evidenceId: plan.evidenceId(assetId, ms, i === 0 ? 'coarse' : 'dense'),
        timestampMs: ms,
        frameIndex: i,
        source: i === 0 ? 'coarse' : 'dense',
        storageKey: 'serve-videos/open1/' + assetId + '/frames/' + ms + '.jpg'
      }
    })
  }
}

function bodyOf(response) { return JSON.parse(response.body) }

async function run() {
  await test('ffprobe 解析不编造缺失字段', () => {
    const probe = plan.parseProbe({ format: { duration: '30.5' }, streams: [{ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, r_frame_rate: '30/1' }] })
    assert.strictEqual(probe.durationSec, 30.5)
    assert.strictEqual(probe.fps, '30/1')
    assert.strictEqual(plan.parseProbe({}).durationSec, null)
    assert.strictEqual(plan.parseProbe({}).width, null)
  })

  await test('粗采样按 fps 生成时间戳，空时长不产生帧', () => {
    const times = plan.coarseTimes(2, 2)
    assert.deepStrictEqual(times, [0, 0.5, 1, 1.5])
    assert.strictEqual(plan.coarseTimes(0, 2).length, 0)
    assert.strictEqual(plan.coarseTimes(null, 2).length, 0)
  })

  await test('候选区间基于帧间差与最小阈值，低运动时不虚构区间', () => {
    const samples = [
      { timestampSec: 0, value: 0.5 }, { timestampSec: 0.5, value: 10 },
      { timestampSec: 1, value: 2 }, { timestampSec: 2, value: 12 },
      { timestampSec: 2.1, value: 11 }, { timestampSec: 5, value: 1 }
    ]
    const peaks = plan.detectPeaks(samples, { minYdif: 3, peakWindowSec: 0.6, maxPeaks: 3 })
    assert.strictEqual(peaks.length, 2)
    assert.ok(peaks[0].timestampSec <= peaks[1].timestampSec)
    assert.deepStrictEqual(plan.detectPeaks(samples.map(s => ({ timestampSec: s.timestampSec, value: 0.1 })), { minYdif: 3 }), [])
  })

  await test('密集区间时间戳去重排序并受上限约束', () => {
    const intervals = plan.denseIntervals([{ timestampSec: 1, timestampMs: 1000, value: 9 }], { peakWindowSec: 0.2, denseFps: 10 })
    assert.strictEqual(intervals[0].startSec, 0.8)
    assert.strictEqual(intervals[0].endSec, 1.2)
    assert.strictEqual(intervals[0].evidence, 'motion-difference')
    const merged = plan.mergeFrameTimes([0, 1], intervals, { denseFps: 10, maxFrames: 100 })
    const stamps = merged.map(m => m.timestampMs)
    assert.deepStrictEqual(stamps, [0, 800, 900, 1000, 1100, 1200])
    assert.strictEqual(merged[3].source, 'dense+coarse')
    assert.strictEqual(plan.mergeFrameTimes([0, 1], intervals, { maxFrames: 2 }).length, 2)
  })

  await test('证据 ID 由资产+时间戳+来源确定，可复现且不含语义', () => {
    const a = plan.evidenceId('asset1', 1500, 'coarse')
    assert.strictEqual(a, plan.evidenceId('asset1', 1500, 'coarse'))
    assert.notStrictEqual(a, plan.evidenceId('asset1', 1500, 'dense'))
    assert.strictEqual(/^[a-f0-9]{32}$/.test(a), true)
  })

  await test('容器侧只接受安全前缀并正确解析 YDIF', () => {
    assert.strictEqual(service.safePrefix('serve-videos/open1/abc'), 'serve-videos/open1/abc')
    assert.throws(() => service.safePrefix('../../etc'))
    const parsed = service.parseYdif('frame:0 pts_time:0.5 lavfi.signalstats.YDIF=4.2\nframe:1 pts_time:0.6 lavfi.signalstats.YDIF=8.1')
    assert.deepStrictEqual(parsed, [{ timestampSec: 0.5, value: 4.2 }, { timestampSec: 0.6, value: 8.1 }])
  })

  await test('startPreprocess 落库帧集与证据帧，且重复调用幂等', async () => {
    const { handler, assetId, event, db } = await setup()
    let calls = 0
    const runtime = { httpPost: async function() { calls++; return fakeResult(assetId) } }
    const first = await handler.main(event('startPreprocess'), runtime)
    assert.strictEqual(first.statusCode, 200)
    const payload = bodyOf(first)
    assert.strictEqual(payload.frameSet.frameCount, 7)
    assert.strictEqual(payload.reused, false)
    assert.strictEqual((await db.collection('frame_sets').where({}).get()).data.length, 1)
    assert.strictEqual((await db.collection('evidence_frames').where({}).get()).data.length, 7)

    const second = await handler.main(event('startPreprocess'), runtime)
    assert.strictEqual(bodyOf(second).reused, true)
    assert.strictEqual(calls, 1)
  })

  await test('getFrameSet 严格归属隔离，不返回公开 URL', async () => {
    const { handler, assetId, event } = await setup()
    await handler.main(event('startPreprocess'), { httpPost: async () => fakeResult(assetId) })
    const ok = await handler.main(event('getFrameSet'), {})
    assert.strictEqual(ok.statusCode, 200)
    const body = bodyOf(ok)
    assert.strictEqual(body.frames.length, 7)
    assert.strictEqual(JSON.stringify(body).indexOf('https://') === -1, true)
    assert.strictEqual(JSON.stringify(body).indexOf('cos.myqcloud') === -1, true)

    const other = event('getFrameSet')
    const token = crypto.randomBytes(32).toString('hex')
    const hash = crypto.createHash('sha256').update(token).digest('hex')
    assert.ok(other.headers.authorization)
    other.headers.authorization = 'Bearer ' + token
    const forbidden = await handler.main(other, {})
    assert.strictEqual(forbidden.statusCode, 401)
  })

  await test('抽帧服务失败时标记失败且不写入伪造帧', async () => {
    const { handler, assetId, event, db } = await setup()
    const failed = await handler.main(event('startPreprocess'), {
      httpPost: async function() { throw new Error('extractor down') }
    })
    assert.strictEqual(failed.statusCode, 502)
    assert.strictEqual((await db.collection('evidence_frames').where({}).get()).data.length, 0)
    const asset = await db.collection('video_assets').doc(assetId).get()
    assert.strictEqual(asset.data.preprocessStatus, 'failed')
  })

  await test('结果含被禁止的运动学字段时拒绝落库', async () => {
    const { handler, assetId, event, db } = await setup()
    const bad = fakeResult(assetId)
    bad.spinRate = 3200
    const response = await handler.main(event('startPreprocess'), { httpPost: async () => bad })
    assert.strictEqual(response.statusCode, 502)
    assert.ok(bodyOf(response).error.indexOf('禁止') !== -1)
    assert.strictEqual((await db.collection('evidence_frames').where({}).get()).data.length, 0)
  })

  console.log('preprocess: ' + pass + ' tests passed')
}

run().catch(function(error) { console.error(error); process.exit(1) })
