/**
 * 网球计分引擎 —— 纯函数模块
 *
 * 不依赖 wx / db / this，可独立单元测试（见 tests/scoring.test.js）。
 * 从 pages/tennis-mode/tennis-mode.js 原样抽取，计分行为与抽取前完全一致。
 *
 * 新增能力：addPoint 会为每一分生成完整的分事件（buildPointEvent），
 * 带上该分发生时的盘/局/发球上下文，所有技术指标均由此派生，不落库存结果。
 */

var POINTS = ['0', '15', '30', '40']
// 撤销栈深度。虽然快照已不含事件/逐分数组，但每个快照仍带 sets 等字段，
// 太深的栈会挤压 120KB 的 liveScore 上限；实战中连撤 20 分已足够。
var MAX_HISTORY = 20

var PERF_TYPE_LABELS = {
  ace: 'ACE', serveWinner: '发球直接得分', doubleFault: '双误',
  returnError: '接发失误', unforcedError: '非受迫失误',
  netWinner: '网前得分', smashWinner: '高压得分'
}

/** 兜底占位名（未分配真实球员时的占位） */
var TEAM_PLACEHOLDERS = {
  '甲方': 1, '甲方1': 1, '甲方2': 1, '乙方': 1, '乙方1': 1, '乙方2': 1,
  '我方': 1, '对方': 1, '球员A': 1, '球员B': 1
}

function otherTeam(t) { return t === 'A' ? 'B' : 'A' }

/** 获取当前发球球员名字 */
function getServerPlayerName(ls) {
  if (ls.server === 'A') {
    var idx = ls.serverIdxA || 0
    return ls.teamA[idx] || ls.teamA[0] || '甲方'
  } else {
    var idx2 = ls.serverIdxB || 0
    return ls.teamB[idx2] || ls.teamB[0] || '乙方'
  }
}

/** 构建盘分总览数组 */
function buildSetOverview(ls) {
  var result = []
  for (var i = 0; i < ls.sets.length; i++) {
    var s = ls.sets[i]
    result.push({
      idx: i + 1,
      gamesA: s.gamesA,
      gamesB: s.gamesB,
      winner: s.gamesA > s.gamesB ? 'A' : 'B',
      isCurrent: false
    })
  }
  if (!ls.matchOver && (ls.gamesA > 0 || ls.gamesB > 0 || ls.sets.length === 0)) {
    result.push({
      idx: ls.sets.length + 1,
      gamesA: ls.gamesA,
      gamesB: ls.gamesB,
      winner: null,
      isCurrent: true
    })
  }
  return result
}

function agoLabel(ts, now) {
  if (!ts) return ''
  var diff = Math.floor((now - ts) / 60000)
  if (diff < 1) return '刚刚'
  if (diff < 60) return diff + '分前'
  return Math.floor(diff / 60) + '小时前'
}

function formatDuration(sec) {
  var h = Math.floor(sec / 3600)
  var m = Math.floor((sec % 3600) / 60)
  return h > 0 ? h + ' 小时 ' + m + ' 分钟' : (m > 0 ? m + ' 分钟' : '刚开始')
}

/** 保存历史快照（用于撤销），快照不含 history 自身防止嵌套膨胀 */
function pushHistory(next, prev) {
  var snapshot = JSON.parse(JSON.stringify(prev))
  delete snapshot.history
  // perfRecords 是唯一的大头：单场只追加、长度可达上百条，存副本会让
  // history 体积随分数呈 O(n²) 增长（每分都存一份含全部事件的快照），
  // 单场打到 20 分左右即撞穿云函数 liveScore 120KB 上限 → 写入被拒 →
  // 前端重载回滚，表现为「2:2 之后永远得分失败」。这里只存长度。
  //
  // pointLog 不能同样处理：每局结束会被清空（见 gameAddPoint），并非只追加，
  // 但它单份只有十几条、体积极小，保留完整副本更安全。
  snapshot._perfLen = (prev.perfRecords || []).length
  delete snapshot.perfRecords
  snapshot._pointsLen = (prev.points || []).length
  delete snapshot.points
  delete snapshot.matches
  next.history = next.history || []
  next.history.push(snapshot)
  if (next.history.length > MAX_HISTORY) next.history.shift()
}

