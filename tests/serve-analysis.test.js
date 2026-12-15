'use strict'
const assert = require('assert')
const crypto = require('crypto')
const Module = require('module')
const { createDb } = require('./helpers/fake-cloud')
const plan = require('../services/frame-extractor/plan')
const schema = require('../cloudfunctions/tennisServeMotionAnalysis/schema')
const { buildReport } = require('../cloudfunctions/tennisServeMotionAnalysis/degrade')
const prompt = require('../cloudfunctions/tennisServeMotionAnalysis/prompt')
const preCore = require('../cloudfunctions/preprocessVideo/core')

let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }

process.env.COS_BUCKET = 'test-123'
process.env.COS_REGION = 'ap-shanghai'
process.env.COS_SECRET_ID = 'sid'
process.env.COS_SECRET_KEY = 'skey'
process.env.ANALYSIS_API_URL = ''
process.env.ANALYSIS_API_KEY = ''
process.env.ANALYSIS_MODEL = ''

function loadHandler(db) {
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
  const file = require.resolve('../cloudfunctions/tennisServeMotionAnalysis/index')
  delete require.cache[file]
  const handler = require(file)
  Module._load = original
  return handler
}

async function setup(withFrames) {
  const db = createDb()
  const handler = loadHandler(db)
  const created = await preCore.createAsset(db, 'open1', { filename: 'serve.mp4', mime: 'video/mp4', size: 1024, durationSec: 30 }, {})
  const assetId = created.asset._id
  await preCore.confirmUpload(db, 'open1', assetId, 1024, 'env1')
  await db.collection('video_assets').doc(assetId).update({ data: { preprocessStatus: 'completed' } })
  const frameSetId = 'fs' + assetId
  await db.collection('frame_sets').doc(frameSetId).set({ data: { assetId, openId: 'open1', strategyVersion: 'v1', probe: { durationSec: 30 }, frameCount: 3, createdAt: Date.now() } })
  const times = withFrames === false ? [] : [0, 1000, 2000]
  const evidenceIds = times.map(function(t) { return plan.evidenceId(assetId, t, 'coarse') })
  times.forEach(function(t, i) {
    const id = evidenceIds[i]
    const row = { frameSetId, assetId, openId: 'open1', timestampMs: t, frameIndex: i, source: 'coarse', storageKey: 'serve-videos/open1/' + assetId + '/frames/' + t + '.jpg', createdAt: Date.now() }
    const stored = Object.assign({}, row); delete stored._id
    db.collection('evidence_frames').doc(id).set({ data: stored })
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
  return { db, handler, assetId, frameSetId, evidenceIds, event, token }
}

function validRaw(analysisId, assetId, frameSetId, evidenceIds) {
  return {
    schemaVersion: schema.SCHEMA_VERSION,
    capability: schema.CAPABILITY,
    analysisId, assetId, frameSetId,
    isServe: true,
    isServeConfidence: 0.9,
    stages: [{ stageId: 'toss', timestampMs: 1000, evidenceRefs: [evidenceIds[0]], confidence: 0.8 }],
    observations: [{ observationId: 'o1', text: '抛球手在画面中可见', evidenceRefs: [evidenceIds[0]], confidence: 0.8 }],
    explanations: [{ explanationId: 'e1', text: '该阶段与抛球动作相关', observationRefs: ['o1'], confidence: 0.7 }],
    suggestions: [{ suggestionId: 's1', text: '可继续观察抛球高度稳定性', explanationRefs: ['e1'], confidence: 0.7 }],
    uncertainties: []
  }
}

function ctx(evidenceIds, assetId, frameSetId) {
  return { analysisId: 'a1', assetId, frameSetId, evidenceIds, durationMs: 30000, evidenceSummary: { frameCount: evidenceIds.length } }
}

function bodyOf(response) { return JSON.parse(response.body) }

function injectModel(raw, calls) {
  return {
    downloadFrame: async function() { return 'YWJj' },
    callModel: async function(messages) {
      calls.count++
      const match = /本次分析元数据：\n([\s\S]*)/.exec(messages[1].content[0].text)
      const meta = JSON.parse(match[1])
      return typeof raw === 'function' ? raw(meta) : raw
    }
  }
}

async function run() {
  await test('Schema 接受合规报告并拒绝无效证据/数值结论', () => {
    const evidenceIds = ['e1', 'e2']
    const context = ctx(evidenceIds, 'asset1', 'fs1')
    const good = validRaw('a1', 'asset1', 'fs1', evidenceIds)
    assert.strictEqual(schema.validateReport(good, context).ok, true)

    const badRef = JSON.parse(JSON.stringify(good))
    badRef.observations[0].evidenceRefs = ['missing']
    assert.strictEqual(schema.validateReport(badRef, context).ok, false)

    const numeric = JSON.parse(JSON.stringify(good))
    numeric.observations[0].text = '发球速度 180 km/h，拍面角度 45 度'
    assert.strictEqual(schema.validateReport(numeric, context).ok, false)

    const badServe = JSON.parse(JSON.stringify(good))
    badServe.isServe = 'yes'
    assert.strictEqual(schema.validateReport(badServe, context).ok, false)
  })

  await test('Schema 校验失败时降级为无结论部分报告', () => {
    const context = ctx(['e1'], 'asset1', 'fs1')
    const report = buildReport(null, context)
    assert.strictEqual(report.status, 'partial')
    assert.strictEqual(report.isServe, null)
    assert.strictEqual(report.observations.length, 0)
    assert.ok(report.uncertainties.length > 0)
  })

  await test('低置信观察移入不确定项，链条引用自动收敛', () => {
    const context = ctx(['e1', 'e2'], 'asset1', 'fs1')
    const raw = validRaw('a1', 'asset1', 'fs1', ['e1', 'e2'])
    raw.observations.push({ observationId: 'o2', text: '疑似抛球偏低', evidenceRefs: ['e2'], confidence: 0.3 })
    raw.explanations.push({ explanationId: 'e2', text: '与抛球高度有关', observationRefs: ['o2'], confidence: 0.6 })
    raw.suggestions.push({ suggestionId: 's2', text: '记录抛球高度', explanationRefs: ['e2'], confidence: 0.6 })
    const report = buildReport(raw, context)
    assert.strictEqual(report.observations.length, 1)
    assert.strictEqual(report.explanations.length, 1)
    assert.strictEqual(report.suggestions.length, 1)
    assert.ok(report.uncertainties.some(function(item) { return item.reason.indexOf('置信度不足') !== -1 }))
  })

  await test('非发球不输出动作结论；无效证据引用被丢弃', () => {
    const context = ctx(['e1', 'e2'], 'asset1', 'fs1')
    const nonServe = validRaw('a1', 'asset1', 'fs1', ['e1'])
    nonServe.isServe = false
    nonServe.isServeConfidence = 0.95
    const report = buildReport(nonServe, context)
    assert.strictEqual(report.isServe, false)
    assert.strictEqual(report.stages.length, 0)
    assert.strictEqual(report.observations.length, 0)

    const badRef = validRaw('a1', 'asset1', 'fs1', ['e1'])
    badRef.observations[0].evidenceRefs = ['e1', 'not-real']
    const cleaned = buildReport(badRef, context)
    assert.strictEqual(cleaned.status, 'partial')
    assert.strictEqual(cleaned.observations.length, 0)
    assert.ok(cleaned.uncertainties.some(function(item) { return item.reason.indexOf('Schema') !== -1 }))
  })

  await test('提示词只引用给定证据 ID，帧选择受上限且含图像数据', () => {
    const frames = Array.from({ length: 100 }, function(_, i) { return { evidenceId: 'e' + i, timestampMs: i * 100, dataUrl: 'data:image/jpeg;base64,YWJj' } })
    assert.strictEqual(prompt.selectFrames(frames, 24).length, 24)
    assert.ok(prompt.SYSTEM_PROMPT.indexOf('禁止输出发球速度') !== -1)
    const messages = prompt.buildMessages({ analysisId: 'a1', assetId: 'x', frameSetId: 'fs', durationMs: 30000, evidenceSummary: {}, frames, maxFrames: 24 })
    assert.strictEqual(messages.length, 2)
    const images = messages[1].content.filter(function(part) { return part.type === 'image_url' })
    assert.strictEqual(images.length, 24)
    assert.ok(images[0].image_url.url.indexOf('data:image/jpeg;base64,') === 0)
  })

  await test('analyze 落库可追溯报告且重复调用复用缓存', async () => {
    const setupResult = await setup()
    const calls = { count: 0 }
    const runtime = injectModel(function(meta) { return validRaw(meta.analysisId, setupResult.assetId, setupResult.frameSetId, setupResult.evidenceIds) }, calls)
    const first = await setupResult.handler.main(setupResult.event('analyze'), runtime)
    assert.strictEqual(first.statusCode, 200)
    const body = bodyOf(first)
    assert.strictEqual(body.status, 'completed')
    assert.strictEqual(body.report.isServe, true)
    assert.strictEqual(body.report.observations.length, 1)
    assert.strictEqual(body.degraded, false)
    assert.strictEqual((await setupResult.db.collection('motion_analyses').where({}).get()).data.length, 1)

    const second = await setupResult.handler.main(setupResult.event('analyze'), runtime)
    assert.strictEqual(second.statusCode, 200)
    assert.strictEqual(calls.count, 1)
  })

  await test('getAnalysis 归属隔离，越权会话不可读', async () => {
    const s = await setup()
    const calls = { count: 0 }
    await s.handler.main(s.event('analyze'), injectModel(function(meta) { return validRaw(meta.analysisId, s.assetId, s.frameSetId, s.evidenceIds) }, calls))
    const ok = await s.handler.main(s.event('getAnalysis'), {})
    assert.strictEqual(ok.statusCode, 200)
    assert.ok(bodyOf(ok).report.isServe === true)

    const other = s.event('getAnalysis')
    other.headers.authorization = 'Bearer ' + crypto.randomBytes(32).toString('hex')
    assert.strictEqual((await s.handler.main(other, {})).statusCode, 401)
  })

  await test('模型输出非法（速度数值）时仅落部分报告，不编造结论', async () => {
    const s = await setup()
    const calls = { count: 0 }
    const runtime = injectModel(function(meta) {
      const raw = validRaw(meta.analysisId, s.assetId, s.frameSetId, s.evidenceIds)
      raw.observations[0].text = '发球速度 180 km/h'
      return raw
    }, calls)
    const response = await s.handler.main(s.event('analyze'), runtime)
    assert.strictEqual(response.statusCode, 200)
    const body = bodyOf(response)
    assert.strictEqual(body.status, 'partial')
    assert.strictEqual(body.report.isServe, null)
    assert.strictEqual(body.report.observations.length, 0)
  })

  await test('无证据帧时拒绝生成分析结论', async () => {
    const s = await setup(false)
    const response = await s.handler.main(s.event('analyze'), injectModel({}, { count: 0 }))
    assert.strictEqual(response.statusCode, 502)
    assert.ok(bodyOf(response).error.indexOf('无证据帧') !== -1)
  })

  console.log('serve-analysis: ' + pass + ' tests passed')
}

run().catch(function(error) { console.error(error); process.exit(1) })
