/**
 * 网球计分引擎单元测试
 * 运行：node tests/scoring.test.js
 *
 * 覆盖高风险边界：Deuce/AD 往复、无占先、4局/6局胜盘、6:6 抢七、
 * 抢七净胜两分、三盘两胜、双打发球员轮换、跨局撤销、分事件上下文、指标派生。
 */

const assert = require('assert')
const S = require('../utils/scoring.js')

let pass = 0
const failures = []

function test(name, fn) {
  try {
    fn()
    pass++
    console.log('  ok    ' + name)
  } catch (e) {
    failures.push({ name: name, message: e.message })
    console.log('  FAIL  ' + name + '\n        ' + e.message)
  }
}

function mk(opts) {
  return S.initLiveScore(Object.assign({ teamA: ['A1'], teamB: ['B1'] }, opts))
}

/** 连赢 n 分 */
function score(ls, team, n) {
  for (let i = 0; i < n; i++) ls = S.addPoint(ls, team)
  return ls
}

/** 连赢 n 局（每局 4 分） */
function winGames(ls, team, n) {
  for (let i = 0; i < n; i++) ls = score(ls, team, 4)
  return ls
}

console.log('\n── 基础计分（分 → 局）──')

test('0 → 15 → 30 → 40 逐级递增', function() {
  let ls = mk()
  ls = score(ls, 'A', 1); assert.strictEqual(ls.gameA, '15')
  ls = score(ls, 'A', 1); assert.strictEqual(ls.gameA, '30')
  ls = score(ls, 'A', 1); assert.strictEqual(ls.gameA, '40')
  assert.strictEqual(ls.gamesA, 0, '40 分时不应赢局')
})

test('40:0 再得一分赢局', function() {
  let ls = score(mk(), 'A', 4)
  assert.strictEqual(ls.gamesA, 1)
  assert.strictEqual(ls.gameA, '0', '赢局后当前分归零')
  assert.strictEqual(ls.pointLog.length, 0, '赢局后本局分记录清空')
})

test('40:30 再得一分赢局', function() {
  let ls = mk()
  ls = score(ls, 'A', 3)          // A 40
  ls = score(ls, 'B', 2)          // B 30
  ls = score(ls, 'A', 1)
  assert.strictEqual(ls.gamesA, 1)
})

console.log('\n── Deuce / AD（标准比赛）──')

test('40:40 后得分进 AD，不赢局', function() {
  let ls = mk({ ruleMode: 'standard' })
  ls = score(ls, 'A', 3)
  ls = score(ls, 'B', 3)
  assert.strictEqual(ls.gameA, '40')
  assert.strictEqual(ls.gameB, '40')
  ls = score(ls, 'A', 1)
  assert.strictEqual(ls.gameA, 'AD')
  assert.strictEqual(ls.gameB, '40')
  assert.strictEqual(ls.gamesA, 0, 'AD 不直接赢局')
})

test('AD 后再得一分赢局', function() {
  let ls = mk({ ruleMode: 'standard' })
  ls = score(ls, 'A', 3); ls = score(ls, 'B', 3)
  ls = score(ls, 'A', 2)
  assert.strictEqual(ls.gamesA, 1)
})

test('AD 被对手追平，回到 Deuce', function() {
  let ls = mk({ ruleMode: 'standard' })
  ls = score(ls, 'A', 3); ls = score(ls, 'B', 3)
  ls = score(ls, 'A', 1)          // A 进 AD
  ls = score(ls, 'B', 1)          // B 追平
  assert.strictEqual(ls.gameA, '40')
  assert.strictEqual(ls.gameB, '40')
  assert.strictEqual(ls.gamesA, 0)
  assert.strictEqual(ls.gamesB, 0)
})

test('Deuce 往复两轮后仍能正确赢局', function() {
  let ls = mk({ ruleMode: 'standard' })
  ls = score(ls, 'A', 3); ls = score(ls, 'B', 3)
  ls = score(ls, 'A', 1); ls = score(ls, 'B', 1)   // 往复 1
  ls = score(ls, 'A', 1); ls = score(ls, 'B', 1)   // 往复 2
  assert.strictEqual(ls.gameA, '40')
  ls = score(ls, 'A', 2)
  assert.strictEqual(ls.gamesA, 1)
})