/** 双打：轮换当前发球方的发球员 */
function rotateServerIdx(ls) {
  if (ls.server === 'A') {
    ls.serverIdxA = (ls.serverIdxA || 0) === 0 ? 1 : 0
  } else {
    ls.serverIdxB = (ls.serverIdxB || 0) === 0 ? 1 : 0
  }
}

/** 当前发球球员的全局索引：按 teamA 实际人数偏移（单打 0/1，双打 0/1/2/3） */
function serverGlobalIdx(ls) {
  var aLen = (ls.teamA && ls.teamA.length) || 2
  return ls.server === 'A' ? (ls.serverIdxA || 0) : aLen + (ls.serverIdxB || 0)
}

/**
 * 球员全局索引所属队伍。
 * 必须按 teamA 实际长度分界：单打时 teamA 仅 1 人，B 队球员索引为 1（不是 2）。
 * 传 ls 时精确判断；不传则沿用旧的「2 人一队」假设以保持兼容。
 */
function teamOfPlayer(idx, ls) {
  var aLen = (ls && ls.teamA && ls.teamA.length) || 2
  return idx < aLen ? 'A' : 'B'
}

/**
 * 根据判定类型推导计分结果
 * type: 'ace'|'serveWinner'|'doubleFault'|'returnError'|'unforcedError'|'netWinner'|'smashWinner'
 * playerIdx: 得/失分球员全局索引（发球类自动归属当前发球球员）
 * 返回 { team: 得分方, won: 该球员是否得分, player: 当事人全局索引 }
 */
function perfWinner(ls, type, playerIdx) {
  var server = ls.server
  switch (type) {
    case 'ace':
    case 'serveWinner':
      return { team: server, won: true, player: serverGlobalIdx(ls) }
    case 'doubleFault':
      return { team: otherTeam(server), won: false, player: serverGlobalIdx(ls) }
    case 'returnError':
      return { team: server, won: false, player: playerIdx }
    case 'unforcedError':
      return { team: otherTeam(teamOfPlayer(playerIdx, ls)), won: false, player: playerIdx }
    case 'netWinner':
    case 'smashWinner':
      return { team: teamOfPlayer(playerIdx, ls), won: true, player: playerIdx }
  }
  return { team: server, won: true, player: playerIdx }
}

/** 球员全局索引的名字 */
function perfPlayerName(ls, idx) {
  var all = (ls.teamA || []).concat(ls.teamB || [])
  return all[idx] || ''
}

/** 事件卡第一行文案：发球/失误/得分关系（r.team 为得分方） */
function perfMomentLine1(ls, type, r, serverName, playerName) {
  var scorerLabel = (r.team === 'A' ? ls.teamA : ls.teamB).join('/')
  switch (type) {
    case 'ace':
    case 'serveWinner':
      return serverName + ' 发球 · ' + serverName + ' 得分'
    case 'doubleFault':
      return serverName + ' 失误 · ' + scorerLabel + ' 得分'
    case 'returnError':
      return playerName + ' 失误 · ' + serverName + ' 得分'
    case 'unforcedError':
      return playerName + ' 失误 · ' + scorerLabel + ' 得分'
    case 'netWinner':
    case 'smashWinner':
      return playerName + ' 得分'
  }
  return ''
}

/** 发球员候选：从已填槽位构建 [{ key, team, idx, name }] */
function buildServerPlayers(slots) {
  var result = []
  ;(slots || []).forEach(function(s) {
    var name = (s.name || '').trim()
    if (!name) return
    var key = s.key || ''
    result.push({
      key: key,
      team: key.charAt(0) || 'A',
      idx: parseInt(key.charAt(1) || '0', 10) || 0,
      name: name
    })
  })
  return result
}

/** 空球员槽位 */
function emptySlot(team, key) {
  return { key: key, team: team, name: '', openid: '', source: 'manual', searchOpen: false, searchResults: [] }
}

/** teamA/teamB + roster → 卡片展示数组 [{ n, ok }]（ok=false 显示灰色） */
function buildRosterDisplay(ls) {
  var roster = ls.roster || []
  var teamA = ls.teamA || []
  var teamB = ls.teamB || []
  var mk = function(name, i) {
    var r = roster[i]
    return { n: name || '', ok: !r || r.accepted !== false }
  }
  var A = []
  var B = []
  for (var i = 0; i < teamA.length; i++) A.push(mk(teamA[i], i))
  for (var j = 0; j < teamB.length; j++) B.push(mk(teamB[j], teamA.length + j))
  return { A: A, B: B }
}

