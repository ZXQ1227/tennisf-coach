'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')

const evidenceMod = require('../cloudfunctions/getPublicProfile/evidence')
const matchContract = require('../utils/match-contract')
const gearHealth = require('../utils/gear-health')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log('ok ' + name)
}

const NOW = Date.UTC(2026, 11, 10, 4, 0, 0) // 2026-12-10 12:00 CST
const DAY = 86400000

// ── P0-1: 证据型球友名片 ──

test('P0-1: 无动态档案时不伪造实绩分，保留自评 NTRP 标识', () => {
  const res = evidenceMod.formatPublicEvidence(null, null, { ntrpLevel: '3.0' }, NOW)
  assert.strictEqual(res.ready, false)
  assert.strictEqual(res.hasEvidence, false)
  assert.strictEqual(res.selfReportedNtrp, '3.0')
  assert.deepStrictEqual(res.capabilities, [])
  assert.strictEqual(res.competition.serveWinRatePct, null)
})

test('P0-1: 动态档案仅透出已观测协议与完整发球样本，不填充未知项', () => {
  const profile = {
    ruleVersion: 'evidence-v1',
    selfReportedNtrp: '3.5',
    appliedChangeSeq: 5,
    validUntil: NOW + DAY,
    computedAt: NOW - 1000,
    activity: {
      trainingSessions28d: 4,
      trainingMinutes28d: 180,
      singles28d: 2,
      doubles28d: 3,
      activeDays28d: 6
    },
    capabilities: {
      serve: {
        state: 'observed',
        metrics: [{ protocolId: 'serve.in.v1', numerator: 31, denominator: 40, sessions: 2, freshness: 'fresh', trendEligible: false, latestAt: NOW - DAY }]
      },
      forehand: { state: 'unknown', metrics: [] },
      backhand: {
        state: 'observed',
        metrics: [{ protocolId: 'backhand.target.v1', numerator: 12, denominator: 20, sessions: 1, freshness: 'stale', trendEligible: false, latestAt: NOW - 16 * DAY }]
      }
    },
    competition: {
      matches: 5,
      servePoints: 50,
      serveWon: 34,
      serveWinRate: 34 / 50,
      doubleFaults: 3,
      doubleFaultRate: 3 / 50,
      reasonCoverageComplete: true
    }
  }
  const res = evidenceMod.formatPublicEvidence(profile, { changeSeq: 5 }, {}, NOW)
  assert.strictEqual(res.ready, true)
  assert.strictEqual(res.fresh, true)
  assert.strictEqual(res.hasEvidence, true)
  assert.strictEqual(res.activity28d.completedMatches, 5)
  assert.strictEqual(res.capabilities.length, 2)
  assert.strictEqual(res.capabilities[0].protocolId, 'serve.in.v1')
  assert.strictEqual(res.capabilities[0].pct, 78)
  assert.strictEqual(res.capabilities[1].freshness, 'stale')
  assert.strictEqual(res.competition.serveWinRatePct, 68)
  assert.strictEqual(res.competition.doubleFaultRatePct, 6)
})

test('P0-1: 发球成因未完整标注时隐藏双误率，保留发球分胜率', () => {
  const profile = {
    ruleVersion: 'evidence-v1',
    appliedChangeSeq: 1,
    validUntil: NOW + DAY,
    activity: { singles28d: 1, doubles28d: 0 },
    capabilities: {},
    competition: {
      matches: 1,
      servePoints: 20,
      serveWon: 12,
      serveWinRate: 0.6,
      doubleFaults: 2,
      doubleFaultRate: null,
      reasonCoverageComplete: false
    }
  }
  const res = evidenceMod.formatPublicEvidence(profile, { changeSeq: 1 }, {}, NOW)
  assert.strictEqual(res.competition.serveWinRatePct, 60)
  assert.strictEqual(res.competition.doubleFaultRatePct, null)
})

// ── P0-2: 守约信用分 + 临阵退坑判定 + AA 账单 ──

test('P0-2: 近90天守约率正确扣除临阵退坑，并免除天气取消与超窗记录', () => {
  const posts = [
    { _id: 'p1', cancelled: false, manuallyEnded: true, endedAt: NOW - 5 * DAY, gameTimestamp: NOW - 5 * DAY },
    { _id: 'p2', cancelled: false, gameTimestamp: NOW - 10 * DAY },
    { _id: 'p3', cancelled: false, gameTimestamp: NOW - 20 * DAY },
    { _id: 'p4', cancelled: true, gameTimestamp: NOW - 2 * DAY }, // 已取消不计入履约
    { _id: 'p5', cancelled: false, gameTimestamp: NOW + 2 * DAY } // 未来球局尚未履约
  ]
  const cancelHistory = [
    { postId: 'late-1', cancelledAt: NOW - 3 * DAY, isLate: true, weatherExempt: false },
    { postId: 'late-1', cancelledAt: NOW - 3 * DAY, isLate: true, weatherExempt: false }, // 同球局去重
    { postId: 'weather-1', cancelledAt: NOW - 4 * DAY, isLate: true, weatherExempt: true }, // 天气免责
    { postId: 'old-late', cancelledAt: NOW - 100 * DAY, isLate: true, weatherExempt: false }, // 超90天滑窗
    { postId: 'free-1', cancelledAt: NOW - 1 * DAY, isLate: false, weatherExempt: false } // 免费退坑期内
  ]
  const rel = evidenceMod.computeReliability(posts, cancelHistory, NOW)
  assert.strictEqual(rel.attendedCount, 3)
  assert.strictEqual(rel.lateCancelCount, 1)
  assert.strictEqual(rel.totalCommitted, 4)
  assert.strictEqual(rel.ratePct, 75)
  assert.strictEqual(rel.level, 'low')
  assert.strictEqual(rel.shortBadge, '守约 75%')
})

