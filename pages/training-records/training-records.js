var app = getApp()
var playerData = require('../../utils/player-data')

var WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

function daysInMonth(y, m) {
  return new Date(y, m + 1, 0).getDate()
}

function firstDayOfMonth(y, m) {
  return new Date(y, m, 1).getDay()
}

// ── 当日球报计算（与 game-report 页一致） ──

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

/** 按日期解析已结束球局（与 game-report 页同一套逻辑） */
function _parseDayMatches(activityRes, date, myName) {
  var all = (activityRes.result.created || []).concat(activityRes.result.joined || [])
  var matches = []
  all.forEach(function(m) {
    if ((m.date || '').slice(0, 10) === date && m.manuallyEnded && !m.cancelled) {
      var ls = m.liveScore || {}
      var isNew = !!(ls && ls.gameA !== undefined)
      var duration = 0
      if (m.endedAt && m.gameTimestamp) duration = Math.max(0, Math.floor((m.endedAt - m.gameTimestamp) / 60000))
      else if (m.estimatedDuration) duration = m.estimatedDuration

      if (isNew && ls.matches && ls.matches.length > 0) {
        // 多场次球局：历史场次 + 当前场次各算一场
        ;(ls.matches || []).forEach(function(mt) {
          var e = _dayEntryFrom(mt.no || 1, mt.teamA || [], mt.teamB || [], mt.sets || [], mt.tiebreak, mt.winner, m, myName, mt.roster)
          e.status = mt.status || 'completed'
          if (e.status === 'interrupted') { e.isWin = null; e.winnerTeam = null }
          e.duration = mt.startedAt && mt.endedAt ? Math.max(0, Math.round((mt.endedAt - mt.startedAt) / 60000)) : 0
          matches.push(e)
        })
        var cur = _dayEntryFrom(ls.matchNo || (ls.matches.length + 1), ls.teamA || [], ls.teamB || [],
          ls.sets || [], ls.tiebreak, ls.winner, m, myName, ls.roster)
        cur.status = ls.status || 'completed'
        if (cur.status === 'interrupted') { cur.isWin = null; cur.winnerTeam = null }
        cur.duration = ls.startedAt && ls.matchEndedAt ? Math.max(0, Math.round((ls.matchEndedAt - ls.startedAt) / 60000)) : duration
        matches.push(cur)
      } else if (isNew) {
        var e2 = _dayEntryFrom(1, ls.teamA || [], ls.teamB || [], ls.sets || [], ls.tiebreak, ls.winner, m, myName, ls.roster)
        e2.status = ls.status || 'completed'
        if (e2.status === 'interrupted') { e2.isWin = null; e2.winnerTeam = null }
        e2.duration = duration
        matches.push(e2)
      } else if (m.finalScore) {
        var setsWonA = m.finalScore.a || 0
        var setsWonB = m.finalScore.b || 0
        var winnerTeam = setsWonA > setsWonB ? 'A' : (setsWonB > setsWonA ? 'B' : null)
        matches.push({
          id: m._id,
          venue: m.location || '球场',
          teamA: [], teamB: [],
          teamALabel: '我方', teamBLabel: '对方',
          mvpPlayers: [],
          setsWonA: setsWonA, setsWonB: setsWonB,
          winnerTeam: winnerTeam,
          totalGames: setsWonA + setsWonB,
          duration: duration,
          isWin: null,
          isNew: false
        })
      }
    }
  })
  return matches
}

/** 单场 → 球报条目（多场次球局：每个场次各算一场，与 game-report 页一致） */
function _dayEntryFrom(no, teamA, teamB, sets, tiebreak, winner, m, myName, roster) {
  var setsWonA = 0, setsWonB = 0, totalGames = 0
  ;(sets || []).forEach(function(s) {
    totalGames += (s.gamesA || 0) + (s.gamesB || 0)
    if ((s.gamesA || 0) > (s.gamesB || 0)) setsWonA++
    else if ((s.gamesB || 0) > (s.gamesA || 0)) setsWonB++
  })
  var winnerTeam = setsWonA > setsWonB ? 'A' : (setsWonB > setsWonA ? 'B' : (winner || null))
  var myTeam = _detectMyTeam(teamA, teamB, myName, roster)
  var isWin = myTeam && winnerTeam ? (winnerTeam === myTeam) : null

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
    isNew: true
  }
}