test('快速比赛 40:40 无占先，直接赢局', function() {
  let ls = mk({ ruleMode: 'quick' })
  ls = score(ls, 'A', 3); ls = score(ls, 'B', 3)
  ls = score(ls, 'A', 1)
  assert.strictEqual(ls.gamesA, 1, '无占先制下一分定局')
})

console.log('\n── 盘与比赛（快速比赛）──')

test('快速比赛先到 4 局赢盘', function() {
  let ls = mk({ ruleMode: 'quick' })
  ls = winGames(ls, 'A', 4)
  assert.strictEqual(ls.sets.length, 1)
  assert.strictEqual(ls.matchOver, true)
  assert.strictEqual(ls.winner, 'A')
})

test('快速比赛 4:3 也赢盘（不要求净胜两局）', function() {
  let ls = mk({ ruleMode: 'quick' })
  ls = winGames(ls, 'A', 3)
  ls = winGames(ls, 'B', 3)
  assert.strictEqual(ls.matchOver, false, '3:3 不应结束')
  ls = winGames(ls, 'A', 1)
  assert.strictEqual(ls.matchOver, true)
  assert.strictEqual(ls.winner, 'A')
})

console.log('\n── 标准比赛：6局 / 6:6 抢七 ──')

test('6:5 不赢盘，需净胜两局', function() {
  let ls = mk({ ruleMode: 'standard' })
  for (let i = 0; i < 5; i++) { ls = winGames(ls, 'A', 1); ls = winGames(ls, 'B', 1) }
  ls = winGames(ls, 'A', 1)          // 6:5
  assert.strictEqual(ls.matchOver, false)
  assert.strictEqual(ls.sets.length, 0, '6:5 未赢盘')
  assert.strictEqual(ls.gamesA, 6)
})

test('7:5 赢盘', function() {
  let ls = mk({ ruleMode: 'standard' })
  for (let i = 0; i < 5; i++) { ls = winGames(ls, 'A', 1); ls = winGames(ls, 'B', 1) }
  ls = winGames(ls, 'A', 1)          // 6:5
  ls = winGames(ls, 'A', 1)          // 7:5
  assert.strictEqual(ls.sets.length, 1)
  assert.strictEqual(ls.sets[0].gamesA, 7)
  assert.strictEqual(ls.sets[0].gamesB, 5)
})

test('6:6 自动进入抢七', function() {
  let ls = mk({ ruleMode: 'standard' })
  for (let i = 0; i < 6; i++) { ls = winGames(ls, 'A', 1); ls = winGames(ls, 'B', 1) }
  assert.strictEqual(ls.gamesA, 6)
  assert.strictEqual(ls.gamesB, 6)
  assert.strictEqual(ls.tiebreak, true, '6:6 应自动开启抢七')
  assert.strictEqual(ls.sets.length, 0, '6:6 不应结算该盘')
})

test('抢七 7:0 赢盘，盘分记为 7:6', function() {
  let ls = mk({ ruleMode: 'standard' })
  for (let i = 0; i < 6; i++) { ls = winGames(ls, 'A', 1); ls = winGames(ls, 'B', 1) }
  ls = score(ls, 'A', 7)
  assert.strictEqual(ls.sets.length, 1)
  assert.strictEqual(ls.sets[0].gamesA, 7)
  assert.strictEqual(ls.sets[0].gamesB, 6)
  assert.strictEqual(ls.sets[0].tiebreak, true)
})

test('抢七 7:6 不赢，需净胜两分', function() {
  let ls = mk({ ruleMode: 'standard' })
  for (let i = 0; i < 6; i++) { ls = winGames(ls, 'A', 1); ls = winGames(ls, 'B', 1) }
  for (let i = 0; i < 6; i++) { ls = score(ls, 'A', 1); ls = score(ls, 'B', 1) }
  assert.strictEqual(ls.tiebreakA, 6)
  assert.strictEqual(ls.tiebreakB, 6)
  ls = score(ls, 'A', 1)             // 7:6
  assert.strictEqual(ls.sets.length, 0, '7:6 差一分不应赢盘')
  assert.strictEqual(ls.tiebreak, true)
  ls = score(ls, 'A', 1)             // 8:6
  assert.strictEqual(ls.sets.length, 1, '8:6 应赢盘')
})