test('P0-2: cancelJoin 退坑时间窗口判定准确且天气取消免责', () => {
  // 直接通过 vm 读取 evaluateCancellation，避免加载 wx-server-sdk 依赖
  const src = read('cloudfunctions/cancelJoin/index.js')
  const mod = { exports: {} }
  const ctx = {
    module: mod,
    exports: mod.exports,
    require: (name) => name === 'wx-server-sdk' ? { init() {} } : require(name),
    Number, Boolean, Math, Date, Array
  }
  vm.createContext(ctx)
  vm.runInContext(src, ctx)
  const evalFn = mod.exports.evaluateCancellation

  const freeCancel = evalFn({ gameTimestamp: NOW + 8 * 3600000, freeCancelHours: 6 }, NOW, false)
  assert.strictEqual(freeCancel.isLate, false)

  const lateCancel = evalFn({ gameTimestamp: NOW + 2 * 3600000, freeCancelHours: 6 }, NOW, false)
  assert.strictEqual(lateCancel.isLate, true)

  const weatherCancel = evalFn({ gameTimestamp: NOW + 1 * 3600000, freeCancelHours: 6, weatherCancelled: true }, NOW, false)
  assert.strictEqual(weatherCancel.isLate, false)
  assert.strictEqual(weatherCancel.weatherExempt, true)

  const staleCancel = evalFn({ gameTimestamp: NOW - 10 * 3600000, freeCancelHours: 6 }, NOW, false)
  assert.strictEqual(staleCancel.isLate, false)
})