/** 剔除占位名 */
function cleanTeamLabel(names) {
  return (names || []).filter(function(n) { return n && !TEAM_PLACEHOLDERS[n] })
}

/** 对阵展示标签：剔除占位名；空侧用未分配的真实球局球员补位 */
function buildMatchupLabels(ls, sessionNames) {
  var a = cleanTeamLabel(ls.teamA)
  var b = cleanTeamLabel(ls.teamB)
  var assigned = a.concat(b)
  var unassigned = (sessionNames || []).filter(function(n) {
    return assigned.indexOf(n) === -1
  })
  var cap = ls.format === 'doubles' ? 2 : 1
  while (unassigned.length > 0) {
    if (b.length < cap) b = b.concat(unassigned.shift())
    else if (a.length < cap) a = a.concat(unassigned.shift())
    else break
  }
  if (a.length === 0) a = ['我方']
  if (b.length === 0) b = ['对方']
  return { a: a.join('/'), b: b.join('/') }
}

/** 球局是否已开赛（首分已记录 / 旧比赛有比分） */
function isMatchStarted(ls) {
  if (!ls) return false
  if (ls.startedAt) return true
  if (ls.pointLog && ls.pointLog.length) return true
  if (ls.history && ls.history.length) return true
  if ((ls.gamesA || 0) > 0 || (ls.gamesB || 0) > 0) return true
  if ((ls.sets || []).length > 0) return true
  if (typeof ls.a === 'number' && (ls.a > 0 || ls.b > 0)) return true
  return false
}

/** 本场球员列表（首字符头像 + 发起人标记） */
function buildFeedPlayers(post) {
  var avatars = (post && post.avatarsFull) || []
  return avatars.map(function(p) {
    return Object.assign({}, p, { initial: (p.name || '').slice(0, 1) || '?' })
  })
}

/** 构建球员选择项 [{ idx, name }]（卡片内嵌展示用） */
function buildPerfPlayers(ls) {
  var all = (ls.teamA || []).concat(ls.teamB || [])
  var players = []
  for (var i = 0; i < all.length; i++) {
    players.push({ idx: i, name: all[i] || '' })
  }
  return players
}

/** 计算各判定类型已记录次数（按钮角标用） */
function computePerfCounts(ls) {
  var counts = { ace: 0, serveWinner: 0, doubleFault: 0, returnError: 0, unforcedError: 0, netWinner: 0, smashWinner: 0 }
  var records = ls.perfRecords || []
  for (var i = 0; i < records.length; i++) {
    var t = records[i].type
    if (counts[t] !== undefined) counts[t]++
  }
  return counts
}

/** 计算各球员得失分统计（只含本场在阵球员） */
function computePerfStats(ls) {
  var records = ls.perfRecords || []
  var stats = {}
  for (var i = 0; i < records.length; i++) {
    var r = records[i]
    stats[r.player] = stats[r.player] || { won: 0, lost: 0 }
    if (r.won) stats[r.player].won++
    else stats[r.player].lost++
  }
  var all = (ls.teamA || []).concat(ls.teamB || [])
  var result = []
  for (var j = 0; j < all.length; j++) {
    var s = stats[j] || { won: 0, lost: 0 }
    result.push({ idx: j, name: all[j] || '', won: s.won, lost: s.lost })
  }
  return result
}

/** roster 与 player 全局索引对齐（teamA.concat(teamB)），取该位置球员的 openid */
function rosterOpenidAt(ls, idx) {
  var r = (ls.roster || [])[idx]
  return (r && r.openid) ? String(r.openid).slice(0, 64) : ''
}

/**
 * 为某一分生成完整分事件。
 * 必须在加分【前】的 liveScore 上调用，否则赢局/赢盘后局盘序号已被重置。
 * perf: { type, player, won }（team 由 perfWinner 推导后传入）
 *
 * 这是全产品唯一真实的结构化数据源，所有技术指标由它派生：
 *   isServerPoint  → 保发率 / 破发率
 *   type           → 一发得分率、双误率、非受迫失误率、网前得分率
 *   setNo/gameNo   → 关键分（破发点、局点）定位
 *   playerOpenid   → 跨球局归属到具体球员，支撑个人成长档案
 */