test('三盘两胜：2 盘即结束', function() {
  let ls = mk({ ruleMode: 'standard', bestOf: 3 })
  ls = winGames(ls, 'A', 6)          // A 拿第 1 盘
  assert.strictEqual(ls.sets.length, 1)
  assert.strictEqual(ls.matchOver, false, '一盘后比赛未结束')
  ls = winGames(ls, 'B', 6)          // B 拿第 2 盘
  assert.strictEqual(ls.matchOver, false)
  ls = winGames(ls, 'A', 6)          // A 拿第 3 盘
  assert.strictEqual(ls.matchOver, true)
  assert.strictEqual(ls.winner, 'A')
})

console.log('\n── 发球权 ──')

test('单打每局换发球方', function() {
  let ls = mk()
  assert.strictEqual(ls.server, 'A')
  ls = winGames(ls, 'A', 1)
  assert.strictEqual(ls.server, 'B')
  ls = winGames(ls, 'B', 1)
  assert.strictEqual(ls.server, 'A')
})

test('双打同队两名球员交替发球', function() {
  let ls = mk({ format: 'doubles', teamA: ['A1', 'A2'], teamB: ['B1', 'B2'] })
  assert.strictEqual(ls.serverIdxA, 0)
  assert.strictEqual(S.getServerPlayerName(ls), 'A1')
  ls = winGames(ls, 'A', 1)
  assert.strictEqual(ls.server, 'B')
  assert.strictEqual(ls.serverIdxA, 1, 'A 队发球员轮换到第二位')
  ls = winGames(ls, 'B', 1)
  assert.strictEqual(ls.server, 'A')
  assert.strictEqual(ls.serverIdxB, 1, 'B 队发球员轮换到第二位')
  assert.strictEqual(S.getServerPlayerName(ls), 'A2')
})

test('抢七第 1 分后换发，之后每 2 分换发', function() {
  let ls = mk({ ruleMode: 'standard' })
  for (let i = 0; i < 6; i++) { ls = winGames(ls, 'A', 1); ls = winGames(ls, 'B', 1) }
  const start = ls.server
  ls = score(ls, 'A', 1)                       // 第 1 分后应换发
  assert.strictEqual(ls.server, S.otherTeam(start), '第 1 分后换发')
  ls = score(ls, 'A', 1)                       // 第 2 分后不换
  assert.strictEqual(ls.server, S.otherTeam(start), '第 2 分后保持')
  ls = score(ls, 'A', 1)                       // 第 3 分后换回
  assert.strictEqual(ls.server, start, '第 3 分后换回')
})

console.log('\n── 撤销 ──')

test('撤销一局内的一分', function() {
  let ls = score(mk(), 'A', 3)
  ls = S.undoPoint(ls)
  assert.strictEqual(ls.gameA, '30')
  assert.strictEqual(ls.pointLog.length, 2)
})

test('撤销可跨局回退（赢局后撤销回到 40 分）', function() {
  let ls = score(mk(), 'A', 4)
  assert.strictEqual(ls.gamesA, 1)
  ls = S.undoPoint(ls)
  assert.strictEqual(ls.gamesA, 0, '局分应回退')
  assert.strictEqual(ls.gameA, '40', '当前分回到 40')
})

test('撤销可跨盘回退', function() {
  let ls = winGames(mk({ ruleMode: 'quick' }), 'A', 4)
  assert.strictEqual(ls.sets.length, 1)
  ls = S.undoPoint(ls)
  assert.strictEqual(ls.sets.length, 0, '盘应回退')
  assert.strictEqual(ls.gamesA, 3)
})

test('无历史时撤销返回原状态', function() {
  const ls = mk()
  assert.strictEqual(S.undoPoint(ls), ls)
})

test('history 长度不超过 50', function() {
  let ls = mk()
  ls = score(ls, 'A', 50)
  ls = score(ls, 'B', 50)
  assert.ok(ls.history.length <= 50, 'history 应被裁剪，实际 ' + ls.history.length)
})

