var db = wx.cloud.database()

function _fmtDuration(mins) {
  var h = Math.floor(mins / 60), m = mins % 60
  return h > 0 ? (h + '小时' + (m > 0 ? m + '分钟' : '')) : m + '分钟'
}

/** 根据昵称判断当前用户属于哪支队伍（'A' / 'B' / null） */
function _detectMyTeam(teamA, teamB, myName, roster) {
  var openid = wx.getStorageSync('myOpenId')
  if (roster && roster.length && openid) {
    var idx = roster.findIndex(function(r) { return r.openid === openid && r.accepted !== false })
    return idx < 0 ? null : idx < teamA.length ? 'A' : 'B'
  }
  if (!myName) return null
  if ((teamA || []).indexOf(myName) !== -1) return 'A'
  if ((teamB || []).indexOf(myName) !== -1) return 'B'
  return null
}

/** 单场 → 球报条目（多场次球局：每个场次各算一场） */
function _entryFrom(no, teamA, teamB, sets, tiebreak, winner, m, myName, roster) {
  var setsWonA = 0, setsWonB = 0, totalGames = 0
  ;(sets || []).forEach(function(s) {
    totalGames += (s.gamesA || 0) + (s.gamesB || 0)
    if ((s.gamesA || 0) > (s.gamesB || 0)) setsWonA++
    else if ((s.gamesB || 0) > (s.gamesA || 0)) setsWonB++
  })
  var winnerTeam = setsWonA > setsWonB ? 'A' : (setsWonB > setsWonA ? 'B' : (winner || null))
  var myTeam = _detectMyTeam(teamA, teamB, myName, roster)
  var isWin = myTeam && winnerTeam ? (winnerTeam === myTeam) : null

  // 合格名单（MVP 统计用）：roster 缺失时全部有效；有 roster 时仅统计已接受球员
  var eligible = teamA.concat(teamB)
  if (roster && roster.length > 0) {
    eligible = eligible.filter(function(n, i) {
      return roster[i] && roster[i].accepted !== false
    })
  }

  return {
    id: m._id + '-m' + no,
    venue: m.location || '球场',
    teamA: teamA,
    teamB: teamB,
    teamALabel: teamA.join('/') || '我方',
    teamBLabel: teamB.join('/') || '对方',
    mvpPlayers: eligible,
    setsWonA: setsWonA,
    setsWonB: setsWonB,
    winnerTeam: winnerTeam,
    totalGames: totalGames,
    duration: 0,
    isWin: isWin,
    isNew: true,
    myTeam: myTeam,
    perfRecords: []
  }
}