test('P0-2: 退坑日志使用原子追加并截断保留最近 30 条，不再整段覆盖', () => {
  const src = read('cloudfunctions/cancelJoin/index.js')
  assert.match(src, /cancelLogs:\s*_\.push\(\{\s*\$each:\s*\[cancelLog\],\s*\$slice:\s*-MAX_HISTORY_ITEMS\s*\}\)/)
  assert.match(src, /cancelHistory:\s*_\.push\(\{[\s\S]*?\$slice:\s*-MAX_HISTORY_ITEMS/)
  assert.doesNotMatch(src, /cancelLogs:\s*(existingLogs|prev)/)
  assert.doesNotMatch(src, /cancelHistory:\s*prev/)
})

test('P0-2: AA 账单计算人均精确并生成微信群可复制文案', () => {
  const bill = matchContract.buildAaBill({
    venue: '奥森网球中心',
    date: '2026-12-10',
    courtFee: '240',
    ballFee: '30',
    headcount: 4,
    players: ['阿星', '小王', '阿杰', '小美']
  })
  assert.strictEqual(bill.totalFee, 270)
  assert.strictEqual(bill.perPerson, 67.5)
  assert.match(bill.copyText, /奥森网球中心/)
  assert.match(bill.copyText, /场地 ¥240 \+ 用球 ¥30 = 合计 ¥270/)
  assert.match(bill.copyText, /4 人，人均 ¥67\.5/)
  assert.match(bill.copyText, /阿星 \/ 小王 \/ 阿杰 \/ 小美/)
})

test('P0-2: 组局页切换人数与输入费用实时联动 AA 预览', () => {
  let pageCfg
  const filename = path.join(root, 'pages/post/post.js')
  const ctx = {
    require: createRequire(filename),
    wx: { cloud: { database: () => ({}) }, getStorageSync: () => '' },
    getApp: () => ({ globalData: {} }),
    Page: (c) => { pageCfg = c },
    Date, Number, Math, String, Object, Array, parseFloat, console
  }
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(filename, 'utf8'), ctx)
  pageCfg.data = JSON.parse(JSON.stringify(pageCfg.data))
  pageCfg.setData = function(v) { Object.assign(this.data, v) }
  pageCfg.onCourtFeeInput({ detail: { value: '200' } })
  assert.match(pageCfg.data.aaPreviewText, /按 4 人 AA 约 ¥50\/人/)
  pageCfg.onSelectNeed({ currentTarget: { dataset: { val: '2' } } })
  assert.strictEqual(pageCfg.data.matchType, 'singles')
  assert.strictEqual(pageCfg.data.slots.length, 2)
  assert.match(pageCfg.data.aaPreviewText, /按 2 人 AA 约 ¥100\/人/)
})

// ── P0-3: 穿线/球鞋寿命账本 + 网球肘复合预警 ──

test('P0-3: 主力聚酯硬线按打球时长触发掉磅预警，非主力拍不重复累加时长', () => {
  const strungDate = gearHealth.formatDateYmd(NOW - 10 * DAY)
  const playLogs = [
    { occurredAt: NOW - 8 * DAY, durationSec: 6 * 3600 },
    { occurredAt: NOW - 3 * DAY, durationSec: 10 * 3600 }, // 合计 16h >= 15h
    { occurredAt: NOW - 20 * DAY, durationSec: 5 * 3600 } // 穿线前不计入
  ]
  const primary = gearHealth.computeRacketHealth({
    brand: 'Wilson', model: 'Blade 98', tension: '52磅', stringType: 'poly', strungAt: strungDate, isPrimary: true
  }, playLogs, NOW)
  assert.strictEqual(primary.usedHours, 16)
  assert.strictEqual(primary.status, 'overdue')
  assert.strictEqual(primary.wearPct, 100)

  const backup = gearHealth.computeRacketHealth({
    brand: 'Babolat', model: 'Pure Aero', tension: '50磅', stringType: 'poly', strungAt: strungDate, isPrimary: false
  }, playLogs, NOW)
  assert.strictEqual(backup.usedHours, 0)
  assert.strictEqual(backup.status, 'ok')
})

test('P0-3: 主力球鞋累计 55h 触发缓震衰减提醒、72h 触发更换检查', () => {
  const start = gearHealth.formatDateYmd(NOW - 30 * DAY)
  const warnShoe = gearHealth.computeShoeHealth(
    { brand: 'Asics', model: 'GR9', startedAt: start, isPrimary: true },
    [{ occurredAt: NOW - 5 * DAY, durationSec: 55 * 3600 }],
    NOW
  )
  assert.strictEqual(warnShoe.status, 'warn')
  const overdueShoe = gearHealth.computeShoeHealth(
    { brand: 'Asics', model: 'GR9', startedAt: start, isPrimary: true },
    [{ occurredAt: NOW - 5 * DAY, durationSec: 72 * 3600 }],
    NOW
  )
  assert.strictEqual(overdueShoe.status, 'overdue')
})

test('P0-3: 近期手肘不适叠加高磅聚酯硬线触发网球肘高风险复合预警', () => {
  const report = gearHealth.computeGearHealthReport(
    {
      rackets: [{ id: 'r1', brand: 'Wilson', model: 'Pro Staff', tension: '56磅', stringType: 'poly', strungAt: gearHealth.formatDateYmd(NOW - 5 * DAY), isPrimary: true }],
      shoes: []
    },
    [{ occurredAt: NOW - 2 * DAY, durationSec: 2 * 3600 }],
    [{ tag: 'elbow', label: '手肘微酸', recordedAt: NOW - DAY }],
    NOW
  )
  assert.ok(report.injuryAlert)
  assert.strictEqual(report.injuryAlert.level, 'high')
  assert.match(report.injuryAlert.detail, /聚酯硬线/)
  assert.match(report.injuryAlert.detail, /≥55磅高磅/)

  // 超过 14 天的旧不适或状态良好不误报
  const cleanReport = gearHealth.computeGearHealthReport(
    { rackets: [{ id: 'r1', brand: 'Wilson', model: 'Pro Staff', tension: '56磅', stringType: 'poly', strungAt: gearHealth.formatDateYmd(NOW - 5 * DAY), isPrimary: true }], shoes: [] },
    [],
    [
      { tag: 'elbow', recordedAt: NOW - 20 * DAY },
      { tag: 'good', recordedAt: NOW - DAY }
    ],
    NOW
  )
  assert.strictEqual(cleanReport.injuryAlert, null)
})

test('P0 合规与隐私边界：公开主页不泄漏退坑明细与身体打卡，H5 教练仅在系统提示读取装备与打卡', () => {
  const pubFn = read('cloudfunctions/getPublicProfile/index.js')
  assert.match(pubFn, /delete player\.cancelHistory/)
  assert.doesNotMatch(pubFn, /bodyCheckins\s*:\s*true/)
  assert.doesNotMatch(pubFn, /injuries\s*:\s*true/)

  const h5Fn = read('cloudfunctions/h5AskCoach/index.js')
  assert.match(h5Fn, /gear:\s*true/)
  assert.match(h5Fn, /bodyCheckins:\s*true/)
  assert.match(h5Fn, /summarizeGearAndBody/)

  for (const wxml of [
    'pages/pub-profile/pub-profile.wxml',
    'pages/post/post.wxml',
    'pages/gear/gear.wxml',
    'pages/game-report/game-report.wxml',
    'pages/training-summary/training-summary.wxml'
  ]) {
    assert.doesNotMatch(read(wxml), /AI\s*教练|AI\s*分析|人工智能/, wxml + ' 不应出现小程序审核敏感文案')
  }
})

console.log('p0-features: ' + passed + ' passed')