/** 教练总结（与 game-report 页 _aiInsight 同一套规则） */
function _computeDayInsight(matches, mvp, totalDuration) {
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

/** MVP（只统计已接受邀请的球员） */
function _computeDayMVP(matches) {
  var playerStats = {}
  matches.forEach(function(m) {
    var allPlayers = m.mvpPlayers || m.teamA.concat(m.teamB)
    allPlayers.forEach(function(p) {
      if (!p) return
      if (!playerStats[p]) playerStats[p] = { games: 0, wins: 0, gamesWon: 0, maxStreak: 0, curStreak: 0 }
      playerStats[p].games++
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

Page({
  data: {
    weekdays: WEEKDAYS,
    monthTitle: '',
    calCells: [],
    selectedDay: 0,
    selectedDateTitle: '',
    selectedSessions: [],
    dayReport: null,   // 当日球报（点击被点亮日期后内嵌显示）
    monthTrainDays: 0,
    monthTotalMins: 0,
    isCurrentMonth: true,
    loading: true,
    recordsError: '',
  },

  _year: 0,
  _month: 0,
  _dayMap: {},   // date string → [{ location, time, partners, duration }]
  _workoutMap: {},

  onLoad: function() {
    var now = new Date()
    this._year = now.getFullYear()
    this._month = now.getMonth()
    this._firstShow = true
    this._fetchAndBuild()
  },

  onShow: function() {
    // 首次显示时 onLoad 已加载，跳过；之后返回页面才刷新
    if (this._firstShow) { this._firstShow = false; return }
    this._fetchAndBuild()
  },

  _fetchAndBuild: async function() {
    this.setData({ loading: true, recordsError: '', dayReport: null })
    this._matchResults = []
    try {
      // 1. 球局记录
      var res = await wx.cloud.callFunction({ name: 'getMyActivity' })
      var result = (res && res.result) || {}
      var created = result.created || []
      var joined = result.joined || []
      var allRaw = created.concat(joined)

      var nickname = (app.globalData.player && app.globalData.player.nickname) || ''
      var dayMap = {}

      // 球局记录 → dayMap
      allRaw.forEach(function(p) {
        if (p.cancelled || !p.manuallyEnded) return
        if (!p.date) return
        if (!dayMap[p.date]) dayMap[p.date] = []
        var partners = (p.joiners || []).filter(function(j) { return j !== nickname })
        var mins = (p.manuallyEnded && p.endedAt && p.gameTimestamp)
          ? Math.max(0, Math.floor((p.endedAt - p.gameTimestamp) / 60000))
          : (p.estimatedDuration || 120)
        dayMap[p.date].push({
          type: 'game',
          postId: p._id,
          location: p.location || '未填写场地',
          time: p.time || '',
          partners: partners.length > 0 ? partners.join('、') : '独自练球',
          durationText: mins >= 60
            ? Math.floor(mins / 60) + 'h' + (mins % 60 > 0 ? mins % 60 + 'm' : '')
            : mins + 'm',
          matchType: p.matchType || 'singles',
          cancelled: !!p.cancelled,
        })
      })

      // 2. 训练记录（scoreSnapshots + swingHistory）
      try {
        var playerRes = await wx.cloud.callFunction({ name: 'getPlayer' })
        var player = (playerRes && playerRes.result && playerRes.result.player) || {}
        var workoutRes = await wx.cloud.callFunction({ name: 'getWorkoutHistory', data: { limit: 100 } })
        var workouts = (workoutRes && workoutRes.result && workoutRes.result.workouts) || []
        var sessionResponse = await wx.cloud.callFunction({ name: 'playerData', data: { action: 'sessions' } })
        if (!sessionResponse.result || sessionResponse.result.error) throw new Error(sessionResponse.result && sessionResponse.result.error || '训练记录加载失败')
        var matchResponse = await playerData.request('matches')
        this._matchResults = matchResponse.matches || []
        var updatedPostIds = {}
        this._matchResults.forEach(function(m) { updatedPostIds[m.postId] = true })
        Object.keys(dayMap).forEach(function(ds) {
          dayMap[ds] = dayMap[ds].filter(function(row) { return row.type !== 'game' || !updatedPostIds[row.postId] })
        })
        this._matchResults.forEach(function(m) {
          var ds = new Date(m.occurredAt + 8 * 3600000).toISOString().slice(0, 10)
          if (!dayMap[ds]) dayMap[ds] = []
          dayMap[ds].push({ type: 'game', postId: m.postId, location: '已记录比赛', durationText: m.durationSec == null ? '未记录时长' : _fmtDuration(Math.round(m.durationSec / 60)), matchType: m.format })
        })
        var sessions = sessionResponse.result.sessions || []
        var hiddenLegacyIds = {}
        ;(sessionResponse.result.voidedSessionIds || []).forEach(function(id) { hiddenLegacyIds[id] = true })
        var sessionIds = {}
        sessions.forEach(function(s) {
          sessionIds[s.sessionId] = true
          var ds = new Date(s.occurredAt + 8 * 3600000).toISOString().slice(0, 10)
          if (!dayMap[ds]) dayMap[ds] = []
          dayMap[ds].push({ type: 'training', sessionId: s.sessionId, revision: s.revision, trainingName: s.trainingName, elapsedText: _fmtDuration(Math.round(s.durationSec / 60)), swingCount: s.swingCount == null ? '--' : s.swingCount, sessionScore: null, hitRate: '--', calories: '--' })
        })
        workouts = workouts.filter(function(w) { return !w.sessionId || !sessionIds[w.sessionId] })

        var workoutMap = {}
        workouts.forEach(function(w) {
          var date = new Date(w.startedAt || w.endedAt || 0)
          if (!date.getTime()) return
          var ds = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
          if (!workoutMap[ds]) workoutMap[ds] = []
          var metrics = w.metrics || {}
          var hr = metrics.heartRate || {}
          workoutMap[ds].push({
            type: 'workout',
            workoutId: w._id || (ds + '-' + workoutMap[ds].length),
            source: w.source || 'health',
            durationText: _fmtDuration(Math.max(0, Math.round((w.durationSec || 0) / 60))),
            heartRateText: hr.avg ? '平均心率 ' + hr.avg + ' bpm' : '心率未记录',
            caloriesText: metrics.caloriesKcal != null ? Math.round(metrics.caloriesKcal) + ' kcal' : '消耗未记录',
            distanceText: metrics.distanceMeters != null ? (metrics.distanceMeters >= 1000 ? (metrics.distanceMeters / 1000).toFixed(1) + ' km' : Math.round(metrics.distanceMeters) + ' m') : '距离未记录',
          })
        })
        this._workoutMap = workoutMap

        // scoreSnapshots → dayMap
        var snapshots = player.scoreSnapshots || []
        snapshots.forEach(function(s) {
          if (s.sessionId && (sessionIds[s.sessionId] || hiddenLegacyIds[s.sessionId])) return
          if (!s.date) return
          if (!dayMap[s.date]) dayMap[s.date] = []
          var sd = s.sessionData || {}
          dayMap[s.date].push({
            type: 'training',
            trainingName: sd.trainingName || '训练',
            elapsedText: sd.elapsedText || '00:00',
            swingCount: sd.swingCount || 0,
            hitRate: sd.hitRate || 0,
            calories: sd.calories || 0,
            sessionScore: s.sessionScore || 0,
            overallScore: s.overallScore || 0,
          })
        })

        // swingHistory → dayMap（按天合并）
        var swingHistory = player.swingHistory || []
        var swingByDay = {}
        swingHistory.forEach(function(e) {
          var ts = e.ts || 0
          if (!ts) return
          var d = new Date(ts)
          var ds = d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0')
          if (!swingByDay[ds]) swingByDay[ds] = { fh: 0, bh: 0, sv: 0, vl: 0, count: 0 }
          swingByDay[ds].fh += e.fh || 0
          swingByDay[ds].bh += e.bh || 0
          swingByDay[ds].sv += e.sv || 0
          swingByDay[ds].vl += e.vl || 0
          swingByDay[ds].count++
        })
        Object.keys(swingByDay).forEach(function(ds) {
          if (!dayMap[ds]) dayMap[ds] = []
          var sw = swingByDay[ds]
          var total = sw.fh + sw.bh + sw.sv + sw.vl
          dayMap[ds].push({
            type: 'swing',
            fh: sw.fh, bh: sw.bh, sv: sw.sv, vl: sw.vl,
            total: total,
            sessions: sw.count,
          })
        })
      } catch (e) {
        this.setData({ recordsError: '部分记录加载失败，请返回重试：' + (e.message || '服务暂不可用') })
        console.error('[training-records] getPlayer failed:', e)
      }

      // 按时间排序每天内的条目（训练在前，球局在后）
      Object.keys(dayMap).forEach(function(ds) {
        dayMap[ds].sort(function(a, b) {
          var order = { training: 0, swing: 1, game: 2 }
          return (order[a.type] || 2) - (order[b.type] || 2)
        })
      })
      Object.keys(this._workoutMap).forEach(function(ds) {
        if (!dayMap[ds]) dayMap[ds] = []
        dayMap[ds] = dayMap[ds].concat(this._workoutMap[ds])
      }, this)
      Object.keys(dayMap).forEach(function(ds) {
        dayMap[ds].sort(function(a, b) {
          var order = { training: 0, workout: 1, swing: 2, game: 3 }
          return (order[a.type] || 3) - (order[b.type] || 3)
        })
      })

      this._dayMap = dayMap
      this._buildCalendar()
    } catch(e) {
      this.setData({ loading: false })
    }
  },

  _buildCalendar: function() {
    var y = this._year
    var m = this._month
    var now = new Date()
    var isCurrentMonth = (y === now.getFullYear() && m === now.getMonth())
    var totalDays = daysInMonth(y, m)
    var firstDay = firstDayOfMonth(y, m)
    var cells = []
    var pad = function(n) { return String(n).padStart(2, '0') }

    for (var i = 0; i < firstDay; i++) {
      cells.push({ empty: true })
    }

    var trainDays = 0, totalMins = 0

    for (var d = 1; d <= totalDays; d++) {
      var ds = y + '-' + pad(m + 1) + '-' + pad(d)
      var hasTrain = !!(this._dayMap[ds] && this._dayMap[ds].length > 0)
      var isToday = isCurrentMonth && d === now.getDate()
      cells.push({ day: d, date: ds, hasTrain: hasTrain, isToday: isToday, isSelected: false })
      if (hasTrain) {
        trainDays++
      }
    }

    this.setData({
      monthTitle: y + ' 年 ' + (m + 1) + ' 月',
      calCells: cells,
      isCurrentMonth: isCurrentMonth,
      selectedDay: 0,
      selectedSessions: [],
      selectedDateTitle: '',
      monthTrainDays: trainDays,
      monthTotalMins: totalMins,
      loading: false,
    })
  },

  selectDay: async function(e) {
    var idx = e.currentTarget.dataset.idx
    var cells = this.data.calCells
    var cell = cells[idx]
    if (!cell || cell.empty || !cell.hasTrain) return

    // 点击被点亮的日期 → 日历下方内嵌该日球报（内容与球局结束后的今日球报一致）
    var self = this
    wx.showLoading({ title: '加载中...' })
    try {
      var res = await wx.cloud.callFunction({ name: 'getMyActivity' })
      var myName = (app.globalData.player && app.globalData.player.nickname) || wx.getStorageSync('nickname') || ''
      var savedMatches = this._matchResults || []
      var savedPostIds = {}
      savedMatches.forEach(function(m) { savedPostIds[m.postId] = true })
      var source = { result: { created: (res.result.created || []).filter(function(p) { return !savedPostIds[p._id] }), joined: (res.result.joined || []).filter(function(p) { return !savedPostIds[p._id] }) } }
      var matches = _parseDayMatches(source, cell.date, myName)
      savedMatches.filter(function(m) { return new Date(m.occurredAt + 8 * 3600000).toISOString().slice(0, 10) === cell.date }).forEach(function(m) {
        var setsWonA = 0, setsWonB = 0, totalGames = 0
        ;(m.sets || []).forEach(function(s) { totalGames += (s.gamesA || 0) + (s.gamesB || 0); if (s.gamesA > s.gamesB) setsWonA++; else if (s.gamesB > s.gamesA) setsWonB++ })
        matches.push({ id: m.matchId, teamA: m.teamA || [], teamB: m.teamB || [], teamALabel: (m.teamA || []).join('/') || 'A队', teamBLabel: (m.teamB || []).join('/') || 'B队', mvpPlayers: [], venue: '已记录比赛', setsWonA: setsWonA, setsWonB: setsWonB, totalGames: totalGames, duration: m.durationSec == null ? 0 : Math.round(m.durationSec / 60), winnerTeam: m.status === 'completed' ? m.winner : null, myTeam: m.myTeam, isWin: m.status === 'completed' && m.myTeam && m.winner ? m.myTeam === m.winner : null, status: m.status })
      })
      var totalWins = 0, totalLosses = 0, totalGames = 0, totalMins = 0
      matches.forEach(function(m) {
        if (m.isWin) totalWins++
        else if (m.isWin === false) totalLosses++
        totalGames += m.totalGames
        totalMins += m.duration
      })
      wx.hideLoading()
      var mvp = _computeDayMVP(matches)
      var insight = _computeDayInsight(matches, mvp, totalMins)
      var growthScore = Math.min(99, 50 + totalWins * 5 + Math.floor(totalGames / 5))
      var growthChange = Math.max(0, totalWins * 3 - totalLosses * 1)
      var dayWorkouts = (this._workoutMap[cell.date] || []).slice()
      this.setData({
        dayReport: {
          dateTitle: (this._month + 1) + '月' + cell.day + '日',
          matches: matches,
          totalWins: totalWins,
          totalLosses: totalLosses,
          totalGames: totalGames,
          totalDuration: _fmtDuration(totalMins),
          mvp: mvp,
          aiHeadline: insight.headline,
          aiStrengths: insight.strengths,
          aiWeaknesses: insight.weaknesses,
          growthScore: growthScore,
          growthChange: growthChange,
          workouts: dayWorkouts,
          trainings: (this._dayMap[cell.date] || []).filter(function(row) { return row.type === 'training' }),
        }
      })
    } catch(e) {
      wx.hideLoading()
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  voidSession: function(e) {
    var self = this
    var sessionId = e.currentTarget.dataset.sessionId
    var revision = Number(e.currentTarget.dataset.revision)
    if (!sessionId) return
    wx.showModal({ title: '作废这次训练', content: '作废后将从训练统计与档案依据中撤回，原记录保留审计状态。', confirmText: '作废', success: async function(result) {
      if (!result.confirm) return
      try {
        await playerData.request('voidTraining', { sessionId: sessionId, revision: revision })
        app.globalData.activityStale = true
        self.setData({ dayReport: null })
        await self._fetchAndBuild()
        wx.showToast({ title: '记录已作废', icon: 'none' })
      } catch (error) { wx.showToast({ title: error.message, icon: 'none' }) }
    } })
  },

  prevMonth: function() {
    if (this._month === 0) {
      this._year--; this._month = 11
    } else {
      this._month--
    }
    this._buildCalendar()
  },

  nextMonth: function() {
    var now = new Date()
    if (this._year === now.getFullYear() && this._month === now.getMonth()) return
    if (this._month === 11) {
      this._year++; this._month = 0
    } else {
      this._month++
    }
    this._buildCalendar()
  },
})
