'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')
const dataApi = require('../utils/player-data')
const profileCore = require('../cloudfunctions/playerData/core')
const storage = {}
const calls = []
const app = { globalData: {}, refreshPlayer() {}, bindPrivacyPopup() {}, unbindPrivacyPopup() {} }
const recommendations = new Map()
const networkHandlers = new Set()
let identity = 'p1'
let offline = false
let sequence = 1
let staleStart = false
let serviceFailure = false
let recommendationHook = null
let startHook = null
const plan = { status: 'ready', type: 'serve', title: '二发入区校准', durationMin: 20, reason: '根据档案先建立基线', mode: 'calibration', requiredOutcome: '尝试与成功数', protocol: { id: 'serve.in.v1', name: '二发入区校准', condition: '固定同一发球区', attempts: 20 } }
global.getApp = () => app
global.wx = {
  cloud: {
    database: () => ({}),
    async callFunction(input) {
      calls.push(input)
      if (offline) throw new Error('network offline')
      if (input.name === 'getOpenId') return { result: { openid: identity } }
      if (input.name === 'getTrainingTips') return { result: { tips: [] } }
      if (serviceFailure) throw { errCode: -501000, errMsg: 'cloud.callFunction:fail FunctionName parameter could not be found. https://docs.cloudbase.net/error-code/basic/FUNCTION_NOT_FOUND (trace: example)' }
      const action = input.data.action
      if (action === 'recommend') {
        const profile = { playerId: identity, profileVersion: 1, capabilities: {}, competition: {} }
        const selected = profileCore.recommend(profile, { goals: ['提升发球威胁'], injuries: [] }, input.data.options)
        const recommendationId = 'rec-' + sequence++
        recommendations.set(recommendationId, selected)
        const response = { result: { success: true, recommendationId, profile, plan: selected } }
        return recommendationHook ? recommendationHook(input, response) : response
      }
      if (action === 'start') {
        const response = { result: staleStart ? { error: '档案已更新' } : { success: true, plan: recommendations.get(input.data.recommendationId) || plan } }
        return startHook ? startHook(response) : response
      }
      if (action === 'saveTraining') return { result: { success: true, sessionId: input.data.session.sessionId, profileStatus: 'ready' } }
      throw new Error('unexpected action: ' + action)
    }
  },
  getStorageSync: key => storage[key], setStorageSync: (key, value) => { storage[key] = JSON.parse(JSON.stringify(value)) },
  onNetworkStatusChange: callback => networkHandlers.add(callback), offNetworkStatusChange: callback => networkHandlers.delete(callback),
  getWindowInfo: () => ({ statusBarHeight: 44 }), getMenuButtonBoundingClientRect: () => ({ top: 48, height: 32 }),
  showToast(value) { calls.push({ toast: value.title }) },
  navigateTo(value) { calls.push({ navigateTo: value.url }) }, redirectTo(value) { calls.push({ redirectTo: value.url }) },
  vibrateShort() {}, showModal() {}, navigateBack() {}, reLaunch() {}
}
function page(name) {
  const filename = path.resolve(__dirname, '../pages/' + name + '/' + name + '.js')
  let config
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require: createRequire(filename), getApp: () => app, wx: global.wx, Page: value => { config = value },
    console, Date, Math, Number, getCurrentPages: () => [], setInterval: () => 1, clearInterval() {}, setTimeout: fn => fn()
  }, { filename })
  config.data = JSON.parse(JSON.stringify(config.data))
  config.setData = function(value) { Object.assign(this.data, value) }
  return config
}
let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }
async function run() {
  await test('准备页读档案后生成建议，开始前再次校验', async () => {
    const p = page('training-prep')
    p.onLoad({ type: 'serve' }); await new Promise(resolve => setImmediate(resolve))
    assert.strictEqual(p.data.recommendation.type, 'serve')
    assert.strictEqual(app.globalData.currentTraining.ownerId, 'p1')
    await p.startSession()
    assert.ok(calls.some(c => c.data && c.data.action === 'start'))
    assert.ok(calls.some(c => c.navigateTo && c.navigateTo.includes('training-session')))
  })
  await test('档案过期不会进入训练，刷新后让用户重新开始', async () => {
    calls.length = 0
    const p = page('training-prep'); p.onLoad({ type: 'serve' }); await new Promise(resolve => setImmediate(resolve))
    staleStart = true; await p.startSession(); staleStart = false
    assert.ok(!calls.some(c => c.navigateTo)); assert.ok(calls.some(c => c.toast === '档案已更新'))
  })
  await test('未计数训练仍整次保存，只在确认成功后跳总结', async () => {
    calls.length = 0
    const p = page('training-session'); p.onLoad({ type: 'serve', name: 'serve' }); p.data.elapsed = 120
    await p._saveAndNavigate()
    const call = calls.find(c => c.data && c.data.action === 'saveTraining')
    assert.strictEqual(call.data.session.swingCount, null)
    assert.strictEqual(call.data.session.durationSec, 120)
    assert.strictEqual(app.globalData.lastTrainingSession.saved, true)
    assert.ok(calls.some(c => c.redirectTo && c.redirectTo.includes('training-summary')))
    assert.ok(!calls.some(c => c.name === 'saveSwingStats' || c.name === 'saveScoreSnapshot'))
  })
  await test('记录质量可以为0成功，非法成功数不会加入组结果', async () => {
    const p = page('training-session'); p.onLoad({ type: 'serve', name: 'serve' })
    p.data.drillAttempts = '20'; p.data.drillSuccesses = '21'; p.addDrill(); assert.strictEqual(p.data.drills.length, 0)
    p.data.drillSuccesses = '0'; p.addDrill(); assert.strictEqual(p.data.drills.length, 1); assert.strictEqual(p.data.drills[0].successes, 0)
  })
  await test('离线保存失败仍在本人空间保留待同步记录，不显示保存成功', async () => {
    calls.length = 0
    const p = page('training-session'); p.onLoad({ type: 'serve', name: 'serve' }); p.data.elapsed = 120
    offline = true; await p._saveAndNavigate(); offline = false
    assert.ok(p.data.saveError); assert.ok(!calls.some(c => c.redirectTo))
    assert.strictEqual(Object.keys(storage.trainingPending_p1).length, 1)
    assert.strictEqual(await dataApi.retryPending(), 1)
    assert.strictEqual(Object.keys(storage.trainingPending_p1).length, 0)
  })
  await test('账号切换不会把原账号草稿提交到新账号', async () => {
    const session = { sessionId: 'saved-offline', trainingType: 'free', durationSec: 60, occurredAt: Date.now() }
    identity = 'p2'; calls.length = 0
    await assert.rejects(dataApi.saveTraining(session, 'p1'), /账号已变化/)
    assert.ok(!calls.some(c => c.data && c.data.action === 'saveTraining'))
    assert.ok(storage.trainingPending_p1[session.sessionId]); identity = 'p1'
    await dataApi.retryPending()
  })
  await test('总结页只读取保存状态，不因反复打开重复写快照', async () => {
    calls.length = 0
    const p = page('training-summary'); p.onLoad()
    assert.match(p.data.saveStatusText, /训练已保存/)
    assert.ok(!calls.some(c => c.name === 'saveScoreSnapshot'))
  })
  await test('档案服务缺失时，首页和准备页均显示短提示且不残留正在读取', async () => {
    serviceFailure = true; calls.length = 0
    const p = page('training-prep'); p.onLoad({ type: 'serve' })
    await new Promise(resolve => setImmediate(resolve))
    assert.strictEqual(p.data.recommendationLoading, false)
    assert.strictEqual(p.data.recommendation, null)
    assert.doesNotMatch(p.data.aiTip, /正在/)
    assert.doesNotMatch(p.data.contextError, /cloud|FunctionName|https|trace/)
    await p.startSession(); assert.ok(!calls.some(c => c.navigateTo))
    const home = page('profile'); await home.loadDynamicProfile()
    assert.doesNotMatch(home.data.profileStatusText, /cloud|FunctionName|https|trace/)
    assert.strictEqual(home.data.capabilityRows.length, 0)
    serviceFailure = false
    await p.loadRecommendation()
    assert.strictEqual(p.data.contextError, '')
    assert.strictEqual(p.data.recommendation.status, 'ready')
  })
  await test('发球推荐可切换正手，开始及保存都使用新建议与正手协议', async () => {
    const p = page('training-prep'); p.onLoad({ type: 'free' }); await new Promise(resolve => setImmediate(resolve))
    assert.strictEqual(p.data.recommendation.type, 'serve')
    const previous = p._recommendationId
    await p.selectTrainingType({ currentTarget: { dataset: { type: 'forehand' } } })
    assert.strictEqual(p.data.selectedTrainingType, 'forehand')
    assert.strictEqual(p.data.recommendation.protocol.id, 'forehand.target.v1')
    assert.notStrictEqual(p._recommendationId, previous)
    calls.length = 0
    await p.startSession()
    assert.strictEqual(calls.find(c => c.data && c.data.action === 'start').data.recommendationId, p._recommendationId)
    assert.match(calls.find(c => c.navigateTo).navigateTo, /type=forehand/)
    const session = page('training-session'); session.onLoad({ type: 'forehand', name: p.data.trainingName })
    session.data.elapsed = 120; session.data.drillAttempts = '20'; session.data.drillSuccesses = '12'; session.addDrill()
    await session._saveAndNavigate()
    const saved = calls.find(c => c.data && c.data.action === 'saveTraining').data.session
    assert.strictEqual(saved.trainingType, 'forehand')
    assert.strictEqual(saved.recommendationId, p._recommendationId)
    assert.strictEqual(saved.drills[0].protocolId, 'forehand.target.v1')
  })
  await test('快速切换项目时，迟到的旧建议不会覆盖最后选择或重新启用旧计划', async () => {
    const p = page('training-prep'); p.onLoad({ type: 'serve' }); await new Promise(resolve => setImmediate(resolve))
    const waiting = []
    recommendationHook = (input, response) => new Promise(resolve => waiting.push({ resolve: () => resolve(response) }))
    const first = p.selectTrainingType({ currentTarget: { dataset: { type: 'forehand' } } })
    assert.strictEqual(p.data.recommendation, null)
    assert.strictEqual(app.globalData.currentTraining.plan, null)
    calls.length = 0; await p.startSession(); assert.ok(!calls.some(c => c.data && c.data.action === 'start'))
    const last = p.selectTrainingType({ currentTarget: { dataset: { type: 'backhand' } } })
    waiting[1].resolve(); await last
    const latest = p._recommendationId
    waiting[0].resolve(); await first
    assert.strictEqual(p.data.recommendation.type, 'backhand')
    assert.strictEqual(p._recommendationId, latest)
    assert.strictEqual(app.globalData.currentTraining.plan.protocol.id, 'backhand.target.v1')
    assert.strictEqual(p.data.recommendationLoading, false)
    recommendationHook = null
  })
  await test('切换项目失败后保留所选正手，重试不会退回发球推荐', async () => {
    const p = page('training-prep'); p.onLoad({ type: 'serve' }); await new Promise(resolve => setImmediate(resolve))
    serviceFailure = true
    await p.selectTrainingType({ currentTarget: { dataset: { type: 'forehand' } } })
    assert.strictEqual(p.data.selectedTrainingType, 'forehand')
    assert.strictEqual(p.data.recommendation, null)
    assert.strictEqual(app.globalData.currentTraining.recommendationId, '')
    serviceFailure = false; await p.loadRecommendation()
    assert.strictEqual(p.data.recommendation.type, 'forehand')
    assert.strictEqual(p.data.contextError, '')
  })
  await test('身体或场地限制仍生效，恢复条件后沿用用户选择的正手', async () => {
    const p = page('training-prep'); p.onLoad({ type: 'forehand' }); await new Promise(resolve => setImmediate(resolve))
    p.data.discomfort = true; await p.loadRecommendation()
    assert.strictEqual(p.data.recommendation.status, 'restricted')
    calls.length = 0; await p.startSession(); assert.ok(!calls.some(c => c.navigateTo))
    assert.strictEqual(p.data.selectedTrainingType, 'forehand')
    p.data.discomfort = false; p.data.hasCourt = false; await p.loadRecommendation()
    assert.strictEqual(p.data.recommendation.protocol, null)
    assert.strictEqual(p.data.selectedTrainingType, 'forehand')
    p.data.hasCourt = true; await p.loadRecommendation()
    assert.strictEqual(p.data.recommendation.protocol.id, 'forehand.target.v1')
    await p.selectTrainingType({ currentTarget: { dataset: { type: 'free' } } })
    assert.strictEqual(p.data.recommendation.type, 'serve')
  })
  await test('开始请求进行中不能更换已确认的训练项目', async () => {
    const p = page('training-prep'); p.onLoad({ type: 'serve' }); await new Promise(resolve => setImmediate(resolve))
    let finish
    startHook = response => new Promise(resolve => { finish = () => resolve(response) })
    const starting = p.startSession(); await new Promise(resolve => setImmediate(resolve))
    await p.selectTrainingType({ currentTarget: { dataset: { type: 'forehand' } } })
    assert.strictEqual(p.data.selectedTrainingType, 'serve')
    finish(); await starting; startHook = null
  })
  await test('首页移除维护入口后，进入与恢复联网会自动重试本人草稿并刷新档案', async () => {
    const template = fs.readFileSync(path.resolve(__dirname, '../pages/profile/profile.wxml'), 'utf8')
    assert.doesNotMatch(template, /刷新档案|同步本机未保存训练|syncPendingTraining/)
    storage.trainingPending_p1 = { 'automatic-sync': { sessionId: 'automatic-sync', trainingType: 'forehand', durationSec: 120, occurredAt: Date.now() } }
    storage.trainingPending_p2 = { 'another-owner': { sessionId: 'another-owner', trainingType: 'serve', durationSec: 120, occurredAt: Date.now() } }
    const home = page('profile'); home.loadActivity = () => calls.push({ refreshedActivity: true }); home.loadInvites = () => {}
    app.globalData.player = { nickname: 'tester', ntrpLevel: '3.0' }
    home.onLoad(); offline = true; home.onShow(); await home._profileRefresh
    assert.match(home.data.profileStatusText, /网络连接不稳定/)
    offline = false; calls.length = 0
    for (const callback of networkHandlers) callback({ isConnected: true })
    await home._profileRefresh
    assert.strictEqual(Object.keys(storage.trainingPending_p1).length, 0)
    assert.strictEqual(Object.keys(storage.trainingPending_p2).length, 1)
    assert.ok(calls.some(c => c.refreshedActivity))
    assert.ok(calls.findIndex(c => c.data && c.data.action === 'saveTraining') < calls.findLastIndex(c => c.data && c.data.action === 'recommend'))
    assert.strictEqual(home.data.pendingSyncText, '')
    assert.ok(!calls.some(c => c.toast))
    home.onHide(); const before = calls.length
    for (const callback of networkHandlers) callback({ isConnected: true })
    assert.strictEqual(calls.length, before)
    home.onUnload(); assert.strictEqual(networkHandlers.size, 0)
    delete app.globalData.player
  })
  await test('首页补齐实战比赛入口且清除旧弹窗、挥拍占位与审核风险文案', async () => {
    const homeWxml = fs.readFileSync(path.resolve(__dirname, '../pages/profile/profile.wxml'), 'utf8')
    // 实战比赛入口改由「开始打球」底部弹窗承载：立即比赛 / 开始训练 / 补录比分 三个子入口必须连通
    assert.match(homeWxml, /<play-action-sheet[\s\S]*bind:select="onPlaySheetSelect"/)
    assert.match(homeWxml, /bindtap="openPlaySheet"/)
    const routed = []
    const home = page('profile')
    home.goQuickMatch = () => routed.push('match')
    home.goEvidenceTraining = () => routed.push('train')
    home.openQuickRecord = () => routed.push('record')
    home.onPlaySheetSelect({ detail: { action: 'match' } })
    home.onPlaySheetSelect({ detail: { action: 'train' } })
    home.onPlaySheetSelect({ detail: { action: 'record' } })
    assert.deepStrictEqual(routed, ['match', 'train', 'record'])
    assert.strictEqual(home.data.playSheetOpen, false)
    assert.match(homeWxml, /bindtap="goMatches"/)
    assert.doesNotMatch(homeWxml, /AI 评分|growthEventPopup|noteSheetOpen|showDaySheet|上报手表挥拍数据/)
    const prepWxml = fs.readFileSync(path.resolve(__dirname, '../pages/training-prep/training-prep.wxml'), 'utf8')
    assert.doesNotMatch(prepWxml, /goMusic|mode-locked|智能计数模式|视频分析模式|语音指导模式/)
    const reportWxml = fs.readFileSync(path.resolve(__dirname, '../pages/game-report/game-report.wxml'), 'utf8')
    assert.doesNotMatch(reportWxml, /AI 教练|AI网球成长助手/)
  })
  await test('训练中快捷组间录入与撤销行为正确且不破坏校验', async () => {
    const s = page('training-session'); s.onLoad({ type: 'serve', name: '二发入区校准' })
    s.pickDrillAttempts({ currentTarget: { dataset: { val: '10' } } })
    assert.strictEqual(s.data.drillAttempts, '10')
    s.stepDrillSuccesses({ currentTarget: { dataset: { delta: '1' } } })
    assert.strictEqual(s.data.drillSuccesses, '1')
    s.addDrill()
    assert.strictEqual(s.data.drills.length, 1)
    assert.strictEqual(s.data.drills[0].attempts, 10)
    assert.strictEqual(s.data.drills[0].successes, 1)
    s.removeDrill({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(s.data.drills.length, 0)
  })
  await test('赛后补录比分构造合法完赛快照并通过服务端结果校验', async () => {
    const matchesMod = require('../cloudfunctions/updateLiveScore/matches')
    const homeWxml = fs.readFileSync(path.resolve(__dirname, '../pages/profile/profile.wxml'), 'utf8')
    // 补录比分入口位于「开始打球」弹窗（action=record → openQuickRecord）
    assert.match(homeWxml, /bind:select="onPlaySheetSelect"/)
    let capturedSync = null
    const origCall = global.wx.cloud.callFunction
    const origDb = global.wx.cloud.database
    global.wx.cloud.database = () => ({
      serverDate: () => Date.now(),
      collection: () => ({ add: async () => ({ _id: 'post-qr-1' }) })
    })
    global.wx.cloud.callFunction = async (input) => {
      if (input.name === 'getOpenId') return { result: { openid: 'p1' } }
      if (input.name === 'updateLiveScore') { capturedSync = input.data; return { result: { success: true } } }
      return origCall(input)
    }
    const home = page('profile')
    app.requireAuth = () => true
    app.globalData.player = { nickname: 'tester', level: 'intermediate' }
    home.openQuickRecord()
    assert.strictEqual(home.data.quickRecordOpen, true)
    home.stepQrScore({ currentTarget: { dataset: { side: 'B', delta: '1' } } })
    assert.strictEqual(home.data.qrScoreB, 5)
    home.loadDynamicProfile = async () => {}
    home.loadActivity = () => {}
    await home.submitQuickRecord()
    global.wx.cloud.callFunction = origCall
    global.wx.cloud.database = origDb
    assert.ok(capturedSync && capturedSync.finalize === true)
    assert.strictEqual(capturedSync.liveScore.pointCoverage, 'legacy')
    assert.strictEqual(capturedSync.liveScore.sets[0].gamesA, 6)
    assert.strictEqual(capturedSync.liveScore.sets[0].gamesB, 5)
    const row = matchesMod.resultFor(capturedSync.liveScore, { _id: 'post-qr-1', _openid: 'p1', joinerOpenids: ['p1'] }, 1, true)
    assert.strictEqual(row.status, 'completed')
    assert.deepStrictEqual(row.participantIds, ['p1'])
    delete app.globalData.player
  })
  await test('UI 规范 v1 与四批次交互优化：全站暗色收口、直达约球、快捷时长与计分模式切换', async () => {
    const appWxss = fs.readFileSync(path.resolve(__dirname, '../app.wxss'), 'utf8')
    assert.match(appWxss, /--bg-canvas:\s*#0B1510/)
    assert.match(appWxss, /--brand-lime:\s*#B2FF33/)
    assert.doesNotMatch(appWxss, /background:\s*#F7F8FA/)
    const postWxss = fs.readFileSync(path.resolve(__dirname, '../pages/post/post.wxss'), 'utf8')
    assert.match(postWxss, /background:\s*#0B1510/)
    const pubWxss = fs.readFileSync(path.resolve(__dirname, '../pages/pub-profile/pub-profile.wxss'), 'utf8')
    assert.match(pubWxss, /background:\s*#0B1510/)

    const homeWxml = fs.readFileSync(path.resolve(__dirname, '../pages/profile/profile.wxml'), 'utf8')
    assert.match(homeWxml, /bindtap="goCreateSession"/)
    assert.match(homeWxml, /activeSessions/)
    assert.match(homeWxml, /bindtap="openArchiveInfo"/)

    const reportWxml = fs.readFileSync(path.resolve(__dirname, '../pages/game-report/game-report.wxml'), 'utf8')
    assert.match(reportWxml, /class="page-nav/)
    assert.match(reportWxml, /open-type="share"/)

    const p = page('training-prep')
    p.onLoad({ type: 'serve' }); await new Promise(resolve => setImmediate(resolve))
    assert.strictEqual(p.data.conditionsExpanded, false)
    p.toggleConditions()
    assert.strictEqual(p.data.conditionsExpanded, true)
    await p.selectMinutes({ currentTarget: { dataset: { min: '30' } } })
    assert.strictEqual(p.data.availableMinutes, '30')
    assert.strictEqual(p.data.recommendation.status, 'ready')

    const tmWxml = fs.readFileSync(path.resolve(__dirname, '../pages/tennis-mode/tennis-mode.wxml'), 'utf8')
    assert.match(tmWxml, /tm-sync-pill/)
    assert.match(tmWxml, /bindtap="setScoringMode"/)
    assert.match(tmWxml, /tm-claim-bar/)
    assert.match(tmWxml, /bindtap="claimRosterSlot"/)
  })
  await test('训练总结内建同协议基线对比：首条点亮与复测变化均直接展示在小程序内', async () => {
    const summaryWxml = fs.readFileSync(path.resolve(__dirname, '../pages/training-summary/training-summary.wxml'), 'utf8')
    assert.match(summaryWxml, /专项观测进展/)
    // 首次建立基线
    app.globalData.currentTraining = {
      type: 'serve', name: '二发入区校准', ownerId: 'p1', recommendationId: '',
      plan: { protocol: { id: 'serve.in.v1', name: '二发入区校准', attempts: 20 } },
      previousMetric: null
    }
    const s1 = page('training-session'); s1.onLoad({ type: 'serve', name: '二发入区校准' })
    s1.data.elapsed = 180; s1.data.drillAttempts = '20'; s1.data.drillSuccesses = '12'; s1.addDrill()
    await s1._saveAndNavigate()
    const sum1 = page('training-summary'); sum1.onLoad()
    assert.strictEqual(sum1.data.protocolComparison.isFirst, true)
    assert.match(sum1.data.protocolComparison.badge, /首条基线/)
    // 再次同协议训练：对比历史基线提升 +10%
    app.globalData.currentTraining.previousMetric = { protocolId: 'serve.in.v1', numerator: 12, denominator: 20, sessions: 1 }
    const s2 = page('training-session'); s2.onLoad({ type: 'serve', name: '二发入区校准' })
    s2.data.elapsed = 180; s2.data.drillAttempts = '20'; s2.data.drillSuccesses = '14'; s2.addDrill()
    await s2._saveAndNavigate()
    const sum2 = page('training-summary'); sum2.onLoad()
    assert.strictEqual(sum2.data.protocolComparison.isFirst, false)
    assert.strictEqual(sum2.data.protocolComparison.badge, '本次更高 +10%')
  })
  console.log('training-pages: ' + pass + ' passed')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
