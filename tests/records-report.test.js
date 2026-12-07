'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')
const date = '2026-11-03'
const now = Date.UTC(2026, 10, 3, 3)
let results = { created: [], joined: [] }
const app = { globalData: { player: { nickname: 'one' } } }
const wx = {
  cloud: { database: () => ({}), async callFunction({ name, data }) {
    if (name === 'getMyActivity') return { result: results }
    if (name === 'getPlayer') return { result: { player: { scoreSnapshots: [{ sessionId: 'old-void', date, sessionData: { trainingName: 'old' } }] } } }
    if (name === 'getWorkoutHistory') return { result: { workouts: [] } }
    if (name === 'playerData' && data.action === 'matches') return { result: { success: true, matches: [] } }
    if (name === 'playerData') return { result: { success: true, sessions: [{ sessionId: 'new-session', revision: 1, occurredAt: now, trainingName: '二发', durationSec: 600, swingCount: null }], voidedSessionIds: ['old-void'] } }
    throw new Error(name)
  } },
  getStorageSync: key => key === 'myOpenId' ? 'p1' : '', showLoading() {}, hideLoading() {}, showToast() {}
}
global.wx = wx
global.getApp = () => app
function load(name) {
  let page
  const filename = path.resolve(__dirname, '../pages/' + name + '/' + name + '.js')
  const context = { require: createRequire(filename), getApp: () => app, wx, Page: value => { page = value }, Date, console }
  vm.createContext(context); vm.runInContext(fs.readFileSync(filename, 'utf8'), context)
  page.data = JSON.parse(JSON.stringify(page.data)); page.setData = function(value) { Object.assign(this.data, value) }
  return { page, context }
}
let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }
async function run() {
  await test('稳定身份优先于相同昵称，旁观者不会被算成A队', () => {
    const { context } = load('game-report')
    const row = context._entryFrom(1, ['one'], ['two'], [{ gamesA: 4, gamesB: 0 }], false, 'A', { _id: 'm' }, 'one', [{ openid: 'other', accepted: true }, { openid: 'p2', accepted: true }])
    assert.strictEqual(row.myTeam, null); assert.strictEqual(row.isWin, null)
  })
  await test('旧格式比赛没有身份上下文时不虚构个人胜负', () => {
    const { context } = load('game-report')
    const rows = context._parseTodayMatches({ result: { created: [{ _id: 'old', date, manuallyEnded: true, finalScore: { a: 4, b: 0 } }], joined: [] } }, date, 'one')
    assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].isWin, null)
  })
  await test('提前结束与取消的比赛不会变成正式个人胜利', () => {
    for (const name of ['game-report', 'training-records']) {
      const { context } = load(name)
      const parse = context._parseTodayMatches || context._parseDayMatches
      const post = { _id: 'p', date, manuallyEnded: true, liveScore: { gameA: '0', status: 'interrupted', teamA: ['one'], teamB: ['two'], roster: [{ openid: 'p1', accepted: true }, { openid: 'p2', accepted: true }], sets: [{ gamesA: 1, gamesB: 0 }], winner: 'A' } }
      assert.strictEqual(parse({ result: { created: [post], joined: [] } }, date, 'one')[0].isWin, null)
      post.cancelled = true
      assert.strictEqual(parse({ result: { created: [post], joined: [] } }, date, 'one').length, 0)
    }
  })
  await test('新训练在日历详情中实际可见，作废旧会话不会从快照重新出现', async () => {
    results = { created: [], joined: [] }
    const { page } = load('training-records'); page._year = 2026; page._month = 10
    await page._fetchAndBuild()
    assert.strictEqual(page._dayMap[date].length, 1)
    assert.strictEqual(page._dayMap[date][0].sessionId, 'new-session')
    const idx = page.data.calCells.findIndex(c => c.date === date)
    await page.selectDay({ currentTarget: { dataset: { idx } } })
    assert.strictEqual(page.data.dayReport.trainings.length, 1)
    assert.strictEqual(page.data.dayReport.trainings[0].trainingName, '二发')
    assert.strictEqual(page.data.dayReport.trainings[0].swingCount, '--')
  })
  await test('比赛摘要不从时长或胜率推断体能和关键分能力', () => {
    const { context } = load('game-report')
    const insight = context._aiInsight([{ isWin: true, totalGames: 20 }], { winRate: 100 }, 180)
    assert.ok(!JSON.stringify(insight).includes('体能充沛'))
    assert.ok(!JSON.stringify(insight).includes('关键分把握'))
  })
  console.log('records-report: ' + pass + ' passed')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