function _parseTodayMatches(activityRes, today, myName) {
  var all = (activityRes.result.created || []).concat(activityRes.result.joined || [])
  var matches = []
  all.forEach(function(m) {
    if ((m.date || '').slice(0, 10) === today && m.manuallyEnded && !m.cancelled) {
      var ls = m.liveScore || {}
      var isNew = !!(ls && ls.gameA !== undefined)
      var duration = 0
      if (m.endedAt && m.gameTimestamp) duration = Math.max(0, Math.floor((m.endedAt - m.gameTimestamp) / 60000))
      else if (m.estimatedDuration) duration = m.estimatedDuration

      if (isNew && ls.matches && ls.matches.length > 0) {
        // 多场次球局：历史场次 + 当前场次各算一场
        ;(ls.matches || []).forEach(function(mt) {
          var e = _entryFrom(mt.no || 1, mt.teamA || [], mt.teamB || [], mt.sets || [], mt.tiebreak, mt.winner, m, myName, mt.roster)
          e.status = mt.status || 'completed'
          if (e.status === 'interrupted') { e.isWin = null; e.winnerTeam = null }
          e.duration = mt.startedAt && mt.endedAt ? Math.max(0, Math.round((mt.endedAt - mt.startedAt) / 60000)) : 0
          e.perfRecords = mt.perfRecords || []
          matches.push(e)
        })
        var cur = _entryFrom(ls.matchNo || (ls.matches.length + 1), ls.teamA || [], ls.teamB || [],
          ls.sets || [], ls.tiebreak, ls.winner, m, myName, ls.roster)
        cur.status = ls.status || 'completed'
        if (cur.status === 'interrupted') { cur.isWin = null; cur.winnerTeam = null }
        cur.duration = ls.startedAt && ls.matchEndedAt ? Math.max(0, Math.round((ls.matchEndedAt - ls.startedAt) / 60000)) : duration
        cur.perfRecords = ls.perfRecords || []
        matches.push(cur)
      } else if (isNew) {
        var e2 = _entryFrom(1, ls.teamA || [], ls.teamB || [], ls.sets || [], ls.tiebreak, ls.winner, m, myName, ls.roster)
        e2.status = ls.status || 'completed'
        if (e2.status === 'interrupted') { e2.isWin = null; e2.winnerTeam = null }
        e2.duration = duration
        e2.perfRecords = ls.perfRecords || []
        matches.push(e2)
      } else if (m.finalScore) {
        // 旧格式：用 finalScore 兜底
        var teamA = [], teamB = []
        var setsWonA = m.finalScore.a || 0
        var setsWonB = m.finalScore.b || 0
        var winnerTeam = setsWonA > setsWonB ? 'A' : (setsWonB > setsWonA ? 'B' : null)
        var myTeam = _detectMyTeam(teamA, teamB, myName, [])
        matches.push({
          id: m._id,
          venue: m.location || '球场',
          teamA: teamA, teamB: teamB,
          teamALabel: '我方', teamBLabel: '对方',
          mvpPlayers: [],
          setsWonA: setsWonA, setsWonB: setsWonB,
          winnerTeam: winnerTeam,
          totalGames: setsWonA + setsWonB,
          duration: duration,
          isWin: myTeam && winnerTeam ? winnerTeam === myTeam : null,
          isNew: false
        })
      }
    }
  })
  return matches
}

function _computeMVP(matches) {
  var playerStats = {}
  matches.forEach(function(m) {
    if (m.status === 'interrupted') return
    // 只统计已接受邀请的球员（未接受/手动输入不计入 MVP）
    var allPlayers = m.mvpPlayers || m.teamA.concat(m.teamB)
    allPlayers.forEach(function(p) {
      if (!p) return
      if (!playerStats[p]) playerStats[p] = { games: 0, wins: 0, gamesWon: 0, maxStreak: 0, curStreak: 0 }
      playerStats[p].games++
      // 用客观 winnerTeam 判定，不受浏览者视角影响
      var onA = m.teamA.indexOf(p) !== -1
      var iWon = (onA && m.winnerTeam === 'A') || (!onA && m.winnerTeam === 'B')
      if (iWon) {
        playerStats[p].wins++
        playerStats[p].curStreak++
      } else {
        playerStats[p].curStreak = 0
      }
      playerStats[p].gamesWon += (onA ? m.setsWonA : m.setsWonB)
      if (playerStats[p].curStreak > playerStats[p].maxStreak) {
        playerStats[p].maxStreak = playerStats[p].curStreak
      }
    })
  })
  var best = null
  for (var name in playerStats) {
    var s = playerStats[name]
    if (!best || s.games > best.games || (s.games === best.games && s.wins > best.wins)) {
      best = { name: name, games: s.games, wins: s.wins, winRate: Math.round(s.wins / s.games * 100), gamesWon: s.gamesWon, maxStreak: s.maxStreak }
    }
  }
  return best
}

var LOST_LABELS = {
  unforcedError: '非受迫失误',
  doubleFault: '双误',
  returnError: '接发失误',
  ace: '被 ACE',
  serveWinner: '被发球直接得分',
  netWinner: '被网前得分',
  smashWinner: '被高压得分'
}

var WON_LABELS = {
  ace: 'ACE',
  serveWinner: '发球直接得分',
  netWinner: '网前得分',
  smashWinner: '高压得分',
  unforcedError: '对手非受迫失误',
  doubleFault: '对手双误',
  returnError: '对手接发失误'
}