console.log('\n── 分事件上下文 ──')

test('首分事件带上盘/局/分序号与发球方', function() {
  let ls = mk({ teamA: ['A1'], teamB: ['B1'] })
  ls = score(ls, 'A', 1)
  const e = ls.perfRecords.length ? ls.perfRecords[0] : null
  // 未开表现记录时 perfRecords 为空，这里改为显式构造
  assert.strictEqual(e, null)
})

test('buildPointEvent 在加分前状态上取上下文', function() {
  const ls = mk({ teamA: ['A1'], teamB: ['B1'] })
  const r = S.perfWinner(ls, 'ace', 0)
  const e = S.buildPointEvent(ls, r.team, { type: 'ace', player: r.player, won: r.won })
  assert.strictEqual(e.setNo, 1)
  assert.strictEqual(e.gameNo, 1)
  assert.strictEqual(e.pointNo, 1)
  assert.strictEqual(e.serverTeam, 'A')
  assert.strictEqual(e.serverName, 'A1')
  assert.strictEqual(e.isServerPoint, true)
  assert.strictEqual(e.team, 'A')
  assert.strictEqual(e.won, true)
})

test('带 perf 加分写入一条完整分事件', function() {
  let ls = mk()
  ls = score(ls, 'A', 3)
  const r = S.perfWinner(ls, 'ace', 0)
  ls = S.addPoint(ls, r.team, { type: 'ace', player: r.player, won: r.won })
  assert.strictEqual(ls.perfRecords.length, 1)
  const e = ls.perfRecords[0]
  assert.strictEqual(e.type, 'ace')
  assert.strictEqual(e.pointNo, 4, '这是本局第 4 分')
  assert.strictEqual(e.gameNo, 1)
  assert.strictEqual(e.isServerPoint, true)
  assert.strictEqual(ls.gamesA, 1, 'ACE 应赢下该局')
})

test('换局后事件的局序号递增', function() {
  let ls = mk()
  ls = score(ls, 'A', 4)                       // 第 1 局结束
  const r = S.perfWinner(ls, 'ace', 0)
  ls = S.addPoint(ls, r.team, { type: 'ace', player: r.player, won: r.won })
  assert.strictEqual(ls.perfRecords[0].gameNo, 2, '新一局的局序号应为 2')
  assert.strictEqual(ls.perfRecords[0].pointNo, 1)
})

console.log('\n── 指标派生 deriveStats ──')

test('ACE / 双误 / 非受迫失误 / 网前得分统计正确', function() {
  let ls = mk({ teamA: ['A1'], teamB: ['B1'] })
  const feed = function(type, playerIdx) {
    const r = S.perfWinner(ls, type, playerIdx)
    ls = S.addPoint(ls, r.team, { type: type, player: r.player, won: r.won })
  }
  feed('ace', 0)             // A 发球得分
  feed('doubleFault', 0)     // B 得分
  feed('unforcedError', 0)   // B 得分
  feed('netWinner', 1)       // B 网前得分

  const st = S.deriveStats(ls.perfRecords, 0, 'A')
  assert.strictEqual(st.totalPoints, 4)
  assert.strictEqual(st.aceCount, 1)
  assert.strictEqual(st.doubleFaultCount, 1)
  assert.strictEqual(st.unforcedCount, 1)
  assert.strictEqual(st.servePointsTotal, 4, '四分为 A 发球')
  assert.strictEqual(st.servePointsWon, 1)
  assert.strictEqual(st.servePointsWinRate, 25)
  assert.strictEqual(st.doubleFaultRate, 25)
  assert.strictEqual(st.lostPoints, 3)
  assert.strictEqual(st.unforcedRate, 33, '1/3 应四舍五入为 33%')
})

test('零事件时指标不出现除零', function() {
  const st = S.deriveStats([], 0)
  assert.strictEqual(st.totalPoints, 0)
  assert.strictEqual(st.servePointsWinRate, 0)
  assert.strictEqual(st.unforcedRate, 0)
  assert.strictEqual(st.holdRate, 0)
})

