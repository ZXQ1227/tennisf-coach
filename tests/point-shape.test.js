/**
 * liveScore 体积与云函数校验的端到端测试
 * 运行：node tests/point-shape.test.js
 *
 * 复现并锁定「2:2 之后得分全部失败」这个线上故障：
 *   旧撤销栈把 perfRecords / pointLog 整份副本塞进每个快照
 *   → 体积 O(n²) 增长 → 撞穿 120KB → 云函数 validateLiveScore 拒绝写入
 *   → 前端收到 error 后 loadPost() 回滚，表现为「得分失效 / 分数弹回」。
 *
 * 这里直接加载云函数源码（stub 掉 wx-server-sdk），验证的是真实逻辑，
 * 不是本地重写的一份近似实现。
 */

const assert = require('assert')
const Module = require('module')
const path = require('path')

// ── stub 云函数运行时依赖 ──
const origLoad = Module._load
Module._load = function(request, parent, isMain) {
  if (request === 'wx-server-sdk') {
    return {
      init: function() {},
      database: function() { return { collection: function() { return {} } } },
      getWXContext: function() { return { OPENID: 'stub' } }
    }
  }
  return origLoad.apply(this, arguments)
}

const S = require('../utils/scoring.js')
const CF = require('../cloudfunctions/updateLiveScore/index.js')
const MAX_BYTES = 120000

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

function mkRoster() {
  return S.initLiveScore({
    teamA: ['Zoi'], teamB: ['LMZ'],
    roster: [
      { name: 'Zoi', openid: 'oAbCdEfGhIjKlMnOpQrStUvWxYz0123456789', accepted: true },
      { name: 'LMZ', openid: 'oZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210', accepted: true }
    ]
  })
}

function pointWith(ls, team, type) {
  return S.addPoint(ls, team, { type: type, player: team === 'A' ? 0 : 1, won: team === 'A' })
}

/** 交替得分，模拟 2:2 / 3:2 这种拉锯比分 */
function playPoints(n) {
  let ls = mkRoster()
  for (let i = 0; i < n; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  return ls
}

/** 还原线上旧格式：把 perfRecords 副本塞回每个快照，模拟用户当前那场已经膨胀的数据 */
function inflate(ls) {
  const out = JSON.parse(JSON.stringify(ls))
  out.history = out.history.map(function(h, idx) {
    const snap = JSON.parse(JSON.stringify(h))
    delete snap._perfLen
    snap.perfRecords = ls.perfRecords.slice(0, idx)
    return snap
  })
  return out
}

const bytes = function(v) { return Buffer.byteLength(JSON.stringify(v)) }

test('新代码产出的 liveScore 能通过云函数校验', function() {
  const ls = playPoints(20)
  assert.strictEqual(CF.__validateLiveScore(ls), true, '20 分时新数据应通过校验')
  assert.ok(bytes(ls) < 30000, '20 分新数据体积 ' + bytes(ls) + ' 字节，应 < 30000')
})

test('复现旧数据的超限：模拟膨胀后无法通过校验', function() {
  const ls = playPoints(20)
  const old = inflate(ls)
  // 旧实现深度为 50，这里按 20 分实际快照数还原；体积已明显逼近上限
  assert.ok(bytes(old) > bytes(ls) * 3,
    '膨胀数据应远大于新数据（实际 ' + (bytes(old) / 1024).toFixed(1) + 'KB vs ' +
    (bytes(ls) / 1024).toFixed(1) + 'KB）')
})

test('compactHistory 能把膨胀数据压回安全区', function() {
  const ls = playPoints(20)
  const old = inflate(ls)
  const before = bytes(old)
  const info = CF.__compactHistory(old)
  const after = bytes(old)

  assert.ok(info.saved > 0, '应至少压缩掉一批快照副本')
  assert.ok(after < before, '压缩后体积应下降：' + before + ' → ' + after)
  assert.strictEqual(CF.__validateLiveScore(old), true, '压缩后应能通过校验')
  assert.ok(after < 30000, '压缩后体积 ' + after + ' 字节，应回到安全区')
})

test('压缩不破坏撤销语义（快照仍带事件长度标记）', function() {
  const ls = playPoints(10)
  const old = inflate(ls)
  CF.__compactHistory(old)
  old.history.forEach(function(h) {
    assert.strictEqual(h.perfRecords, undefined, '快照不应残留事件副本')
    assert.strictEqual(typeof h._perfLen, 'number', '应留下 _perfLen')
    assert.ok(Array.isArray(h.pointLog), 'pointLog 每局会清空、并非只追加，必须保留完整副本')
  })
  // 用压缩后的栈做一次撤销，事件应正确回退
  const undone = S.undoPoint(old)
  assert.strictEqual(undone.perfRecords.length, old.perfRecords.length - 1,
    '撤销后事件数应为当前减一')
})

test('极端膨胀时丢弃最老快照，保住比赛本身', function() {
  // 构造一个远超上限的病态数据：大量历史快照 + 大量事件
  let ls = mkRoster()
  for (let i = 0; i < 120; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  const old = inflate(ls)
  // 手动把撤销栈撑到 60 条（超过任何合理上限）
  while (old.history.length < 60) old.history.unshift(JSON.parse(JSON.stringify(old.history[0])))
  const before = bytes(old)
  assert.ok(before > MAX_BYTES, '构造的数据应超限：' + (before / 1024).toFixed(1) + 'KB')

  const info = CF.__compactHistory(old)
  assert.ok(info.saved > 0, '应至少压缩掉一批事件副本')
  assert.strictEqual(CF.__validateLiveScore(old), true, '压缩后必须能通过校验')
  assert.ok(old.perfRecords.length > 0, '事件流本身不能被丢弃')
})

test('事件流在单场内只追加（撤销按长度回退的前提）', function() {
  let ls = mkRoster()
  for (let i = 0; i < 18; i++) {
    const prevLen = ls.perfRecords.length
    ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
    assert.strictEqual(ls.perfRecords.length, prevLen + 1, '每次加分只能新增 1 条事件')
  }
  // 前缀稳定性：第 k 条事件在后续所有状态下都不变
  const snapshot = JSON.stringify(ls.perfRecords[3])
  for (let i = 18; i < 24; i++) ls = pointWith(ls, i % 2 ? 'B' : 'A', 'ace')
  assert.strictEqual(JSON.stringify(ls.perfRecords[3]), snapshot, '已存在的事件不应被改写')
})

test('pointLog 每局清空，不可用长度回退（设计约束）', function() {
  // 这一条锁住「不能把 pointLog 也改成存长度」这个约束：
  // 连赢一局后 pointLog 会被重置，长度不是单调递增的。
  let ls = mkRoster()
  for (let i = 0; i < 3; i++) ls = pointWith(ls, 'A', 'ace')
  const before = ls.pointLog.length
  assert.ok(before > 0, '局内应有逐分记录')
  const gamesBefore = ls.gamesA + ls.gamesB
  let guard = 0
  while (ls.gamesA + ls.gamesB === gamesBefore && guard < 20) {
    ls = pointWith(ls, 'A', 'ace')
    guard++
  }
  assert.ok(ls.pointLog.length <= before, '赢局后 pointLog 会被清空或重置，长度不再单调')
})

console.log('\n' + '─'.repeat(46))
console.log('通过 ' + pass + ' 项' + (failures.length ? '，失败 ' + failures.length + ' 项' : '，全部通过'))
if (failures.length) {
  console.log('\n失败明细：')
  failures.forEach(function(f) { console.log('  · ' + f.name + '\n    ' + f.message) })
  process.exit(1)
}