function buildPointEvent(prevLs, team, perf) {
  var serverIdx = serverGlobalIdx(prevLs)
  return {
    type: perf.type,
    team: team,
    player: perf.player,
    won: !!perf.won,
    setNo: prevLs.currentSet || 1,
    gameNo: (prevLs.gamesA || 0) + (prevLs.gamesB || 0) + 1,
    pointNo: (prevLs.pointLog || []).length + 1,
    isTiebreak: !!prevLs.tiebreak,
    serverTeam: prevLs.server,
    serverIdx: serverIdx,
    serverName: perfPlayerName(prevLs, serverIdx),
    isServerPoint: team === prevLs.server,
    playerOpenid: rosterOpenidAt(prevLs, perf.player),
    serverOpenid: rosterOpenidAt(prevLs, serverIdx),
    gamesA: prevLs.gamesA || 0,
    gamesB: prevLs.gamesB || 0,
    ts: Date.now(),
    v: 2
  }
}

/**
 * 给指定队伍加一分
 * perf 可选：{ type, player, won } 球员表现记录（开启球员表现记录后附带）
 * 返回更新后的 liveScore 对象（新对象，不修改原对象）
 */
function addPoint(ls, team, perf) {
  var next = JSON.parse(JSON.stringify(ls))
  pushHistory(next, ls)
  next.pointLog.push(team)
  next.points = next.points || []
  var serverIdx = serverGlobalIdx(ls)
  next.points.push({
    pointId: String(ls.matchNo || 1) + ':' + String(next.points.length + 1),
    serverOpenid: rosterOpenidAt(ls, serverIdx), serverTeam: ls.server, winnerTeam: team,
    reasonType: perf ? perf.type : null, actorOpenid: perf ? rosterOpenidAt(ls, perf.player) : '',
    setNo: ls.currentSet || 1, gameNo: (ls.gamesA || 0) + (ls.gamesB || 0) + 1,
    pointNo: (ls.pointLog || []).length + 1, ts: Date.now(), schemaVersion: 3
  })
  if (perf) {
    next.perfRecords = next.perfRecords || []
    next.perfRecords.push(buildPointEvent(ls, team, perf))
  }

  if (next.tiebreak) {
    return tiebreakAddPoint(next, team)
  }
  return gameAddPoint(next, team)
}

function gameAddPoint(ls, team) {
  var other = otherTeam(team)
  var cur = ls['game' + team]
  var opp = ls['game' + other]

  if (cur === 'AD') {
    return winGame(ls, team)
  }

  if (cur === '40' && opp !== '40' && opp !== 'AD') {
    return winGame(ls, team)
  }

  if (opp === 'AD') {
    ls['game' + team] = '40'
    ls['game' + other] = '40'
    return ls
  }

  if (cur === '40' && opp === '40') {
    if (ls.ruleMode === 'quick') {
      return winGame(ls, team)
    }
    ls['game' + team] = 'AD'
    ls['game' + other] = '40'
    return ls
  }

  var idx = POINTS.indexOf(cur)
  if (idx < 3) {
    ls['game' + team] = POINTS[idx + 1]
  }

  return ls
}

function tiebreakAddPoint(ls, team) {
  ls['tiebreak' + team]++

  var totalPts = ls.tiebreakA + ls.tiebreakB
  if (totalPts % 2 === 1) {
    if (ls.format === 'doubles') rotateServerIdx(ls)
    ls.server = otherTeam(ls.server)
  }

  var tbA = ls.tiebreakA, tbB = ls.tiebreakB
  if (Math.max(tbA, tbB) >= 7 && Math.abs(tbA - tbB) >= 2) {
    return winSet(ls, tbA > tbB ? 'A' : 'B')
  }
  return ls
}

