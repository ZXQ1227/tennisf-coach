'use strict'
const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { createDb } = require('./helpers/fake-cloud')
const plan = require('../services/frame-extractor/plan')
const preCore = require('../cloudfunctions/preprocessVideo/core')
const videoCore = require('../cloudfunctions/h5VideoAsset/core')

let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }

process.env.COS_BUCKET = 'test-123'
process.env.COS_REGION = 'ap-shanghai'
process.env.COS_SECRET_ID = 'sid'
process.env.COS_SECRET_KEY = 'skey'
process.env.FRAME_EXTRACTOR_URL = 'http://extractor.local/extract'
process.env.ANALYSIS_API_URL = ''
process.env.ANALYSIS_API_KEY = ''
process.env.ANALYSIS_MODEL = ''

function loadHandler(relative, db) {
  const sdk = {
    init: function() {},
    DYNAMIC_CURRENT_ENV: 'env',
    database: function() { return db },
    getWXContext: function() { return { OPENID: 'open1' } }
  }
  const original = Module._load
  Module._load = function(request) {
    if (request === 'wx-server-sdk') return sdk
    return original.apply(this, arguments)
  }
  const file = require.resolve(relative)
  delete require.cache[file]
  const handler = require(file)
  Module._load = original
  return handler
}

async function setup() {
  const db = createDb()
  const created = await preCore.createAsset(db, 'open1', { filename: 'serve.mp4', mime: 'video/mp4', size: 1024, durationSec: 30 }, {})
  const assetId = created.asset._id
  await preCore.confirmUpload(db, 'open1', assetId, 1024, 'env1')
  const frameSetId = 'fs' + assetId
  const times = [0, 1000, 2000]
  const evidenceIds = times.map(function(t) { return plan.evidenceId(assetId, t, 'coarse') })
  await db.collection('frame_sets').doc(frameSetId).set({ data: { assetId, openId: 'open1', strategyVersion: 'v1', probe: { durationSec: 30 }, frameCount: 3, createdAt: Date.now() } })
  times.forEach(function(t, i) {
    const row = { _id: evidenceIds[i], frameSetId, assetId, openId: 'open1', timestampMs: t, frameIndex: i, source: 'coarse', storageKey: 'serve-videos/open1/' + assetId + '/frames/' + t + '.jpg', createdAt: Date.now() }
    const stored = Object.assign({}, row); delete stored._id
    db.collection('evidence_frames').doc(evidenceIds[i]).set({ data: stored })
  })
  const token = crypto.randomBytes(32).toString('hex')
  const hash = crypto.createHash('sha256').update(token).digest('hex')
  await db.collection('ai_tokens').doc('session_' + hash).set({ data: { openId: 'open1', expiresAt: Date.now() + 3600000 } })
  const event = function(action, extra) {
    return {
      httpMethod: 'POST',
      headers: { origin: 'https://zxq1227.github.io', authorization: 'Bearer ' + token },
      body: Object.assign({ action, assetId }, extra || {})
    }
  }
  return { db, assetId, frameSetId, evidenceIds, token, event }
}

function bodyOf(response) { return JSON.parse(response.body) }

function fakeFrames(assetId) {
  return {
    ok: true,
    probe: { durationSec: 30, width: 1280, height: 720, fps: '30/1', codec: 'h264' },
    strategyVersion: 'coarse2-dense10-v1',
    peakCount: 1,
    frames: [0, 1000].map(function(ms, i) {
      return {
        evidenceId: plan.evidenceId(assetId, ms, 'coarse'),
        timestampMs: ms,
        frameIndex: i,
        source: 'coarse',
        storageKey: 'serve-videos/open1/' + assetId + '/frames/' + ms + '.jpg'
      }
    })
  }
}

function validRaw(meta, assetId, frameSetId, evidenceIds) {
  return {
    schemaVersion: 'serve-analysis.v1',
    capability: 'tennis_serve_motion_analysis',
    analysisId: meta.analysisId,
    assetId, frameSetId,
    isServe: true,
    isServeConfidence: 0.9,
    stages: [],
    observations: [{ observationId: 'o1', text: '画面中可见抛球动作', evidenceRefs: [evidenceIds[0]], confidence: 0.8 }],
    explanations: [{ explanationId: 'e1', text: '与抛球阶段相关', observationRefs: ['o1'], confidence: 0.7 }],
    suggestions: [{ suggestionId: 's1', text: '继续记录抛球高度', explanationRefs: ['e1'], confidence: 0.7 }],
    uncertainties: []
  }
}

