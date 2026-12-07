'use strict'
const assert = require('assert')
const C = require('../cloudfunctions/playerData/core')
const S = require('../utils/scoring')
const M = require('../cloudfunctions/updateLiveScore/matches')
const now = Date.UTC(2026, 10, 3, 3)
let passed = 0
function test(name, fn) { fn(); passed++; console.log('ok ' + name) }
const player = { playerId: 'p1', ntrpLevel: '3.0', goals: ['提升发球威胁'] }
const session = (key, attempts, successes) => ({ sessionId: key, trainingType: 'serve', durationSec: 600, swingCount: null, occurredAt: now - 1000, status: 'completed', drills: attempts == null ? [] : [{ protocolId: 'serve.in.v1', attempts, successes }] })
const build = (sessions, matches = [], workouts = []) => C.buildProfile(player, sessions, matches, workouts, now)

test('纯时长训练可以保存，缺失击球数保持null', () => {
  const value = C.validateTraining({ sessionId: 'session1', trainingType: 'free', durationSec: 600, occurredAt: now, swingCount: null }, now)
  assert.strictEqual(value.swingCount, null)
})
test('非法成功数、协议错配、未来时间不能进入档案', () => {
  for (const patch of [{ drills: [{ protocolId: 'serve.in.v1', attempts: 20, successes: 21 }] }, { trainingType: 'backhand', drills: [{ protocolId: 'serve.in.v1', attempts: 20, successes: 10 }] }, { occurredAt: now + 600000 }]) {
    assert.throws(() => C.validateTraining(Object.assign({ sessionId: 'session1', trainingType: 'serve', durationSec: 600, occurredAt: now }, patch), now))
  }
})
test('累计时长和点击量不会生成技术能力', () => {
  const p = build([session('a'), session('b')])
  assert.strictEqual(p.activity.trainingMinutes28d, 20)
  assert.strictEqual(p.capabilities.serve.state, 'unknown')
  assert.strictEqual(p.selfReportedNtrp, '3.0')
})
test('成功率按总尝试加权，不平均各组百分比', () => {
  const p = build([session('a', 20, 14), session('b', 10, 10)])
  assert.strictEqual(p.capabilities.serve.metrics[0].value, 24 / 30)
  assert.strictEqual(p.capabilities.serve.metrics[0].trendEligible, false)
})
test('3次60个样本仅开放趋势候选，不自动升NTRP', () => {
  const p = build([session('a', 20, 14), session('b', 20, 13), session('c', 20, 15)])
  assert.strictEqual(p.capabilities.serve.metrics[0].value, .7)
  assert.strictEqual(p.capabilities.serve.metrics[0].trendEligible, true)
  assert.strictEqual(p.selfReportedNtrp, '3.0')
})
test('旧观测标记过时，下一次优先校准', () => {
  const s = session('a', 20, 14); s.occurredAt = now - C.DAY_MS * 15
  const p = build([s]); assert.strictEqual(C.recommend(p, player, {}).mode, 'calibration')
})
test('作废与未来记录不计入统计，关联设备不会重复计次', () => {
  const a = session('a'); const b = session('b'); b.status = 'void'
  const c = session('c'); c.occurredAt = now + C.DAY_MS
  const p = build([a,b,c], [], [{ sessionId: 'a', endedAt: now }, { sessionId: '', endedAt: now }])
  assert.strictEqual(p.activity.trainingSessions28d, 1)
  assert.strictEqual(p.activity.unlinkedWorkouts28d, 1)
})
const match = { matchId: 'm', participantIds: ['p1', 'p2'], format: 'singles', status: 'completed', occurredAt: now, pointCoverage: 'complete', points: [
  { serverOpenid: 'p1', serverTeam: 'A', winnerTeam: 'B', reasonType: 'doubleFault' },
  { serverOpenid: 'p1', serverTeam: 'A', winnerTeam: 'A', reasonType: 'ace' },
  { serverOpenid: 'p2', serverTeam: 'B', winnerTeam: 'A', reasonType: 'returnError' }
] }
test('发球分分母包含发球失分，不按成因当事人筛选', () => {
  const p = build([], [match]); assert.strictEqual(p.competition.servePoints, 2)
  assert.strictEqual(p.competition.serveWinRate, .5); assert.strictEqual(p.competition.doubleFaultRate, .5)
})
test('成因未完整标注时不报告全场双误率，基础比分仍可计算发球胜率', () => {
  const m = JSON.parse(JSON.stringify(match)); m.points[1].reasonType = null
  const p = build([], [m]); assert.strictEqual(p.competition.doubleFaultRate, null); assert.strictEqual(p.competition.serveWinRate, .5)
})
test('旧格式或被取消比赛不会提供虚假的完整技术分母', () => {
  const old = Object.assign({}, match, { pointCoverage: 'legacy' })
  assert.strictEqual(build([], [old]).competition.serveWinRate, null)
  assert.strictEqual(build([], [Object.assign({}, match, { status: 'void' })]).competition.matches, 0)
})
test('不完整身份不能给组织者或旁观者增加个人比赛', () => {
  const post = { _id: 'post', _openid: 'organizer', joinerOpenids: ['p1'] }
  const row = M.resultFor({ teamA: ['one'], teamB: ['two'], roster: [{ openid: 'p1' }, { openid: 'unknown', accepted: true }], winner: 'A', points: [], endedAt: now }, post, 1)
  assert.deepStrictEqual(row.participantIds, ['p1'])
  assert.strictEqual(row.pointCoverage, 'legacy')
})
test('双误原因与得分队伍矛盾会被拒绝', () => {
  assert.throws(() => M.resultFor({ teamA: ['one'], teamB: ['two'], roster: [{ openid: 'p1' }, { openid: 'p2' }], points: [{ serverTeam: 'A', winnerTeam: 'A', reasonType: 'doubleFault', serverOpenid: 'p1', actorOpenid: 'p1' }] }, { _id: 'p', _openid: 'p1' }, 1))
})
test('新计分即使不标技术成因，也会产生基础分事件', () => {
  let score = S.initLiveScore({ teamA: ['one'], teamB: ['two'], roster: [{ openid: 'p1' }, { openid: 'p2' }] })
  score = S.addPoint(score, 'B')
  assert.strictEqual(score.points.length, 1); assert.strictEqual(score.perfRecords.length, 0)
  assert.strictEqual(score.points[0].serverOpenid, 'p1')
  const previous = S.undoPoint(score); assert.strictEqual(previous.points.length, 0)
  assert.strictEqual(previous.pointCoverage, 'complete')
})
test('零质量数据推荐校准，真实观测会进入推荐理由', () => {
  assert.strictEqual(C.recommend(build([]), player, {}).mode, 'calibration')
  const r = C.recommend(build([session('a', 20, 14)]), player, {})
  assert.match(r.reason, /14\/20/); assert.deepStrictEqual(r.evidenceRefs, ['a'])
})
test('身体限制优先于专项推荐，无喂球条件不输出喂球测试', () => {
  assert.strictEqual(C.recommend(build([]), Object.assign({}, player, { injuries: ['肩'] }), {}).status, 'restricted')
  assert.strictEqual(C.recommend(build([]), player, { trainingType: 'forehand', hasPartner: false }).protocol, null)
  assert.strictEqual(C.recommend(build([]), player, { hasCourt: false }).protocol, null)
})
test('业务日按照Asia/Shanghai处理跨日', () => { assert.strictEqual(C.dayKey(Date.UTC(2026, 10, 2, 16, 1)), '2026-11-03') })
test('撤销栈不复制已归档场次，撤销后历史场次不丢失', () => {
  let score = S.initLiveScore({ teamA: ['one'], teamB: ['two'], roster: [{ openid: 'p1' }, { openid: 'p2' }] })
  score.matches = [{ no: 1, points: Array(80).fill({ serverOpenid: 'p1', winnerTeam: 'A' }) }]
  score = S.addPoint(score, 'A')
  assert.strictEqual(score.history[0].matches, undefined)
  assert.strictEqual(S.undoPoint(score).matches[0].points.length, 80)
})
test('同一稳定身份不能被填入两个对阵位置', () => {
  assert.throws(() => M.resultFor({ roster: [{ openid: 'p1' }, { openid: 'p1' }], points: [] }, { _id: 'x', _openid: 'p1' }, 1, true), /多个/)
})
test('新增接发与截击质量协议可推荐、校验并生成独立能力观测', () => {
  const recReturn = C.recommend(build([]), { goals: ['提升接发'], injuries: [] }, { trainingType: 'return', hasPartner: true, hasCourt: true })
  assert.strictEqual(recReturn.protocol.id, 'return.in.v1')
  const recVolley = C.recommend(build([]), { goals: ['网前截击'], injuries: [] }, { trainingType: 'volley', hasPartner: true, hasCourt: true })
  assert.strictEqual(recVolley.protocol.id, 'volley.target.v1')
  const s1 = C.validateTraining({ sessionId: 'ret-001', trainingType: 'return', durationSec: 600, occurredAt: now - 1000, drills: [{ protocolId: 'return.in.v1', attempts: 20, successes: 14 }] }, now)
  const s2 = C.validateTraining({ sessionId: 'vol-001', trainingType: 'volley', durationSec: 600, occurredAt: now - 1000, drills: [{ protocolId: 'volley.target.v1', attempts: 15, successes: 11 }] }, now)
  const prof = build([s1, s2])
  assert.strictEqual(prof.capabilities.return.state, 'observed')
  assert.strictEqual(prof.capabilities.return.metrics[0].numerator, 14)
  assert.strictEqual(prof.capabilities.volley.state, 'observed')
  assert.strictEqual(prof.capabilities.volley.metrics[0].numerator, 11)
})
console.log('profile-core: ' + passed + ' passed')