function winGame(ls, team) {
  ls['games' + team]++
  ls.gameA = '0'
  ls.gameB = '0'
  ls.pointLog = []

  var g = ls['games' + team]
  var go = ls['games' + otherTeam(team)]
  var quick = ls.ruleMode === 'quick'

  if (g >= (quick ? 4 : 6) && g - go >= (quick ? 1 : 2)) {
    return winSet(ls, team)
  }

  if (ls.format === 'doubles') rotateServerIdx(ls)
  ls.server = otherTeam(ls.server)

  if (!quick && ls.gamesA === 6 && ls.gamesB === 6 && !ls.tiebreak) {
    ls.tiebreak = true
    ls.tiebreakA = 0
    ls.tiebreakB = 0
    ls.tbStartServer = ls.server
  }

  return ls
}

function winSet(ls, team) {
  var wasTiebreak = !!ls.tiebreak
  var tbStart = ls.tbStartServer || null

  ls.sets.push({
    gamesA: ls.gamesA + (wasTiebreak && team === 'A' ? 1 : 0),
    gamesB: ls.gamesB + (wasTiebreak && team === 'B' ? 1 : 0),
    tiebreak: wasTiebreak
  })
  ls.currentSet++
  ls.gamesA = 0
  ls.gamesB = 0
  ls.gameA = '0'
  ls.gameB = '0'
  ls.tiebreak = false
  ls.tiebreakA = 0
  ls.tiebreakB = 0
  ls.tbStartServer = null
  ls.pointLog = []

  if (wasTiebreak && tbStart) {
    ls.server = otherTeam(tbStart)
  } else {
    if (ls.format === 'doubles') rotateServerIdx(ls)
    ls.server = otherTeam(ls.server)
  }

  var bestOf = ls.bestOf || 3
  var setsToWin = Math.floor(bestOf / 2) + 1
  var wonA = ls.sets.filter(function(s) { return (s.gamesA || 0) > (s.gamesB || 0) }).length
  var wonB = ls.sets.filter(function(s) { return (s.gamesB || 0) > (s.gamesA || 0) }).length
  if (wonA >= setsToWin || wonB >= setsToWin) {
    ls.matchOver = true
    ls.winner = wonA > wonB ? 'A' : 'B'
    ls.matchEndedAt = Date.now()
  }

  return ls
}

/**
 * 撤销上一分：从 history 快照栈弹出上一个状态并恢复。
 * 快照里只有 perfRecords 被换成了长度（其余字段含 pointLog 都是完整副本），
 * 因此只需按 _perfLen 把事件流截断——事件在单场内只追加，前缀始终不变。
 */
function undoPoint(ls) {
  if (!ls.history || ls.history.length === 0) return ls
  var history = JSON.parse(JSON.stringify(ls.history))
  var prev = history.pop()
  if (typeof prev._perfLen === 'number') {
    prev.perfRecords = (ls.perfRecords || []).slice(0, prev._perfLen)
    delete prev._perfLen
  }
  prev.matches = ls.matches || []
  prev.points = (ls.points || []).slice(0, typeof prev._pointsLen === 'number' ? prev._pointsLen : 0)
  delete prev._pointsLen
  prev.history = history
  return prev
}

/** 初始化新比赛 liveScore */
function initLiveScore(opts) {
  var ruleMode = opts.ruleMode || 'quick'
  return {
    format: opts.format || 'singles',
    // quick 快速比赛（无占先/4局胜盘/一盘定胜）；standard 标准（有占先/6局/三盘两胜）
    ruleMode: ruleMode,
    bestOf: opts.bestOf || (ruleMode === 'standard' ? 3 : 1),
    teamA: opts.teamA || ['我方'],
    teamB: opts.teamB || ['对方'],
    // { name, openid, accepted } — openid 空=手动输入兜底（永久灰色、不计个人数据）
    roster: opts.roster || [],
    referee: opts.referee || null,
    server: opts.server || 'A',
    serverIdxA: 0,
    serverIdxB: 0,
    currentSet: 1,
    gamesA: 0,
    gamesB: 0,
    gameA: '0',
    gameB: '0',
    tiebreak: false,
    tiebreakA: 0,
    tiebreakB: 0,
    tbStartServer: null,
    sets: [],
    pointLog: [],
    perfRecords: [],          // 分事件流，结构见 buildPointEvent
    performanceMode: false,
    matches: [],
    matchNo: 1,
    history: [],
    points: [],
    pointCoverage: 'complete',
    v: 1,
    winner: null,
    matchOver: false
  }
}

/** 判断 liveScore 是否为新格式 */
function isNewFormat(ls) {
  return ls && ls.gameA !== undefined
}