async function run() {
  await test('上传完成即创建任务，状态由 created 流转到 uploaded', async () => {
    const created = await preCore.createAsset(createDb(), 'open1', { filename: 'a.mp4', size: 10 }, {})
    assert.strictEqual(created.ok, true)
    const db = createDb()
    const c = await preCore.createAsset(db, 'open1', { filename: 'a.mp4', size: 10 }, {})
    await preCore.confirmUpload(db, 'open1', c.asset._id, 10, 'env')
    const task = (await db.collection('analysis_tasks').doc(c.asset._id).get()).data
    assert.strictEqual(task.status, 'uploaded')
    assert.strictEqual(task.assetId, c.asset._id)
  })

  await test('预处理写入 preprocessing / preprocessed 任务状态', async () => {
    const s = await setup()
    const handler = loadHandler('../cloudfunctions/preprocessVideo/index', s.db)
    const response = await handler.main(s.event('startPreprocess'), { httpPost: async () => fakeFrames(s.assetId) })
    assert.strictEqual(response.statusCode, 200)
    const task = (await s.db.collection('analysis_tasks').doc(s.assetId).get()).data
    assert.strictEqual(task.status, 'preprocessed')
  })

  await test('分析完成后任务状态与报告状态一致', async () => {
    const s = await setup()
    await s.db.collection('video_assets').doc(s.assetId).update({ data: { preprocessStatus: 'completed' } })
    const handler = loadHandler('../cloudfunctions/tennisServeMotionAnalysis/index', s.db)
    const runtime = {
      downloadFrame: async () => 'YWJj',
      callModel: async function(messages) {
        const meta = JSON.parse(/本次分析元数据：\n([\s\S]*)/.exec(messages[1].content[0].text)[1])
        return validRaw(meta, s.assetId, s.frameSetId, s.evidenceIds)
      }
    }
    const response = await handler.main(s.event('analyze'), runtime)
    assert.strictEqual(response.statusCode, 200)
    assert.strictEqual(bodyOf(response).status, 'completed')
    const task = (await s.db.collection('analysis_tasks').doc(s.assetId).get()).data
    assert.strictEqual(task.status, 'completed')
    assert.strictEqual(task.reportStatus, 'completed')
  })

  await test('getTask 返回可轮询状态且越权会话不可读', async () => {
    const s = await setup()
    const handler = loadHandler('../cloudfunctions/tennisServeMotionAnalysis/index', s.db)
    const ok = await handler.main(s.event('getTask'), {})
    assert.strictEqual(ok.statusCode, 200)
    assert.strictEqual(bodyOf(ok).status, 'uploaded')
    const other = s.event('getTask')
    other.headers.authorization = 'Bearer ' + crypto.randomBytes(32).toString('hex')
    assert.strictEqual((await handler.main(other, {})).statusCode, 401)
  })

  await test('getFrameUrls 只签发已知证据帧且不超过 20 条', async () => {
    const s = await setup()
    const handler = loadHandler('../cloudfunctions/tennisServeMotionAnalysis/index', s.db)
    const response = await handler.main(s.event('getFrameUrls', { evidenceIds: [s.evidenceIds[0], 'unknown'] }), {})
    assert.strictEqual(response.statusCode, 200)
    const urls = bodyOf(response).urls
    assert.strictEqual(urls.length, 1)
    assert.strictEqual(urls[0].evidenceId, s.evidenceIds[0])
    assert.ok(urls[0].url.indexOf('https://') === 0)
    assert.ok(Number(urls[0].expiresAt) > Date.now())
  })

  await test('retryTask 清除旧报告并把任务重置为 uploaded', async () => {
    const s = await setup()
    await s.db.collection('motion_analyses').doc('old').set({ data: { assetId: s.assetId, openId: 'open1', status: 'partial', createdAt: Date.now() } })
    await s.db.collection('analysis_tasks').doc(s.assetId).update({ data: { status: 'failed', reportStatus: null, error: 'boom' } })
    const handler = loadHandler('../cloudfunctions/tennisServeMotionAnalysis/index', s.db)
    const response = await handler.main(s.event('retryTask'), {})
    assert.strictEqual(response.statusCode, 200)
    const task = (await s.db.collection('analysis_tasks').doc(s.assetId).get()).data
    assert.strictEqual(task.status, 'uploaded')
    assert.strictEqual(task.error, null)
    assert.strictEqual((await s.db.collection('motion_analyses').where({}).get()).data.length, 0)
  })

  await test('deleteAsset 级联清理帧集、证据帧、报告与任务', async () => {
    const s = await setup()
    await s.db.collection('motion_analyses').doc('a1').set({ data: { assetId: s.assetId, openId: 'open1', status: 'completed', createdAt: Date.now() } })
    const result = await videoCore.deleteAsset(s.db, 'open1', s.assetId, {
      cos: { bucket: 'test-123', region: 'ap-shanghai', secretId: 'sid', secretKey: 'skey' },
      httpDelete: async () => ({ ok: true })
    })
    assert.strictEqual(result.ok, true)
    assert.strictEqual(result.cleaned.frame_sets, 1)
    assert.strictEqual(result.cleaned.evidence_frames, 3)
    assert.strictEqual(result.cleaned.motion_analyses, 1)
    assert.strictEqual(result.cleaned.analysis_tasks, 1)
    for (const name of ['frame_sets', 'evidence_frames', 'motion_analyses', 'analysis_tasks']) {
      assert.strictEqual((await s.db.collection(name).where({}).get()).data.length, 0)
    }
  })

  await test('H5 报告页入口存在且脚本语法可解析', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../coach.html'), 'utf8')
    new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1])
    for (const token of ['reportView', 'openServeReport', 'getTask', 'getFrameUrls', 'retryServeReport', 'viewReportBtn', 'PREPROCESS_API', 'ANALYSIS_API']) {
      assert.ok(html.indexOf(token) !== -1, '缺少 ' + token)
    }
  })

  console.log('analysis-task: ' + pass + ' tests passed')
}

run().catch(function(error) { console.error(error); process.exit(1) })