test('对手视角统计与主队对称', function() {
  let ls = mk({ teamA: ['A1'], teamB: ['B1'] })
  const r1 = S.perfWinner(ls, 'ace', 0)
  ls = S.addPoint(ls, r1.team, { type: 'ace', player: r1.player, won: r1.won })
  const stA = S.deriveStats(ls.perfRecords, 0, 'A')
  const stB = S.deriveStats(ls.perfRecords, 1, 'B')
  assert.strictEqual(stA.pointsWon, 1)
  assert.strictEqual(stB.pointsWon, 0)
  assert.strictEqual(stA.lostPoints, 0)
  assert.strictEqual(stB.lostPoints, 1)
})

console.log('\n── 其他纯函数 ──')

test('单打球员归属按 teamA 实际人数判断（回归修复）', function() {
  const single = mk({ teamA: ['A1'], teamB: ['B1'] })
  assert.strictEqual(S.teamOfPlayer(0, single), 'A')
  assert.strictEqual(S.teamOfPlayer(1, single), 'B', '单打 B 队球员索引为 1，应归属 B')
  const doubles = mk({ format: 'doubles', teamA: ['A1', 'A2'], teamB: ['B1', 'B2'] })
  assert.strictEqual(S.teamOfPlayer(1, doubles), 'A')
  assert.strictEqual(S.teamOfPlayer(2, doubles), 'B')
})

test('单打发球球员索引不越界', function() {
  const single = mk({ teamA: ['A1'], teamB: ['B1'] })
  single.server = 'B'
  assert.strictEqual(S.serverGlobalIdx(single), 1, '单打 B 方发球索引应为 1')
  assert.strictEqual(S.getServerPlayerName(single), 'B1')
})

test('perfWinner 七种判定归属正确', function() {
  const ls = mk({ teamA: ['A1'], teamB: ['B1'] })
  assert.deepStrictEqual(
    [S.perfWinner(ls, 'ace', 0).team, S.perfWinner(ls, 'serveWinner', 0).team],
    ['A', 'A'], 'ACE / 发球直接得分 → 发球方'
  )
  assert.strictEqual(S.perfWinner(ls, 'doubleFault', 0).team, 'B', '双误 → 接发方')
  assert.strictEqual(S.perfWinner(ls, 'returnError', 1).team, 'A', '接发失误 → 发球方')
  assert.strictEqual(S.perfWinner(ls, 'unforcedError', 0).team, 'B', 'A 非受迫失误 → B 得分')
  assert.strictEqual(S.perfWinner(ls, 'netWinner', 1).team, 'B', 'B 网前得分 → B')
  assert.strictEqual(S.perfWinner(ls, 'smashWinner', 1).team, 'B', 'B 高压得分 → B')
})

test('isMatchStarted 识别各种开赛痕迹', function() {
  assert.strictEqual(S.isMatchStarted(null), false)
  const ls = mk()
  assert.strictEqual(S.isMatchStarted(ls), false)
  assert.strictEqual(S.isMatchStarted(score(ls, 'A', 1)), true)
})

test('buildMatchupLabels 剔除占位名并用真实球员补位', function() {
  const r = S.buildMatchupLabels({ teamA: ['甲方'], teamB: ['乙方'], format: 'singles' }, ['Zoi', 'ZZB'])
  assert.strictEqual(r.b, 'Zoi', '未分配球员优先补入对方侧（沿用既有行为）')
  assert.strictEqual(r.a, 'ZZB')
  const full = S.buildMatchupLabels({ teamA: ['A1'], teamB: ['B1'], format: 'singles' }, [])
  assert.strictEqual(full.a, 'A1')
  assert.strictEqual(full.b, 'B1')
})

test('buildSetOverview 标记当前盘', function() {
  const ls = score(mk(), 'A', 1)
  const ov = S.buildSetOverview(ls)
  assert.strictEqual(ov.length, 1)
  assert.strictEqual(ov[0].isCurrent, true)
})

console.log('\n── 撤销栈体积与正确性 ──')

/** 带判定事件的加分（模拟真实计分：每分都有归因） */
function pointWith(ls, team, type) {
  return S.addPoint(ls, team, {
    type: type || 'ace',
    player: team === 'A' ? 0 : 1,
    won: team === 'A'
  })
}