/**
 * 从分事件流派生技术指标（纯函数，可随时重算）
 * 这是「不存结果、只存事件」的核心：算法升级后重跑即可，历史数据不会作废。
 * events: buildPointEvent 产出的数组，playerIdx 用于切到「我」的视角
 */
function deriveStats(events, playerIdx, myTeam) {
  var list = events || []
  var team = myTeam || teamOfPlayer(typeof playerIdx === 'number' ? playerIdx : 0)

  var mine = list.filter(function(e) { return e.player === playerIdx })
  var myWon = list.filter(function(e) { return e.team === team })
  var myLost = list.filter(function(e) { return e.team !== team })
  // 我方发球分：这一分由我方发球
  var servePoints = list.filter(function(e) { return e.serverTeam === team })
  var serveWon = servePoints.filter(function(e) { return e.team === team })

  var count = function(arr, type) {
    return arr.filter(function(e) { return e.type === type }).length
  }

  // 按局聚合，判断我方发球局是否保发
  var games = {}
  list.forEach(function(e) {
    var key = e.setNo + '-' + e.gameNo
    games[key] = games[key] || { serverTeam: e.serverTeam, mine: 0, theirs: 0 }
    if (e.team === team) games[key].mine++
    else games[key].theirs++
  })
  var serveGameKeys = Object.keys(games).filter(function(k) {
    return games[k].serverTeam === team
  })
  var serveGamesHeld = serveGameKeys.filter(function(k) {
    return games[k].mine > games[k].theirs
  }).length

  var pct = function(a, b) { return b > 0 ? Math.round(a / b * 100) : 0 }

  return {
    totalPoints: list.length,
    team: team,
    // 发球表现
    aceCount: count(mine, 'ace'),
    serveWinnerCount: count(mine, 'serveWinner'),
    servePointsWon: serveWon.length,
    servePointsTotal: servePoints.length,
    servePointsWinRate: pct(serveWon.length, servePoints.length),
    // 双误率：双误占我方发球分的比重
    doubleFaultCount: count(mine, 'doubleFault'),
    doubleFaultRate: pct(count(mine, 'doubleFault'), servePoints.length),
    // 非受迫失误率：业余选手最核心的进步指标
    unforcedCount: count(mine, 'unforcedError'),
    unforcedRate: pct(count(mine, 'unforcedError'), myLost.length),
    // 得失分
    pointsWon: myWon.length,
    lostPoints: myLost.length,
    // 网前
    netWinnerCount: count(mine, 'netWinner'),
    smashWinnerCount: count(mine, 'smashWinner'),
    // 保发率
    serveGamesHeld: serveGamesHeld,
    serveGamesTotal: serveGameKeys.length,
    holdRate: pct(serveGamesHeld, serveGameKeys.length)
  }
}

module.exports = {
  POINTS: POINTS,
  PERF_TYPE_LABELS: PERF_TYPE_LABELS,
  TEAM_PLACEHOLDERS: TEAM_PLACEHOLDERS,
  otherTeam: otherTeam,
  getServerPlayerName: getServerPlayerName,
  buildSetOverview: buildSetOverview,
  agoLabel: agoLabel,
  formatDuration: formatDuration,
  pushHistory: pushHistory,
  rotateServerIdx: rotateServerIdx,
  serverGlobalIdx: serverGlobalIdx,
  teamOfPlayer: teamOfPlayer,
  perfWinner: perfWinner,
  perfPlayerName: perfPlayerName,
  perfMomentLine1: perfMomentLine1,
  buildServerPlayers: buildServerPlayers,
  emptySlot: emptySlot,
  buildRosterDisplay: buildRosterDisplay,
  cleanTeamLabel: cleanTeamLabel,
  buildMatchupLabels: buildMatchupLabels,
  isMatchStarted: isMatchStarted,
  buildFeedPlayers: buildFeedPlayers,
  buildPerfPlayers: buildPerfPlayers,
  computePerfCounts: computePerfCounts,
  computePerfStats: computePerfStats,
  buildPointEvent: buildPointEvent,
  addPoint: addPoint,
  undoPoint: undoPoint,
  initLiveScore: initLiveScore,
  isNewFormat: isNewFormat,
  deriveStats: deriveStats
}