/**
 * 失分归因：把每一分的成因按我方失分 / 我方得分两个视角聚合。
 * 这是用户打完球最想知道的问题——「我的分是怎么丢的」。
 * 数据来自 liveScore.perfRecords（分事件流），没有记录时返回 null 不展示。
 */
function _computePointBreakdown(matches) {
  var lostTotal = 0, wonTotal = 0
  var lostMap = {}, wonMap = {}

  matches.forEach(function(m) {
    if (!m.myTeam) return
    ;(m.perfRecords || []).forEach(function(e) {
      if (!e || !e.type) return
      var mine = e.team === m.myTeam
      var bucket = mine ? wonMap : lostMap
      bucket[e.type] = bucket[e.type] || { count: 0 }
      bucket[e.type].count++
      if (mine) wonTotal++
      else lostTotal++
    })
  })

  if (lostTotal + wonTotal === 0) return null

  var toList = function(map, labels, total) {
    return Object.keys(map).map(function(k) {
      return {
        label: labels[k] || '其他',
        count: map[k].count,
        pct: total > 0 ? Math.round(map[k].count / total * 100) : 0
      }
    }).sort(function(a, b) { return b.count - a.count })
  }

  var lost = toList(lostMap, LOST_LABELS, lostTotal)
  var won = toList(wonMap, WON_LABELS, wonTotal)

  return {
    total: lostTotal + wonTotal,
    lostTotal: lostTotal,
    wonTotal: wonTotal,
    lostTop: lost.slice(0, 3),
    wonTop: won.slice(0, 3),
    headline: lost.length ? ('已标注失分最多来自「' + lost[0].label + '」，占已标注失分 ' + lost[0].pct + '%') : ''
  }
}

function _aiInsight(matches, mvp, totalDuration) {
  var wins = matches.filter(function(m) { return m.isWin === true }).length
  var losses = matches.filter(function(m) { return m.isWin === false }).length
  return {
    headline: '已记录' + matches.length + '场对局，个人可归属结果为' + wins + '胜' + losses + '负。',
    strengths: ['比分反映本次对局结果，不等同于专项技术测评'],
    weaknesses: ['继续记录同协议训练结果，建立可比较的能力观测'],
    totalGames: matches.reduce(function(n, m) { return n + m.totalGames }, 0),
    totalWins: wins, totalLosses: losses
  }
}