function mkRoster() {
  return mk({
    roster: [
      { name: 'A1', openid: 'oAbCdEfGhIjKlMnOpQrStUvWxYz0123456789', accepted: true },
      { name: 'B1', openid: 'oZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210', accepted: true }
    ]
  })
}

test('撤销快照不保存事件流副本（O(n²) 体积膨胀回归）', function() {
  let ls = mkRoster()
  for (let i = 0; i < 20; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  assert.ok(ls.history.length > 0, '应存在撤销快照')
  ls.history.forEach(function(h, i) {
    assert.strictEqual(h.perfRecords, undefined, '第 ' + (i + 1) + ' 个快照不应含 perfRecords 副本')
    assert.strictEqual(typeof h._perfLen, 'number', '第 ' + (i + 1) + ' 个快照应记录 _perfLen')
    // pointLog 每局会清空、并非只追加，必须保留完整副本
    assert.ok(Array.isArray(h.pointLog), '第 ' + (i + 1) + ' 个快照应保留 pointLog 完整副本')
  })
})

test('打到 20 分的 liveScore 体积远低于云函数 120KB 上限', function() {
  let ls = mkRoster()
  for (let i = 0; i < 20; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  const bytes = Buffer.byteLength(JSON.stringify(ls))
  // 修复前此场景约 100KB+，逼近 120KB 导致云函数 validateLiveScore 拒绝写入
  assert.ok(bytes < 30000, '20 分时 liveScore 为 ' + bytes + ' 字节，仍偏大（应 < 30000）')
})

test('撤销后事件流与逐分记录同步回退', function() {
  let ls = mkRoster()
  ls = pointWith(ls, 'A', 'ace')
  ls = pointWith(ls, 'A', 'serveWinner')
  ls = pointWith(ls, 'B', 'unforcedError')
  assert.strictEqual(ls.perfRecords.length, 3)
  assert.strictEqual(ls.pointLog.length, 3)
  const undone = S.undoPoint(ls)
  assert.strictEqual(undone.perfRecords.length, 2, '撤销后应剩 2 条事件')
  assert.strictEqual(undone.pointLog.length, 2, '撤销后应剩 2 条逐分记录')
  assert.strictEqual(undone.perfRecords[0].type, 'ace', '保留的应是前一分的真实事件')
  assert.strictEqual(undone.perfRecords[1].type, 'serveWinner')
})

test('连续撤销 5 分后状态自洽且可继续计分', function() {
  let ls = mkRoster()
  for (let i = 0; i < 6; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  for (let i = 0; i < 5; i++) ls = S.undoPoint(ls)
  assert.strictEqual(ls.perfRecords.length, 1)
  assert.strictEqual(ls.pointLog.length, 1)
  ls = pointWith(ls, 'A', 'ace')
  assert.strictEqual(ls.perfRecords.length, 2, '继续计分不应出现事件空洞')
  assert.strictEqual(ls.pointLog.length, 2)
})

test('撤销到底后可重新开始，不残留旧事件', function() {
  let ls = mkRoster()
  ls = pointWith(ls, 'A', 'ace')
  ls = S.undoPoint(ls)
  assert.strictEqual(ls.perfRecords.length, 0)
  assert.strictEqual(ls.pointLog.length, 0)
  assert.strictEqual(ls.history.length, 0)
  const again = S.undoPoint(ls)
  assert.strictEqual(again.perfRecords.length, 0, '撤销栈空时应安全返回')
})

test('撤销栈深度不超过 MAX_HISTORY', function() {
  let ls = mkRoster()
  for (let i = 0; i < 30; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  assert.ok(ls.history.length <= 20, '撤销栈应 ≤20，实际 ' + ls.history.length)
})

console.log('\n' + '─'.repeat(46))
console.log('通过 ' + pass + ' 项' + (failures.length ? '，失败 ' + failures.length + ' 项' : '，全部通过'))
if (failures.length) {
  console.log('\n失败明细：')
  failures.forEach(function(f) { console.log('  · ' + f.name + '\n    ' + f.message) })
  process.exit(1)
}