Page({
  data: {
    navTopPx: 44,
    navBarHeight: 88,
    loading: true,
    today: '',
    venue: '球场',
    dateLabel: '',

    // ── 今日总览 ──
    totalMatches: 0,
    totalWins: 0,
    totalLosses: 0,
    totalGames: 0,
    totalDuration: '',
    growthScore: 0,
    growthChange: 0,

    // ── MVP ──
    mvp: null,
    pointBreakdown: null,

    // ── AI ──
    aiHeadline: '',
    aiStrengths: [],
    aiWeaknesses: [],

    // ── 比赛列表 ──
    matches: [],
    myName: ''
  },

  onLoad: function(options) {
    var d = new Date()
    var pad = function(n) { return String(n).padStart(2, '0') }
    var today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    // 支持 ?date=YYYY-MM-DD：日历选择某天时展示该日球报；缺省为今日
    var reportDate = (options && options.date) || today
    var player = getApp().globalData.player || wx.getStorageSync('playerProfile') || {}
    var menu = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : { top: 44, height: 32 }
    var navTopPx = menu.top
    var navBarHeight = menu.top + menu.height + 8
    this.setData({
      navTopPx: navTopPx,
      navBarHeight: navBarHeight,
      today: reportDate,
      dateLabel: reportDate,
      postId: (options && options.id) || '',
      myName: player.nickname || wx.getStorageSync('nickname') || ''
    })
    this.loadReport()
  },

  loadReport: async function() {
    var id = this.data.postId
    var self = this
    var myName = this.data.myName || ''
    try {
      // 获取当日球局
      var res = await wx.cloud.callFunction({ name: 'getMyActivity' })
      if (!res || !res.result) { self.setData({ loading: false }); return }

      var matches = _parseTodayMatches(res, self.data.today, myName)

      if (matches.length === 0) {
        // 兜底：尝试从单场比赛读取真实数据（刚结束时 getMyActivity 可能有延迟）
        if (id) {
          var postRes = await db.collection('posts').doc(id).get()
          var p = postRes.data
          var ls = p.liveScore || {}
          var duration = 0
          if (p.endedAt && p.gameTimestamp) duration = Math.max(0, Math.floor((p.endedAt - p.gameTimestamp) / 60000))
          else if (p.estimatedDuration) duration = p.estimatedDuration
          var teamA = ls.teamA || []
          var teamB = ls.teamB || []
          var setsWonA = 0, setsWonB = 0, totalGames = 0
          ;(ls.sets || []).forEach(function(s) {
            totalGames += (s.gamesA || 0) + (s.gamesB || 0)
            if ((s.gamesA || 0) > (s.gamesB || 0)) setsWonA++
            else if ((s.gamesB || 0) > (s.gamesA || 0)) setsWonB++
          })
          var winnerTeam = setsWonA > setsWonB ? 'A' : (setsWonB > setsWonA ? 'B' : (ls.winner || null))
          var myTeam = _detectMyTeam(teamA, teamB, myName, ls.roster)
          matches = [{
            id: id, venue: p.location || '球场',
            teamA: teamA, teamB: teamB,
            teamALabel: teamA.join('/') || '我方', teamBLabel: teamB.join('/') || '对方',
            setsWonA: setsWonA, setsWonB: setsWonB, winnerTeam: winnerTeam,
            totalGames: totalGames, duration: duration,
            isWin: myTeam && winnerTeam ? (winnerTeam === myTeam) : null,
            isNew: true
          }]
        } else {
          self.setData({ loading: false })
          return
        }
      }

      var totalWins = matches.filter(function(m) { return m.isWin }).length
      var totalLosses = matches.filter(function(m) { return m.isWin === false }).length
      var totalGames = 0, totalDuration = 0
      matches.forEach(function(m) { totalGames += m.totalGames; totalDuration += m.duration })

      var mvp = _computeMVP(matches)
      var ai = _aiInsight(matches, mvp, totalDuration)
      var pointBreakdown = _computePointBreakdown(matches)

      var growthScore = Math.min(99, 50 + totalWins * 5 + Math.floor(totalGames / 5))
      var growthChange = totalWins * 3 - totalLosses * 1

      self.setData({
        loading: false,
        venue: matches[0].venue || '球场',
        totalMatches: matches.length,
        totalWins: totalWins,
        totalLosses: totalLosses,
        totalGames: totalGames,
        totalDuration: _fmtDuration(totalDuration),
        growthScore: growthScore,
        growthChange: Math.max(0, growthChange),
        mvp: mvp,
        pointBreakdown: pointBreakdown,
        aiHeadline: ai.headline,
        aiStrengths: ai.strengths,
        aiWeaknesses: ai.weaknesses,
        matches: matches
      })
    } catch(e) {
      console.error('[report] load failed:', e)
      self.setData({ loading: false })
    }
  },

  onShareAppMessage: function() {
    var venue = this.data.venue || '球场'
    var wins = this.data.totalWins || 0
    var losses = this.data.totalLosses || 0
    var path = this.data.postId
      ? '/pages/tennis-mode/tennis-mode?id=' + this.data.postId
      : '/pages/game-report/game-report?date=' + (this.data.today || '')
    return {
      title: '🎾 ' + venue + ' 今日球报：' + wins + '胜' + losses + '负',
      path: path
    }
  },
  goBack: function() {
    var pages = getCurrentPages()
    if (pages && pages.length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pages/profile/profile' })
  },
  goTraining: function() { wx.navigateTo({ url: '/pages/training-prep/training-prep?type=free&name=' + encodeURIComponent('档案推荐训练') }) },
  goHome: function() { wx.reLaunch({ url: '/pages/profile/profile' }) },
  noop: function() {}
})
