var db = wx.cloud.database()

// ── 计分引擎：纯函数模块，已抽取至 utils/scoring.js（可独立单测）──
var S = require('../../utils/scoring.js')
var POINTS = S.POINTS
var PERF_TYPE_LABELS = S.PERF_TYPE_LABELS
var TEAM_PLACEHOLDERS = S.TEAM_PLACEHOLDERS
var _otherTeam = S.otherTeam
var _getServerPlayerName = S.getServerPlayerName
var _buildSetOverview = S.buildSetOverview
var _agoLabel = S.agoLabel
var _formatDuration = S.formatDuration
var _pushHistory = S.pushHistory
var _rotateServerIdx = S.rotateServerIdx
var _serverGlobalIdx = S.serverGlobalIdx
var _teamOfPlayer = S.teamOfPlayer
var _perfWinner = S.perfWinner
var _perfPlayerName = S.perfPlayerName
var _perfMomentLine1 = S.perfMomentLine1
var _buildServerPlayers = S.buildServerPlayers
var _emptySlot = S.emptySlot
var _buildRosterDisplay = S.buildRosterDisplay
var _cleanTeamLabel = S.cleanTeamLabel
var _buildMatchupLabels = S.buildMatchupLabels
var _isMatchStarted = S.isMatchStarted
var _buildFeedPlayers = S.buildFeedPlayers
var _buildPerfPlayers = S.buildPerfPlayers
var _computePerfCounts = S.computePerfCounts
var _computePerfStats = S.computePerfStats
var _buildPointEvent = S.buildPointEvent
var tennisAddPoint = S.addPoint
var tennisUndoPoint = S.undoPoint
var initLiveScore = S.initLiveScore
var isNewFormat = S.isNewFormat
var deriveStats = S.deriveStats

/** 按昵称模糊搜索 players（复用 post.js onSlotSearch 模式），排除自己 */
function _searchPlayers(keyword, myOpenid) {
  if (!keyword) return Promise.resolve([])
  return db.collection('players')
    .where({ nickname: db.RegExp({ regexp: keyword, options: 'i' }) })
    .limit(6)
    .get()
    .then(function(res) {
      return (res.data || []).filter(function(p) {
        return p._openid !== myOpenid && p._id !== myOpenid
      }).map(function(p) {
        return { nickname: p.nickname || '', openid: p._openid || p._id || '' }
      })
    })
    .catch(function() { return [] })
}
// ── Page ──

Page({
  data: {
    post: null,
    postId: '',
    elapsedLabel: '0 分钟',
    syncStatus: 'synced',

    // ── 新计分 ──
    ls: null,               // 完整的 liveScore 对象
    isNewScore: false,      // 是否为新格式
    isLegacy: false,        // 是否为旧格式（显示旧UI）
    scoreDisplayA: '0',     // 当前分显示 (15/30/40/AD 或抢七数字)
    scoreDisplayB: '0',
    gamesDisplayA: 0,
    gamesDisplayB: 0,
    setsWonA: 0,            // 已赢盘数
    setsWonB: 0,
    setScoresDisplay: [],   // 已完成盘显示
    serverLabel: '',        // 发球方标签
    teamALabel: '甲方',
    teamBLabel: '乙方',
    teamAPlayers: '',
    teamBPlayers: '',
    isTiebreak: false,
    tiebreakLabel: '',
    serverIsDoubles: false,
    gameNumDisplay: 1,
    setOverview: [],
    teamAPlayersArr: [],
    teamBPlayersArr: [],

    // ── 球员表现记录 ──
    perfStats: [],          // 各球员得失分统计
    perfCounts: {},         // 各判定类型已记录次数 { ace: n, ... }
    perfSelType: null,      // 当前选中的接发/回合类型（展开球员选择）
    perfPlayerQuestion: '', // 球员选择区提示：谁出现失误？/ 谁得分？
    perfPlayers: [],        // 球员选择项 [{ idx, name }]
    claimableSlots: [],     // 可供分享进入的好友一键认领的手输席位 [{ idx, name }]

    // ── 球队配置 Sheet ──
    showTeamSetup: false,
    setupForMatch: false,   // 实况计分中重开对阵设置（保存时保留比分只重排球员）
    setupReferee: null,     // 裁判员定义 { name, openid }（默认创建者）
    setupRefereeInitial: '',  // 当前裁判头像首字符
    setupRefereeColor: '#2BB673', // 当前裁判头像色
    refereePicking: false,  // 是否处于移交裁判权选择中
    setupRule: 'quick',     // 比赛规则：quick 快速比赛（默认）| standard 标准比赛
    setupServerKey: 'A0',   // 本场发球员槽位键（如 A0/A1/B0/B1）
    setupServerPlayers: [], // 发球员候选 [{ key, team, idx, name }]（来自对阵球员）
    setupFormat: 'singles',
    setupLocation: '',
    setupJoiners: [],
    // 本场人员（球局人员）chips：[{ name, openid, assigned }] — 点击分配到对阵双方
    setupJoinersArr: [],
    // 槽位状态：[{ key:'A0'|..., team, name, openid, source:'joined'|'search'|'manual'|'typing', searchOpen, searchResults }]
    setupSlots: [],

    // ── 旧计分（兼容）──
    canControl: false,
    scoreA: 0,
    scoreB: 0,
    currentSet: 1,
    tiebreak: false,
    setScores: [],
    canNextSet: false,

    // ── 规则说明 ──
    showRulesSheet: false,

    // ── 下一场配置 ──
    setupNextMatch: false,  // 下一场模式：确认时重置比分开启新一场

    // ── 共用 ──
    moments: [],
    feedTab: 'events',   // 'events' 本场事件 | 'players' 本场球员
    showInput: false,
    inputText: '',
    myName: '',
    joinersLabel: '',
    statusBarHeight: 20,
    uploading: false,
    matchOver: false,
    isCreator: false,
    contractTags: []
  },

  _buildContractTags: function(post) {
    if (!post) return []
    var tags = []
    var INTENT_LABELS = { rally: '稳定对拉', drill: '专项练球', match: '计分对抗', doubles_rot: '双打轮转' }
    var LEVEL_LABELS = { any: '水平不限', beginner: '2.0-2.5', intermediate: '3.0-3.5', advanced: '4.0+' }
    var intentText = post.intentLabel || INTENT_LABELS[post.intent] || ''
    if (intentText) tags.push(intentText)
    if (post.level && LEVEL_LABELS[post.level]) tags.push(LEVEL_LABELS[post.level])
    var totalFee = (Number(post.courtFee) || 0) + (Number(post.ballFee) || 0)
    if (totalFee > 0) {
      var people = Math.max(1, Number(post.joined) || Number(post.need) || 4)
      var per = Math.round((totalFee / people) * 10) / 10
      tags.push('预计AA ¥' + per)
    }
    if (Number.isFinite(Number(post.freeCancelHours))) {
      tags.push('赛前' + Number(post.freeCancelHours) + 'h免费退')
    }
    return tags
  },

  /** 分享卡片：带当前比分或球局契约，落地球局页 */
  onShareAppMessage: function() {
    var post = this.data.post || {}
    var ls = this.data.ls || {}
    var title = (post.location || '网球局')
    if (this.data.isNewScore && this.data.matchStarted) {
      if (ls.matchOver) {
        title += ' · 已结束'
      } else if (ls.tiebreak) {
        title += ' · 抢七 ' + (ls.tiebreakA || 0) + ':' + (ls.tiebreakB || 0)
      } else {
        title += ' · 比分 ' + (ls.gameA || '0') + ':' + (ls.gameB || '0')
      }
    } else {
      var parts = []
      if (post.intentLabel) parts.push(post.intentLabel)
      var totalFee = (Number(post.courtFee) || 0) + (Number(post.ballFee) || 0)
      if (totalFee > 0) {
        var people = Math.max(1, Number(post.need) || 4)
        parts.push('AA约¥' + (Math.round((totalFee / people) * 10) / 10))
      }
      title += parts.length > 0 ? (' · ' + parts.join(' · ') + ' · 约你一起打') : ' · 约你一起打'
    }
    return { title: title, path: '/pages/tennis-mode/tennis-mode?id=' + this.postId }
  },

  /** 已加入的非发起人：开赛前退出球局（带退坑线透明提醒） */
  leavePost: function() {
    var self = this
    var post = this.data.post || {}
    if (this.data.isCreator) {
      wx.showToast({ title: '发起人请在球局设置取消', icon: 'none' })
      return
    }
    var freeH = Number.isFinite(Number(post.freeCancelHours)) ? Number(post.freeCancelHours) : 6
    var gameTs = Number(post.gameTimestamp)
    var hoursLeft = Number.isFinite(gameTs) ? (gameTs - Date.now()) / 3600000 : null
    var willBeLate = !post.weatherCancelled && hoursLeft !== null && hoursLeft >= -2 && hoursLeft < freeH
    var content = willBeLate
      ? ('距离开赛不足 ' + freeH + ' 小时，现在退出将记入你的近90天临阵退坑记录，确认退出？')
      : ('当前处于开赛前 ' + freeH + ' 小时免费退坑期，退出不影响守约记录。')

    wx.showModal({
      title: '退出球局',
      content: content,
      confirmText: '确认退出',
      cancelText: '再想想',
      confirmColor: willBeLate ? '#FF6B6B' : '#B2FF33',
      success: function(res) {
        if (!res.confirm) return
        wx.showLoading({ title: '退出中...' })
        wx.cloud.callFunction({
          name: 'cancelJoin',
          data: { postId: self.postId, nickname: self.data.myName || '' }
        }).then(function(r) {
          wx.hideLoading()
          var ret = r && r.result
          if (ret && ret.error) {
            wx.showToast({ title: ret.error, icon: 'none' })
            return
          }
          var tip = ret && ret.isLate ? '已退出（已记入临阵退坑）' : '已退出球局'
          wx.showToast({ title: tip, icon: 'none' })
          getApp().globalData.activityStale = true
          self.loadPost()
        }).catch(function() {
          wx.hideLoading()
          wx.showToast({ title: '退出失败，请重试', icon: 'none' })
        })
      }
    })
  },

  /** 未加入球局的用户：加入（席位不设上限） */
  joinPost: function() {
    var self = this
    var myName = (this.data.myName || '').trim()
    if (!myName) {
      wx.showToast({ title: '请先设置昵称', icon: 'none' })
      return
    }
    wx.showLoading({ title: '加入中...' })
    wx.cloud.callFunction({
      name: 'joinPost',
      data: { postId: this.postId, nickname: myName }
    }).then(function(res) {
      wx.hideLoading()
      var r = res && res.result
      if (r && r.error) {
        wx.showToast({ title: r.error, icon: 'none' })
        return
      }
      wx.showToast({ title: '已加入 🎾', icon: 'none' })
      self.loadPost()
      self.loadMoments()
    }).catch(function() {
      wx.hideLoading()
      wx.showToast({ title: '加入失败，请重试', icon: 'none' })
    })
  },

  onLoad: function(options) {
    var info = wx.getWindowInfo()
    this.postId = options.id
    this._unloaded = false  // 守卫：防止销毁后异步回调触发 setData → __subPageFrameEndTime__ of null
    // 昵称优先取全局 player，其次 playerProfile 缓存，最后兼容旧的 nickname 键
    var player = getApp().globalData.player || wx.getStorageSync('playerProfile') || {}
    this.setData({
      statusBarHeight: info.statusBarHeight,
      myName: player.nickname || wx.getStorageSync('nickname') || '球友'
    })
    this.loadPost()
    this.loadMoments()
  },

  /** 已卸载/隐藏的页面安全 setData，避开微信内部 sub-page frame 抛 null 异常 */
  _safeSetData: function(data) {
    if (this._unloaded) return
    if (!this.setData) return
    try { this.setData(data) } catch (e) { /* page frame 已销毁，忽略 */ }
  },

  onShow: function() {
    this._unloaded = false  // 重新进入前台时复位
    this.startTimer()
    this.startMomentRefresh()
    this.startScorePoll()
  },

  onHide: function() {
    this._unloaded = true   // 切后台也置位，防止后台仍跑的 await 回调
    this.stopTimer()
    this.stopMomentRefresh()
    this.stopScorePoll()
  },

  onUnload: function() {
    this._unloaded = true
    this.stopTimer()
    this.stopMomentRefresh()
    this.stopScorePoll()
  },

  /** 切换本场事件 / 本场球员 tab */
  switchFeedTab: function(e) {
    this.setData({ feedTab: e.currentTarget.dataset.tab })
  },

  /**
   * 未开赛默认「本场球员」tab，开赛（首分）后切回「本场事件」tab。
   * 仅首次加载或状态跃迁时调整，不覆盖用户手动切换。
   */
  _computeFeedTab: function(nowStarted) {
    var oldStarted = this.data.matchStarted
    if (oldStarted === undefined || oldStarted !== nowStarted) {
      return nowStarted ? 'events' : 'players'
    }
    return this.data.feedTab
  },

  /** 球场位置导航（沿用球局详情页 openNavigation） */
  openNavigation: function() {
    var post = this.data.post
    if (!post || !post.locationLat || !post.locationLng) return
    wx.openLocation({
      latitude: post.locationLat,
      longitude: post.locationLng,
      name: post.location || '',
      address: post.locationAddress || post.location || '',
      scale: 16
    })
  },

  // ── Data Loading ──

  loadPost: async function() {
    var self = this
    if (self._unloaded) return
    try {
      var results = await Promise.all([
        db.collection('posts').doc(this.postId).get(),
        wx.cloud.callFunction({ name: 'getOpenId' }).catch(function() { return null })
      ])
      if (self._unloaded) return
      var p = results[0].data
      var openIdRes = results[1]
      var myOpenId = openIdRes && openIdRes.result && openIdRes.result.openid

      var joiners = p.joiners || []
      var joinerOpenids = p.joinerOpenids || []
      var cachedOpenId = wx.getStorageSync('myOpenId') || ''
      var effectiveOpenId = myOpenId || cachedOpenId
      this.myOpenid = effectiveOpenId || ''
      var canControl = false
      if (effectiveOpenId) {
        canControl = p._openid === effectiveOpenId || joinerOpenids.indexOf(effectiveOpenId) !== -1
      }
      if (!canControl) {
        var myName = self.data.myName
        canControl = !!(myName && joiners.indexOf(myName) !== -1)
      }

      var post = getApp().processPost(p)
      var isCreator = Boolean(effectiveOpenId && p._openid === effectiveOpenId)
      var contractTags = self._buildContractTags(p)
      self._safeSetData({ isCreator: isCreator, contractTags: contractTags })
      var joinersLabel = joiners.slice(0, 4).join(' · ')
      var liveScore = p.liveScore || {}

      if (isNewFormat(liveScore)) {
        // ── 新格式 ──
        self._applyNewScore(liveScore, joiners, post, joinersLabel, canControl, self._computeCanEdit(liveScore, post))
      } else if (liveScore.a !== undefined || liveScore.b !== undefined) {
        // ── 旧格式（兼容显示）──
        self._applyLegacyScore(liveScore, joiners, post, joinersLabel, canControl)
      } else {
        // ── 无 liveScore → 新比赛，弹出球队配置 ──
        // 裁判尚未定义，编辑权 = 创建者（默认裁判）
        var setupCanEdit = self._computeCanEdit(null, post)
        self._safeSetData({
          post: post,
          joinersLabel: joinersLabel,
          canControl: canControl,
          canEdit: setupCanEdit,
          isNewScore: false,
          isLegacy: false
        })
        if (setupCanEdit) {
          self._showTeamSetup(joiners, p.matchType)
        }
      }
    } catch(e) {
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  /** 计分编辑权限守卫：无权时 toast 反馈原因 */
  _requireEdit: function() {
    if (this.data.canEdit) return true
    wx.showToast({ title: '仅创建者与裁判可编辑计分', icon: 'none' })
    return false
  },

  /** 计分可编辑权限：仅创建者与当前裁判员 */
  _computeCanEdit: function(ls, post) {
    var myOpenid = this.myOpenid || ''
    var myName = this.data.myName || ''
    var isCreator = !!(myOpenid && post && post._openid === myOpenid) ||
      !!(post && post.creatorNickname && post.creatorNickname === myName)
    var ref = (ls && ls.referee) || {}
    // 裁判必须按 openid 精确匹配：昵称可被任意修改，名字兜底会被同名冒名
    // （手动输入/无身份的球员无法被授予裁判编辑权，仅创建者可编辑）
    var isReferee = !!(ref.openid && ref.openid === myOpenid)
    return isCreator || isReferee
  },

  /** 应用新格式 liveScore */
  _applyNewScore: function(ls, joiners, post, joinersLabel, canControl, canEdit) {
    var setsWonA = ls.sets.filter(function(s) { return s.gamesA > s.gamesB }).length
    var setsWonB = ls.sets.filter(function(s) { return s.gamesB > s.gamesA }).length

    var scoreA, scoreB
    if (ls.tiebreak) {
      scoreA = String(ls.tiebreakA)
      scoreB = String(ls.tiebreakB)
    } else {
      scoreA = ls.gameA
      scoreB = ls.gameB
    }

    var setScoresDisplay = ls.sets.map(function(s, i) {
      return { label: '第' + (i + 1) + '盘', gamesA: s.gamesA, gamesB: s.gamesB, tiebreak: s.tiebreak }
    })

    var serverLabel = _getServerPlayerName(ls)
    var setOverview = _buildSetOverview(ls)
    var gameNumDisplay = ls.gamesA + ls.gamesB + 1
    var rosterDisplay = _buildRosterDisplay(ls)

    this._safeSetData({
      ls: ls,
      isNewScore: true,
      isLegacy: false,
      canControl: canControl,
      canEdit: !!canEdit,
      post: post,
      joinersLabel: joinersLabel,
      matchStarted: _isMatchStarted(ls),
      feedTab: this._computeFeedTab(_isMatchStarted(ls)),
      scoreDisplayA: scoreA,
      scoreDisplayB: scoreB,
      gamesDisplayA: ls.gamesA,
      gamesDisplayB: ls.gamesB,
      setsWonA: setsWonA,
      setsWonB: setsWonB,
      setScoresDisplay: setScoresDisplay,
      setOverview: setOverview,
      gameNumDisplay: gameNumDisplay,
      serverLabel: serverLabel,
      serverIsDoubles: ls.format === 'doubles',
      teamALabel: ls.teamA.join('/'),
      teamBLabel: ls.teamB.join('/'),
      teamAPlayersArr: rosterDisplay.A,
      teamBPlayersArr: rosterDisplay.B,
      feedPlayers: _buildFeedPlayers(post),
      matchupALabel: _buildMatchupLabels(ls, _buildFeedPlayers(post).map(function(p) { return p.name })).a,
      matchupBLabel: _buildMatchupLabels(ls, _buildFeedPlayers(post).map(function(p) { return p.name })).b,
      isTiebreak: ls.tiebreak,
      tiebreakLabel: ls.tiebreak ? '抢七' : '',
      matchOver: ls.matchOver,
      perfStats: _computePerfStats(ls),
      perfCounts: _computePerfCounts(ls),
      perfPlayers: _buildPerfPlayers(ls),
      claimableSlots: this._computeClaimableSlots(ls)
    })
  },

  /** 应用旧格式 liveScore（兼容） */
  _applyLegacyScore: function(ls, joiners, post, joinersLabel, canControl) {
    var setScores = ls.sets || []
    var teamALabel = joiners[0] || '球队A'
    var teamBLabel = joiners.length > 1 ? joiners.slice(1).join('/') : '球队B'

    this.setData({
      isNewScore: false,
      isLegacy: true,
      post: post,
      joinersLabel: joinersLabel,
      canControl: canControl,
      teamALabel: teamALabel,
      teamBLabel: teamBLabel,
      scoreA: ls.a || 0,
      scoreB: ls.b || 0,
      currentSet: ls.set || 1,
      tiebreak: !!ls.tiebreak,
      setScores: setScores,
      canNextSet: Math.max(ls.a || 0, ls.b || 0) >= 6
    })
  },

  /** 弹出球队配置 Sheet（槽位化：搜索邀请 + 手动输入兜底，预填球局球场与队员） */
  _showTeamSetup: function(joiners, matchType) {
    var format = matchType === 'singles' ? 'singles' : 'doubles'
    var post = this.data.post
    var joinerOpenids = (post && post.joinerOpenids) || []
    var keys = ['A0', 'A1', 'B0', 'B1']
    var teams = ['A', 'A', 'B', 'B']
    var slots = []
    for (var i = 0; i < 4; i++) {
      slots.push(_emptySlot(teams[i], keys[i]))
    }
    // 球局队员位置映射（joiners 与 joinerOpenids 索引平行，已在局 → 已加入）：
    // 按人数分配到两方，避免两人都落在同一方，且不超出对阵形势的可见槽位：
    // 1v1：1人 → A0；2人 → A0,B0（一边一个，上限 2）
    // 2v2：1人 → A0；2人 → A0,B0；3人 → A0,A1,B0；4人 → A0,A1,B0,B1（维持原 2v2 约定）
    var slotOrder = format === 'singles'
      ? { 1: [0], 2: [0, 2] }
      : { 1: [0], 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] }
    var slotCap = format === 'singles' ? 2 : 4
    var slotIndexFor = slotOrder[Math.min(joiners.length, slotCap)] || [0, 2]
    var assignedNames = {}
    for (var j = 0; j < slotIndexFor.length && j < joiners.length; j++) {
      var s = slots[slotIndexFor[j]]
      s.name = joiners[j]
      s.openid = joinerOpenids[j] || ''
      s.source = 'joined'
      assignedNames[joiners[j]] = true
    }

    // 本场人员 chips（球局已加入人员，可点击分配到对阵双方）
    var joinersArr = []
    joiners.forEach(function(n, i) {
      if (n === null || n === undefined) return
      var jn = String(n).trim()
      if (!jn) return
      joinersArr.push({ name: jn, openid: joinerOpenids[i] || '', assigned: !!assignedNames[jn] })
    })

    // 裁判员默认创建者（joiners[0]）：joinerOpenids 缺失时兜底当前用户 openid
    var referee = null
    if (joiners[0]) {
      referee = { name: joiners[0], openid: joinerOpenids[0] || this.myOpenid || '' }
    }

    this.setData({
      showTeamSetup: true,
      setupForMatch: false,
      setupReferee: referee,
      setupRefereeInitial: referee ? referee.name.slice(0, 1) : '?',
      setupRefereeColor: referee ? this._refereeColor(referee.name) : '#2BB673',
      setupRule: 'quick',
      setupServerKey: 'A0',
      setupServerPlayers: _buildServerPlayers(slots),
      setupFormat: format,
      // 预填球局球场（快速比赛等占位值原样带入，可改）
      setupLocation: (post && post.location) || '',
      setupJoiners: joiners,
      setupJoinersArr: joinersArr,
      setupSlots: slots
    })
  },

  /** 裁判头像颜色（按名字） */
  _refereeColor: function(name) {
    var colors = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B', '#FD79A8']
    return colors[(name.charCodeAt(name.length - 1) || 0) % colors.length]
  },

  /** 设置当前裁判（含展示字段），并收起移交选择 */
  _setSetupReferee: function(ref) {
    var colors = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B', '#FD79A8']
    var name = (ref && ref.name) || ''
    var color = colors[(name.charCodeAt(name.length - 1) || 0) % colors.length]
    this.setData({
      setupReferee: ref,
      setupRefereeInitial: name ? name.slice(0, 1) : '?',
      setupRefereeColor: color,
      refereePicking: false
    })
  },

  /** 展开/收起 移交裁判权选择 */
  toggleRefereePick: function() {
    this.setData({ refereePicking: !this.data.refereePicking })
  },

  /** 选择裁判员（仅限本场人员），移交完成自动收起 */
  selectReferee: function(e) {
    var name = e.currentTarget.dataset.name
    var openid = e.currentTarget.dataset.openid || ''
    this._setSetupReferee({ name: name, openid: openid })
  },

  /** 选择比赛规则：quick 快速比赛 / standard 标准比赛 */
  selectSetupRule: function(e) {
    this.setData({ setupRule: e.currentTarget.dataset.value })
  },

  /** 指定本场发球员（候选来自上方对阵已分配球员，仅选中不重排） */
  selectServerPlayer: function(e) {
    this.setData({ setupServerKey: e.currentTarget.dataset.key })
  },

  /** 自动匹配对阵：已加入球员按 A0,B0,(A1,B1) 交替分配到两方（尽量均衡）；
   *  已填写的待接受（search）球员受保护，不被覆盖 */
  autoMatchLineup: function() {
    var joiners = this.data.setupJoinersArr || []
    var players = joiners.filter(function(p) { return (p.name || '').trim() })
    if (players.length === 0) {
      wx.showToast({ title: '暂无球员可匹配', icon: 'none' })
      return
    }
    var isDoubles = this.data.setupFormat === 'doubles'
    var order = isDoubles ? ['A0', 'B0', 'A1', 'B1'] : ['A0', 'B0']
    // 保护待接受（search）槽位：原样保留；其余槽位清空待分配
    var slots = this.data.setupSlots.slice().map(function(s) {
      if (s.source === 'search') return Object.assign({}, s)
      return Object.assign({}, s, { name: '', openid: '', source: 'manual', searchOpen: false, searchResults: [] })
    })
    // 已在对阵（含受保护）的球员不再重复分配
    var already = {}
    slots.forEach(function(s) { if ((s.name || '').trim()) already[s.name] = true })
    var waiting = players.filter(function(p) { return !already[p.name] })
    // 按交替顺序填入空闲槽位
    for (var o = 0; o < order.length && waiting.length > 0; o++) {
      var key = order[o]
      for (var j = 0; j < slots.length; j++) {
        if (slots[j].key !== key || slots[j].name) continue
        var p = waiting.shift()
        slots[j].name = p.name
        slots[j].openid = p.openid || ''
        slots[j].source = 'joined'
        break
      }
    }
    // 同步本场人员 assigned 状态
    var assignedSet = {}
    slots.forEach(function(s) { if (s.source === 'joined' && s.name) assignedSet[s.name] = true })
    var arr = this.data.setupJoinersArr.map(function(p) {
      return Object.assign({}, p, { assigned: !!assignedSet[p.name] })
    })
    this.setData({ setupSlots: slots, setupJoinersArr: arr })
    this._refreshServerPlayers()
  },

  /** 槽位变化后刷新发球员候选：被移出对阵的球员同步移除，选中失效时回退首个 */
  _refreshServerPlayers: function() {
    var players = _buildServerPlayers(this.data.setupSlots)
    var key = this.data.setupServerKey
    var exists = players.some(function(p) { return p.key === key })
    if (!exists && players.length > 0) key = players[0].key
    this.setData({ setupServerPlayers: players, setupServerKey: key })
  },

  /** 实况计分中打开对阵设置（重新分配球员） */
  openMatchSetup: async function(e) {
    if (!this.data.isNewScore || !this._requireEdit()) return
    // data-next=1 → 下一场模式：确认时重置比分开启新一场（不新建球局/不跳转）
    var isNext = !!(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.next)
    // 场次结束后仍允许「下一场」拉起配置；普通比赛设置仅在比赛进行中可打开
    if (!isNext && this.data.matchOver) return
    var self = this
    var ls = this.data.ls
    // 打开面板前拉取最新球局数据：球员可能刚加入球局或刚接受邀请
    var post = this.data.post
    var freshJoiners = null
    var freshOpenids = null
    try {
      var freshRes = await db.collection('posts').doc(this.postId).get()
      if (self._unloaded) return
      var fresh = freshRes && freshRes.data
      if (fresh) {
        post = getApp().processPost(fresh)
        freshJoiners = fresh.joiners || []
        freshOpenids = fresh.joinerOpenids || []
        self._safeSetData({ post: post })
      }
    } catch(e) {
      // 拉取失败沿用当前数据
    }
    var roster = ls.roster || []
    var keys = ['A0', 'A1', 'B0', 'B1']
    var teams = ['A', 'A', 'B', 'B']
    var slots = []
    for (var i = 0; i < 4; i++) slots.push(_emptySlot(teams[i], keys[i]))

    // 从当前对阵填充（roster 顺序 = teamA.concat(teamB)，
    // 需按队伍结构映射回槽位：单打 roster=[A0人,B0人] 而 B0 槽位索引是 2）
    var teamA = ls.teamA || []
    var teamB = ls.teamB || []
    var assignedNames = {}
    roster.forEach(function(r, i) {
      if (!r || !r.name) return
      var inA = i < teamA.length
      var teamIdx = inA ? i : i - teamA.length
      var key = (inA ? 'A' : 'B') + teamIdx
      for (var k = 0; k < slots.length; k++) {
        if (slots[k].key !== key) continue
        slots[k].name = r.name
        slots[k].openid = r.openid || ''
        // 未接受：有 openid → 待接受（search）；无 openid → 手动输入（manual）
        slots[k].source = r.accepted === false ? (r.openid ? 'search' : 'manual') : 'joined'
        assignedNames[r.name] = true
        break
      }
    })

    // 本场人员 chips = 最新球局 joiners（接受邀请/新加入后自动入册）
    var joiners = freshJoiners || (post && post.joiners) || []
    var joinerOpenids = freshOpenids || (post && post.joinerOpenids) || []
    var joinersArr = []
    joiners.forEach(function(n, i) {
      if (n === null || n === undefined) return
      var jn = String(n).trim()
      if (!jn) return
      joinersArr.push({ name: jn, openid: joinerOpenids[i] || '', assigned: !!assignedNames[jn] })
    })

    // 裁判员：沿用当前定义；未定义时默认创建者（joiners[0]）
    var referee = ls.referee || null
    if (!referee && joiners[0]) {
      referee = { name: joiners[0], openid: (post && post.joinerOpenids && post.joinerOpenids[0]) || this.myOpenid || '' }
    }

    this.setData({
      showTeamSetup: true,
      setupForMatch: true,
      setupNextMatch: isNext,
      setupReferee: referee,
      setupRefereeInitial: referee ? referee.name.slice(0, 1) : '?',
      setupRefereeColor: referee ? this._refereeColor(referee.name) : '#2BB673',
      setupRule: ls.ruleMode || 'standard',
      setupServerKey: ls.server + ((ls.server === 'A' ? (ls.serverIdxA || 0) : (ls.serverIdxB || 0)) || 0),
      setupServerPlayers: _buildServerPlayers(slots),
      setupFormat: ls.format || 'singles',
      setupLocation: (post && post.location) || '',
      setupJoiners: joiners,
      setupJoinersArr: joinersArr,
      setupSlots: slots
    })
  },

  /** 本场人员点击：未分配 → 填入首个空槽位（按对阵形势限定可见槽位）；已分配 → 移回本场人员 */
  onAssignJoiner: function(e) {
    var name = (e.currentTarget.dataset.name || '').trim()
    var openid = e.currentTarget.dataset.openid || ''
    if (!name) return
    var slots = this.data.setupSlots.slice()

    // 已在对阵中（任意来源）→ 移除回本场人员
    var assignedIdx = -1
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].name === name) { assignedIdx = i; break }
    }
    if (assignedIdx !== -1) {
      slots[assignedIdx] = Object.assign({}, slots[assignedIdx], {
        name: '', openid: '', source: 'manual', searchOpen: false, searchResults: []
      })
    } else {
      // 填入第一个空槽位（1v1 只填 A0/B0，2v2 填全部 4 槽）
      var isDoubles = this.data.setupFormat === 'doubles'
      var slotIdx = -1
      for (var j = 0; j < slots.length; j++) {
        var visible = isDoubles || slots[j].key === 'A0' || slots[j].key === 'B0'
        if (visible && !(slots[j].name || '').trim()) { slotIdx = j; break }
      }
      if (slotIdx === -1) {
        wx.showToast({ title: '对阵位置已满', icon: 'none' })
        return
      }
      slots[slotIdx] = Object.assign({}, slots[slotIdx], {
        name: name, openid: openid, source: 'joined'
      })
    }

    // 同步本场人员 chips 的已分配状态
    var assignedSet = {}
    slots.forEach(function(s) { if (s.source === 'joined' && s.name) assignedSet[s.name] = true })
    var arr = this.data.setupJoinersArr.map(function(p) {
      return Object.assign({}, p, { assigned: !!assignedSet[p.name] })
    })
    this.setData({ setupSlots: slots, setupJoinersArr: arr })
    this._refreshServerPlayers()
  },

  loadMoments: async function() {
    if (this._unloaded) return
    try {
      var res = await db.collection('moments')
        .where({ postId: this.postId })
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get()
      if (this._unloaded) return
      var now = Date.now()
      var moments = (res.data || []).map(function(m) {
        return {
          id: m._id,
          type: m.type || 'text',
          author: m.author || '球友',
          content: m.content || '',
          line1: m.line1 || '',
          line2: m.line2 || '',
          matchNo: m.matchNo || 1,
          imageUrls: m.imageUrls || [],
          emoji: m.type === 'photo' ? '📸' : m.type === 'score' ? '🎾' : '✍️',
          nodeClass: 'dot-' + (m.type || 'text'),
          agoLabel: _agoLabel(m.createdAt, now),
          createdAt: m.createdAt || 0
        }
      })
      this._safeSetData({ moments: moments })
    } catch(e) {
      // moments collection may not exist yet — silent
    }
  },

  // ── Timer ──

  startTimer: function() {
    var self = this
    this.stopTimer()
    this._tick()
    this.timerInterval = setInterval(function() { self._tick() }, 1000)
  },

  stopTimer: function() {
    if (this.timerInterval) { clearInterval(this.timerInterval); this.timerInterval = null }
  },

  _tick: function() {
    if (this._unloaded) return
    var post = this.data.post
    var ls = this.data.ls
    if (!post || !post.gameTimestamp) return
    // 未开赛不计时（不计预约开始时间），开赛后从首分时刻 startedAt 起算
    if (!this.data.matchStarted) {
      this._safeSetData({ elapsedLabel: '0 分钟' })
      return
    }
    var startTs = (ls && ls.startedAt) || post.gameTimestamp
    var elapsed = Math.max(0, Math.floor((Date.now() - startTs) / 1000))
    this._safeSetData({ elapsedLabel: _formatDuration(elapsed) })
  },

  startMomentRefresh: function() {
    var self = this
    this.stopMomentRefresh()
    this.momentTimer = setInterval(function() { self.loadMoments() }, 15000)
  },

  stopMomentRefresh: function() {
    if (this.momentTimer) { clearInterval(this.momentTimer); this.momentTimer = null }
  },

  // ── 计分轮询：只读用户（非创建者/裁判）不写数据不触发冲突重载，
  //    靠轮询 post 文档的 liveScore.v 感知比分/对阵/裁判变更 ──

  startScorePoll: function() {
    var self = this
    this.stopScorePoll()
    // 进入页面立即拉一次最新比分（补足加载窗口内的更新），之后每 10 秒轮询
    this._pollLiveScore()
    this.scorePollTimer = setInterval(function() { self._pollLiveScore() }, 10000)
  },

  stopScorePoll: function() {
    if (this.scorePollTimer) { clearInterval(this.scorePollTimer); this.scorePollTimer = null }
  },

  _pollLiveScore: async function() {
    var self = this
    if (self._unloaded) return
    try {
      var res = await db.collection('posts').doc(this.postId).get()
      if (self._unloaded) return
      var p = res.data
      var newLs = p && p.liveScore
      var oldLs = self.data.ls
      if (!newLs || !oldLs) return
      // 只应用严格更新的版本：本端计分写库异步落盘期间，轮询可能拉到旧版本，
      // 若按「不相等」应用会把界面回退到未开始并清空已记分数（降级竞态）
      if (newLs.v === undefined || newLs.v <= oldLs.v) return

      // 版本严格更新 → 应用新状态（保留 canControl/canEdit 重算）
      var myOpenId = this.myOpenid || ''
      var joiners = p.joiners || []
      var joinerOpenids = p.joinerOpenids || []
      var canControl = false
      if (myOpenId) {
        canControl = p._openid === myOpenId || joinerOpenids.indexOf(myOpenId) !== -1
      }
      if (!canControl) {
        var myName = self.data.myName || ''
        canControl = !!(myName && joiners.indexOf(myName) !== -1)
      }
      var post = getApp().processPost(p)
      var isCreator = Boolean(myOpenId && p._openid === myOpenId)
      var contractTags = self._buildContractTags(p)
      self._safeSetData({ isCreator: isCreator, contractTags: contractTags })
      var joinersLabel = joiners.slice(0, 4).join(' · ')
      self._applyNewScore(newLs, joiners, post, joinersLabel, canControl, self._computeCanEdit(newLs, post))
      self._safeSetData({ post: post })
    } catch(e) {
      // 轮询失败静默，下轮重试
    }
  },

  // ── 新计分：加分 / 减分 / 撤销 ──

  addPointA: function() {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    this._directPoint('A')
  },

  addPointB: function() {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    this._directPoint('B')
  },

  /** 直接判定得分：开启球员表现记录后需二次确认 */
  /** 预测该分是否结束比赛；结束则返回预测后的状态（用于确认文案），否则 null */
  _pointWouldEndMatch: function(ls, team) {
    var next = tennisAddPoint(JSON.parse(JSON.stringify(ls)), team)
    return next.matchOver ? next : null
  },

  /** 最后一分：先经裁判二次确认，确认后才更新并结束比赛 */
  _confirmFinalPoint: function(ls, predicted, onConfirm) {
    var winName = predicted.winner === 'A' ? predicted.teamA.join('/') : predicted.teamB.join('/')
    var wA = predicted.sets.filter(function(s) { return s.gamesA > s.gamesB }).length
    var wB = predicted.sets.filter(function(s) { return s.gamesB > s.gamesA }).length
    wx.showModal({
      title: '本分将结束比赛 🏆',
      content: winName + ' 将获胜 · 盘分 ' + wA + ':' + wB,
      confirmText: '确认判罚',
      cancelText: '取消',
      confirmColor: '#A6FF33',
      success: function(res) {
        if (res.confirm) onConfirm()
      }
    })
  },

  _directPoint: function(team) {
    var self = this
    var ls = this.data.ls
    // 最后一分：先确认判罚，再更新并结束比赛
    var predicted = this._pointWouldEndMatch(ls, team)
    if (predicted) {
      this._confirmFinalPoint(ls, predicted, function() {
        var next = tennisAddPoint(self.data.ls, team)
        if (!next.startedAt) next.startedAt = Date.now()
        self._syncScore(next)
      })
      return
    }
    if (!ls.performanceMode) {
      var next0 = tennisAddPoint(ls, team)
      if (!next0.startedAt) next0.startedAt = Date.now()
      this._syncScore(next0)
      return
    }
    var label = ls.server === team ? '发球方' : '对方'
    wx.showModal({
      title: '确认计分',
      content: '是否直接判定当前「' + label + '得分」？',
      confirmText: '确认计分',
      confirmColor: '#A6FF33',
      success: function(res) {
        if (!res.confirm) return
        var next1 = tennisAddPoint(self.data.ls, team)
        if (!next1.startedAt) next1.startedAt = Date.now()
        self._syncScore(next1)
      }
    })
  },

  undoPoint: function() {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    var next = tennisUndoPoint(this.data.ls)
    if (next === this.data.ls) return
    this._syncScore(next)
  },

  // ── 球员表现记录 ──

  /** 开关：开启/关闭球员表现记录 */
  togglePerformance: function(e) {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    var ls = JSON.parse(JSON.stringify(this.data.ls))
    ls.performanceMode = !!e.detail.value
    this._syncScore(ls)
  },

  /** 分段按钮切换：极速记分(0) / 记录表现(1) */
  setScoringMode: function(e) {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    var enable = e.currentTarget.dataset.perf === '1'
    if (!!this.data.ls.performanceMode === enable) return
    var ls = JSON.parse(JSON.stringify(this.data.ls))
    ls.performanceMode = enable
    this._syncScore(ls)
  },

  /** 同步异常时手动刷新同步 */
  retrySync: function() {
    this.setData({ syncStatus: 'syncing' })
    this.loadPost()
  },

  /** 计算可认领的手输席位：仅当用户已登录且不在当前对阵 openid 中时返回 */
  _computeClaimableSlots: function(ls) {
    if (!ls || !Array.isArray(ls.roster) || !this.myOpenid) return []
    if (ls.roster.some(function(r) { return r && r.openid === this.myOpenid }, this)) return []
    var PLACEHOLDERS = { '甲方': 1, '乙方': 1, '球员1': 1, '球员2': 1, '对手': 1, '对手2': 1, '搭档': 1 }
    var out = []
    ls.roster.forEach(function(r, idx) {
      if (!r || r.openid || !r.name || PLACEHOLDERS[r.name]) return
      out.push({ idx: idx, name: r.name })
    })
    return out
  },

  /** 好友从分享卡片进入后，一键认领自己的手输席位并入档 */
  claimRosterSlot: function(e) {
    var app = getApp()
    if (app && typeof app.requireAuth === 'function' && !app.requireAuth()) return
    var slotIndex = Number(e.currentTarget.dataset.index)
    var name = e.currentTarget.dataset.name || '该球员'
    if (!Number.isInteger(slotIndex) || !this.postId) return
    var self = this
    wx.showModal({
      title: '认领本场战绩',
      content: '确认你是本场中的「' + name + '」？认领后本场比分将计入你的动态运动档案。',
      confirmText: '确认认领',
      confirmColor: '#B2FF33',
      success: async function(res) {
        if (!res.confirm) return
        wx.showLoading({ title: '认领中...' })
        try {
          var r = await wx.cloud.callFunction({
            name: 'respondInvite',
            data: { action: 'claimRoster', postId: self.postId, slotIndex: slotIndex }
          })
          wx.hideLoading()
          if (r && r.result && r.result.error) {
            wx.showToast({ title: r.result.error, icon: 'none' })
            return
          }
          wx.showToast({ title: '已认领，战绩将写入你的档案', icon: 'none' })
          self.loadPost()
        } catch (err) {
          wx.hideLoading()
          wx.showToast({ title: '认领失败，请重试', icon: 'none' })
        }
      }
    })
  },

  /** 选择判定类型：发球类立即计分，接发回合类选中后展开球员选择 */
  selectPerfType: function(e) {
    if (!this._requireEdit()) return
    var type = e.currentTarget.dataset.type
    var ls = this.data.ls
    var SERVE_TYPES = { ace: 1, serveWinner: 1, doubleFault: 1 }
    if (SERVE_TYPES[type]) {
      this._applyPerfPoint(ls, type, null)
    } else if (type === 'returnError' && ls.format === 'singles') {
      // 单打接发方只有一人 → 无需选人，直接判定（当事人=唯一接发球员）
      // 单打全局索引：A0=0、B0=1，接发方第一人 = teamA.length（发球方为A时）或 0
      this._applyPerfPoint(ls, type, ls.server === 'A' ? (ls.teamA.length || 1) : 0)
    } else {
      // 再次点击已选类型 → 取消选择
      var next = this.data.perfSelType === type ? null : type
      // 失误类问「谁出现失误？」，制胜类问「谁得分？」
      var question = ''
      var players = _buildPerfPlayers(this.data.ls)
      if (next) {
        question = (type === 'returnError' || type === 'unforcedError') ? '谁出现失误？' : '谁得分？'
        // 接发失误只可能是接发方（非发球方）球员造成，只显示接发方球员
        if (type === 'returnError') {
          var server = this.data.ls.server
          players = players.filter(function(p) {
            return server === 'A' ? p.idx >= 2 : p.idx < 2
          })
        }
      }
      this.setData({ perfSelType: next, perfPlayerQuestion: question, perfPlayers: players })
    }
  },

  /** 选择得/失分球员（接发回合类） */
  selectPerfPlayer: function(e) {
    if (!this._requireEdit()) return
    var type = this.data.perfSelType
    if (!type) return
    this._applyPerfPoint(this.data.ls, type, e.currentTarget.dataset.player)
  },

  /** 应用表现记录：判定 → 计分 → 同步 → 记入本场事件（标题=类型，正文两行） */
  _applyPerfPoint: function(ls, type, playerIdx) {
    if (!this._requireEdit()) return
    var self = this
    var r = _perfWinner(ls, type, playerIdx)
    // 最后一分：先确认判罚，再更新并结束比赛
    var predicted = this._pointWouldEndMatch(ls, r.team)
    if (predicted) {
      this._confirmFinalPoint(ls, predicted, function() {
        self._applyPerfPointNow(self.data.ls, type, playerIdx)
      })
      return
    }
    this._applyPerfPointNow(ls, type, playerIdx)
  },

  _applyPerfPointNow: function(ls, type, playerIdx) {
    var r = _perfWinner(ls, type, playerIdx)
    var next = tennisAddPoint(ls, r.team, { type: type, team: r.team, player: r.player, won: r.won })
    if (!next.startedAt) next.startedAt = Date.now()
    var resultLabel = (r.team === ls.server ? '发球方' : '对方') + '得分'
    var serverName = _getServerPlayerName(ls)
    var playerName = _perfPlayerName(ls, r.player)
    var now = new Date()
    var hh = ('0' + now.getHours()).slice(-2)
    var mm = ('0' + now.getMinutes()).slice(-2)
    var gameNum = ls.gamesA + ls.gamesB + 1
    this._syncScore(next)
    this.setData({ perfSelType: null, perfPlayerQuestion: '' })
    this.addMoment({
      type: 'score',
      author: PERF_TYPE_LABELS[type],
      line1: _perfMomentLine1(ls, type, r, serverName, playerName),
      line2: hh + ':' + mm + ' · 第' + gameNum + '局',
      matchNo: ls.matchNo || 1
    })
    wx.showToast({ title: PERF_TYPE_LABELS[type] + ' · ' + resultLabel, icon: 'none' })
  },

  /** 换发：盘初切换发球方，局初切换发球员 */
  switchServe: function() {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    var ls = JSON.parse(JSON.stringify(this.data.ls))
    var isSetStart = (ls.gamesA === 0 && ls.gamesB === 0)
    var isGameStart = (ls.gameA === '0' && ls.gameB === '0' && (!ls.pointLog || ls.pointLog.length === 0))

    if (isSetStart) {
      // 盘初：切换发球方队伍
      ls.server = _otherTeam(ls.server)
    } else if (isGameStart && ls.format === 'doubles') {
      // 局初（双打）：切换当前发球方球员
      _rotateServerIdx(ls)
    } else {
      return // 比赛中途不允许换发
    }
    _pushHistory(ls, this.data.ls)
    this._syncScore(ls)
  },

  /** 手动切换当前发球方的发球者（仅双打） */
  switchServerPlayer: function() {
    if (!this.data.isNewScore || this.data.matchOver || !this._requireEdit()) return
    var ls = JSON.parse(JSON.stringify(this.data.ls))
    if (ls.format !== 'doubles') return
    _rotateServerIdx(ls)
    _pushHistory(ls, this.data.ls)
    this._syncScore(ls)
  },

  /** 将 liveScore 同步到 data 和数据库 */
  _syncScore: function(ls) {
    var old = this.data.ls

    // ── 自动记录比分动态 ──
    if (old && old.gameA !== undefined) {
      var oldHadPoints = (old.pointLog && old.pointLog.length > 0)
      var newNoPoints = !ls.pointLog || ls.pointLog.length === 0

      // 自动进入抢七
      if (!old.tiebreak && ls.tiebreak) {
        this.addMoment({ type: 'score', author: '抢七', content: '6:6 进入 Tiebreak', matchNo: old.matchNo || 1 })
      }

      // 赢下一局
      if (oldHadPoints && newNoPoints) {
        var gameWinner, gameLoser, gameScoreA, gameScoreB, setNum, pointScore
        var oldServer = old.server

        if (old.tiebreak) {
          pointScore = old.tiebreakA + ':' + old.tiebreakB
        } else {
          pointScore = old.gameA + ':' + old.gameB
        }

        if (ls.sets.length > old.sets.length) {
          var prevSet = ls.sets[ls.sets.length - 1]
          gameWinner = prevSet.gamesA > old.gamesA ? 'A' : 'B'
          gameScoreA = prevSet.gamesA
          gameScoreB = prevSet.gamesB
          setNum = ls.currentSet - 1
        } else {
          gameWinner = ls.gamesA > old.gamesA ? 'A' : 'B'
          gameScoreA = gameWinner === 'A' ? ls.gamesA : old.gamesA
          gameScoreB = gameWinner === 'B' ? ls.gamesB : old.gamesB
          setNum = ls.currentSet
        }

        // 智能事件：保发 vs 破发
        var isHold = (oldServer === gameWinner)
        var eventEmoji = isHold ? '🎾' : '🔥'
        var eventType = isHold ? '保发' : '破发！'
        var winnerPlayers = gameWinner === 'A'
          ? ls.teamA.join('.')
          : ls.teamB.join('.')
        var gameNum = gameScoreA + gameScoreB

        this.addMoment({
          type: 'score',
          author: eventEmoji + ' 第' + gameNum + '局 ' + eventType,
          content: winnerPlayers + ' ' + pointScore + ' 局' + gameScoreA + ':' + gameScoreB + ' 第' + setNum + '盘',
          matchNo: old.matchNo || 1
        })
      }

      // 赢下一盘
      if (ls.sets.length > old.sets.length) {
        var lastSet = ls.sets[ls.sets.length - 1]
        var setWinner = lastSet.gamesA > lastSet.gamesB ? 'A' : 'B'
        var winTeam = setWinner === 'A' ? ls.teamA.join('.') : ls.teamB.join('.')
        var extra = lastSet.tiebreak ? '（抢七）' : ''
        this.addMoment({
          type: 'score',
          author: '🏆 第' + ls.sets.length + '盘',
          content: winTeam + ' 赢 ' + lastSet.gamesA + ':' + lastSet.gamesB + extra,
          matchNo: old.matchNo || 1
        })
      }
    }

    // ── 更新显示 ──
    var setsWonA = ls.sets.filter(function(s) { return s.gamesA > s.gamesB }).length
    var setsWonB = ls.sets.filter(function(s) { return s.gamesB > s.gamesA }).length

    var scoreA, scoreB
    if (ls.tiebreak) {
      scoreA = String(ls.tiebreakA)
      scoreB = String(ls.tiebreakB)
    } else {
      scoreA = ls.gameA
      scoreB = ls.gameB
    }

    var setScoresDisplay = ls.sets.map(function(s, i) {
      return { label: '第' + (i + 1) + '盘', gamesA: s.gamesA, gamesB: s.gamesB, tiebreak: s.tiebreak }
    })

    var serverLabel = _getServerPlayerName(ls)
    var setOverview = _buildSetOverview(ls)
    var gameNumDisplay = ls.gamesA + ls.gamesB + 1

    // 版本号递增（配合云函数乐观锁，防并发覆盖）
    var self = this
    var oldV = old && typeof old.v === 'number' ? old.v : null
    ls.v = (oldV || 0) + 1

    this.setData({
      ls: ls,
      canEdit: this._computeCanEdit(ls, this.data.post),
      matchStarted: _isMatchStarted(ls),
      feedTab: this._computeFeedTab(_isMatchStarted(ls)),
      scoreDisplayA: scoreA,
      scoreDisplayB: scoreB,
      gamesDisplayA: ls.gamesA,
      gamesDisplayB: ls.gamesB,
      setsWonA: setsWonA,
      setsWonB: setsWonB,
      setScoresDisplay: setScoresDisplay,
      setOverview: setOverview,
      gameNumDisplay: gameNumDisplay,
      serverLabel: serverLabel,
      serverIsDoubles: ls.format === 'doubles',
      teamAPlayersArr: _buildRosterDisplay(ls).A,
      teamBPlayersArr: _buildRosterDisplay(ls).B,
      feedPlayers: _buildFeedPlayers(this.data.post),
      matchupALabel: _buildMatchupLabels(ls, _buildFeedPlayers(this.data.post).map(function(p) { return p.name })).a,
      matchupBLabel: _buildMatchupLabels(ls, _buildFeedPlayers(this.data.post).map(function(p) { return p.name })).b,
      isTiebreak: ls.tiebreak,
      tiebreakLabel: ls.tiebreak ? '抢七' : '',
      matchOver: ls.matchOver,
      perfStats: _computePerfStats(ls),
      perfCounts: _computePerfCounts(ls),
      perfPlayers: _buildPerfPlayers(ls),
      claimableSlots: this._computeClaimableSlots(ls)
    })

    // 首分开赛：把球局预约时间更新为实际开赛时刻（广场/训练卡片状态与时间随之联动）
    if (ls.startedAt && !(old && old.startedAt)) {
      this._updatePostStartTime(ls.startedAt)
    }

    // 场次结束确认已前置到最后一分的操作（_confirmFinalPoint），此处不再弹窗

    // 保存到数据库：走云函数（管理员权限）+ 版本号乐观锁
    // 若旧状态已是 matchOver 则不再写（避免覆盖 doEndSession 的最终数据）
    if (!this._endingSession) {
      wx.vibrateShort({ type: 'light', fail: function() {} })
      self.setData({ syncStatus: 'syncing' })
      var syncData = { postId: this.postId, liveScore: ls, expectV: oldV }
      if (ls.startedAt && !(old && old.startedAt)) syncData.gameTimestamp = ls.startedAt
      wx.cloud.callFunction({
        name: 'updateLiveScore',
        data: syncData
      }).then(function(res) {
        if (res && res.result && res.result.conflict) {
          self.setData({ syncStatus: 'error' })
          wx.showToast({ title: '比分已被队友更新，已刷新', icon: 'none' })
          self.loadPost()
        } else if (res && res.result && res.result.error) {
          self.setData({ syncStatus: 'error' })
          wx.showToast({ title: res.result.error, icon: 'none' })
          self.loadPost()
        } else {
          var patch = { syncStatus: 'synced' }
          if (res && res.result && res.result.compacted && res.result.liveScore) {
            patch['ls.history'] = res.result.liveScore.history || []
          }
          self.setData(patch)
        }
      }).catch(function() {
        self.setData({ syncStatus: 'error' })
        wx.showToast({ title: '比分未同步，请重试', icon: 'none' })
        self.loadPost()
      })
    }
  },

  /** 首分开赛：更新球局 gameTimestamp 为实际开赛时刻，并同步本地 post 展示 */
  _updatePostStartTime: function(ts) {
    var cur = this.data.post
    if (!cur) return
    var next = Object.assign({}, cur, { gameTimestamp: ts })
    this.setData({ post: getApp().processPost(next) })
  },

  // ── 旧计分（兼容）──

  addA: function() { this.setData({ scoreA: this.data.scoreA + 1 }); this._updateCanNextSet(); this.saveScore() },
  subA: function() {
    if (this.data.scoreA <= 0) return
    this.setData({ scoreA: this.data.scoreA - 1 }); this._updateCanNextSet(); this.saveScore()
  },
  addB: function() { this.setData({ scoreB: this.data.scoreB + 1 }); this._updateCanNextSet(); this.saveScore() },
  subB: function() {
    if (this.data.scoreB <= 0) return
    this.setData({ scoreB: this.data.scoreB - 1 }); this._updateCanNextSet(); this.saveScore()
  },

  _updateCanNextSet: function() {
    this.setData({ canNextSet: Math.max(this.data.scoreA, this.data.scoreB) >= 6 })
  },

  toggleTiebreak: function() {
    var entering = !this.data.tiebreak
    this.setData({ tiebreak: entering })
    this.saveScore()
    if (entering) this.addMoment({ type: 'score', content: '进入抢七！🔥' })
  },

  newSet: function() {
    var a = this.data.scoreA, b = this.data.scoreB, s = this.data.currentSet
    var setScores = this.data.setScores.concat([{ set: s, a: a, b: b }])
    var content = '第' + s + '盘结束 ' + a + ':' + b + ' · 进入第' + (s + 1) + '盘'
    this.setData({ currentSet: s + 1, scoreA: 0, scoreB: 0, tiebreak: false, setScores: setScores, canNextSet: false })
    this.saveScore()
    this.addMoment({ type: 'score', content: content })
  },

  saveScore: function() {
    wx.cloud.callFunction({
      name: 'updateLiveScore',
      data: {
        postId: this.postId,
        liveScore: {
          a: this.data.scoreA,
          b: this.data.scoreB,
          set: this.data.currentSet,
          tiebreak: this.data.tiebreak,
          sets: this.data.setScores
        }
      }
    }).catch(function() {})
  },

  // ── 球队配置 Sheet ──

  closeTeamSetup: function() {
    this.setData({ showTeamSetup: false })
  },

  chooseSetupLocation: function() {
    var self = this
    wx.chooseLocation({
      success: function(res) {
        self.setData({ setupLocation: res.name || '' })
      },
      fail: function(err) {
        var msg = (err && err.errMsg) || ''
        if (msg.indexOf('cancel') === -1 && msg.indexOf('auth') === -1 && msg.indexOf('deny') === -1) {
          wx.showToast({ title: '选择失败', icon: 'none' })
        }
      }
    })
  },

  // ── 槽位（搜索邀请 + 手动输入兜底）──

  /** 槽位所在数据路径（当前仅对阵设置使用） */
  _slotPath: function(sheet, team) {
    return 'setupSlots'
  },

  /** 槽位输入：更新名字并触发防抖搜索 */
  onSlotInput: function(e) {
    var d = e.currentTarget.dataset
    var path = this._slotPath(d.sheet, d.team)
    var idx = parseInt(d.idx)
    var arr = this.data[path].slice()
    arr[idx] = Object.assign({}, arr[idx], { name: e.detail.value, source: 'typing' })
    var o = {}
    o[path] = arr
    this.setData(o)
    this._slotSearch(path, idx)
    this._refreshServerPlayers()
  },

  /** 槽位聚焦：关闭其他槽位的下拉，展开本槽位已有输入的结果 */
  onSlotFocus: function(e) {
    var d = e.currentTarget.dataset
    var path = this._slotPath(d.sheet, d.team)
    var idx = parseInt(d.idx)
    var arr = this.data[path].slice()
    var dirty = false
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].searchOpen) {
        arr[i] = Object.assign({}, arr[i], { searchOpen: false })
        dirty = true
      }
    }
    if (arr[idx] && arr[idx].name && arr[idx].source !== 'search') {
      arr[idx] = Object.assign({}, arr[idx], { searchOpen: true })
      dirty = true
    }
    if (dirty) {
      var o = {}
      o[path] = arr
      this.setData(o)
    }
  },

  /** 选中搜索结果：锁定昵称 + openid，标记为待接受邀请 */
  onSlotPick: function(e) {
    var d = e.currentTarget.dataset
    var path = this._slotPath(d.sheet, d.team)
    var idx = parseInt(d.idx)
    var arr = this.data[path].slice()
    arr[idx] = Object.assign({}, arr[idx], {
      name: d.nickname,
      openid: d.openid,
      source: 'search',
      searchOpen: false,
      searchResults: []
    })
    var o = {}
    o[path] = arr
    this.setData(o)
    this._refreshServerPlayers()
  },

  /** 防抖搜索 players（300ms） */
  _slotSearch: function(path, idx) {
    var self = this
    var arr = this.data[path]
    var keyword = (arr[idx].name || '').trim()
    this._slotSearchTimers = this._slotSearchTimers || {}
    if (this._slotSearchTimers[path + idx]) {
      clearTimeout(this._slotSearchTimers[path + idx])
    }
    if (!keyword) {
      var arr2 = arr.slice()
      arr2[idx] = Object.assign({}, arr2[idx], { searchOpen: false, searchResults: [] })
      var o = {}
      o[path] = arr2
      this.setData(o)
      return
    }
    this._slotSearchTimers[path + idx] = setTimeout(function() {
      _searchPlayers(keyword, self.myOpenid).then(function(results) {
        var cur = self.data[path]
        if (!cur || !cur[idx]) return
        if ((cur[idx].name || '').trim() !== keyword) return // 输入已变化，丢弃过期结果
        var arr3 = cur.slice()
        arr3[idx] = Object.assign({}, arr3[idx], { searchOpen: true, searchResults: results })
        var o = {}
        o[path] = arr3
        self.setData(o)
      })
    }, 300)
  },

  /**
   * 槽位 → roster 条目。
   * source='search'（球员库选中）/ 'joined'（球局加入）带 openid；
   * source='typing'/'manual' 是手打名字，默认无身份、不计个人数据。
   *
   * ⚠️ 手打 own 名字必须兜底认作本人，否则本人这一侧的 pointEvents
   *    playerOpenid 全为空，AI 教练永远读不到自己的比赛数据。
   */
  _slotToRoster: function(s) {
    var name = (s.name || '').trim()
    var openid = (s.source === 'search' || s.source === 'joined') ? (s.openid || '') : ''
    // 手动输入兜底：名字与本人昵称一致 → 认作本人，补上 openid
    if (!openid && name && this.myOpenid && name === (this.data.myName || '').trim()) {
      openid = this.myOpenid
    }
    var accepted = s.source === 'joined' || (!!openid && openid === this.myOpenid)
    return { name: name, openid: openid, accepted: accepted }
  },

  /** 对未接受身份的搜索球员发送邀请（需 postId） */
  _sendPendingInvites: function(roster, postId) {
    for (var i = 0; i < roster.length; i++) {
      var r = roster[i]
      if (!r.accepted && r.openid && r.name) {
        wx.cloud.callFunction({
          name: 'sendInvite',
          data: { toNickname: r.name, postId: postId }
        }).then(function(res) {
          if (res && res.result && res.result.error) {
            wx.showToast({ title: res.result.error, icon: 'none' })
          }
        }).catch(function() {})
      }
    }
  },

  selectSetupFormat: function(e) {
    var v = e.currentTarget.dataset.value
    this.setData({ setupFormat: v })
  },

  confirmTeamSetup: function() {
    if (!this._requireEdit()) return
    var self = this
    var d = this.data
    var slots = d.setupSlots
    // 发球员：候选中有选中则用；无则回退首个；再回退默认 A0（无甲方/乙方兜底，无空情况）
    var srvPlayers = d.setupServerPlayers || []
    var srvKey = srvPlayers.some(function(p) { return p.key === d.setupServerKey }) ? d.setupServerKey
      : (srvPlayers.length > 0 ? srvPlayers[0].key : 'A0')

    // 单打只取 A0/B0，双打取全部 4 槽；去掉空槽位（roster 与 teamA/B 严格对齐）
    var used = d.setupFormat === 'singles' ? [slots[0], slots[2]] : slots
    var filled = used
      .map(function(s) {
        var r = self._slotToRoster(s)
        r.team = s.team
        return r
      })
      .filter(function(r) { return (r.name || '').trim() })

    if (filled.length === 0) filled = [{ name: '甲方', team: 'A', openid: '', accepted: true }]
    var teamA = filled.filter(function(r) { return r.team === 'A' }).map(function(r) { return r.name })
    var teamB = filled.filter(function(r) { return r.team === 'B' }).map(function(r) { return r.name })
    if (teamA.length === 0) teamA = ['甲方']
    if (teamB.length === 0) teamB = ['乙方']
    // 存储的 roster 不含 team（与 teamA.concat(teamB) 展平顺序对齐）
    var roster = filled.map(function(r) { return { name: r.name, openid: r.openid, accepted: r.accepted } })

    // 裁判员：默认创建者
    var referee = d.setupReferee || (filled[0] ? { name: filled[0].name, openid: filled[0].openid } : null)

    // 下一场：在当前球局内重置比分开启新一场（保留阵容/规则/裁判，不新建球局）
    if (d.setupNextMatch && this.data.ls) {
      var ls2 = JSON.parse(JSON.stringify(this.data.ls))
      ls2.format = d.setupFormat
      ls2.ruleMode = d.setupRule
      ls2.bestOf = d.setupRule === 'standard' ? 3 : 1
      ls2.teamA = teamA
      ls2.teamB = teamB
      ls2.roster = roster
      ls2.referee = referee
      ls2.server = srvKey.charAt(0) || 'A'
      ls2.serverIdxA = 0
      ls2.serverIdxB = 0
      if (srvKey.charAt(0) === 'A') ls2.serverIdxA = parseInt(srvKey.charAt(1) || '0', 10) || 0
      else ls2.serverIdxB = parseInt(srvKey.charAt(1) || '0', 10) || 0
      ls2.currentSet = 1
      ls2.gamesA = 0
      ls2.gamesB = 0
      ls2.gameA = '0'
      ls2.gameB = '0'
      ls2.tiebreak = false
      ls2.tiebreakA = 0
      ls2.tiebreakB = 0
      ls2.tbStartServer = null
      ls2.sets = []
      ls2.pointLog = []
      ls2.perfRecords = []
      ls2.points = []
      ls2.pointCoverage = 'complete'
      // 撤销栈必须随场次清空：否则第 2 场能一路撤回到第 1 场，
      // 把已存档的比分和事件流一起覆盖掉。
      ls2.history = []
      ls2.performanceMode = false
      // 保存上一场比分快照（从原始状态取，此时 this.data.ls 仍为上一场；有内容才入档），场次编号 +1
      var prevLs = this.data.ls
      var hasPlayed = (prevLs.pointLog && prevLs.pointLog.length > 0) ||
        (prevLs.sets && prevLs.sets.length > 0) || (prevLs.gamesA || 0) > 0 || (prevLs.gamesB || 0) > 0
      if (hasPlayed) {
        ls2.matches = (ls2.matches || []).concat([{
          no: prevLs.matchNo || 1,
          teamA: (prevLs.teamA || []).slice(),
          teamB: (prevLs.teamB || []).slice(),
          sets: (prevLs.sets || []).slice(),
          tiebreak: prevLs.tiebreak,
          gamesA: prevLs.gamesA,
          gamesB: prevLs.gamesB,
          winner: prevLs.winner,
          roster: (prevLs.roster || []).slice(),
          // 分事件必须随场次存档，否则换场后上一场的技术数据永久丢失
          points: (prevLs.points || []).slice(),
          pointCoverage: prevLs.pointCoverage || 'legacy',
          format: prevLs.format,
          ruleMode: prevLs.ruleMode,
          startedAt: prevLs.startedAt || null,
          endedAt: prevLs.matchEndedAt || Date.now(),
          status: prevLs.status || (prevLs.matchOver ? 'completed' : 'interrupted'),
          perfRecords: (prevLs.perfRecords || []).slice()
        }])
      }
      ls2.matchNo = (prevLs.matchNo || 1) + 1
      ls2.history = []
      ls2.winner = null
      ls2.matchOver = false
      ls2.status = null
      ls2.startedAt = null
      this.setData({ showTeamSetup: false, setupForMatch: false, setupNextMatch: false })
      this._syncScore(ls2)
      this._sendPendingInvites(roster, this.postId)
      wx.showToast({ title: '下一场开始 🎾', icon: 'none' })
      return
    }

    // 实况计分中重新分配：保留比分/局/盘/历史，只更新对阵与 roster
    if (d.setupForMatch && this.data.ls) {
      var ls = JSON.parse(JSON.stringify(this.data.ls))
      ls.format = d.setupFormat
      ls.teamA = teamA
      ls.teamB = teamB
      ls.roster = roster
      ls.referee = referee
      ls.ruleMode = d.setupRule
      ls.bestOf = d.setupRule === 'standard' ? 3 : 1
      // 指定本场发球员
      ls.server = srvKey.charAt(0) || 'A'
      ls.serverIdxA = 0
      ls.serverIdxB = 0
      if (srvKey.charAt(0) === 'A') ls.serverIdxA = parseInt(srvKey.charAt(1) || '0', 10) || 0
      else ls.serverIdxB = parseInt(srvKey.charAt(1) || '0', 10) || 0
      this.setData({ showTeamSetup: false, setupForMatch: false })
      this._syncScore(ls)
      // 新搜索邀请的球员补发邀请（可再次打开设置重发）
      this._sendPendingInvites(roster, this.postId)
      return
    }

    var ls = initLiveScore({
      format: d.setupFormat,
      ruleMode: d.setupRule,
      bestOf: d.setupRule === 'standard' ? 3 : 1,
      teamA: teamA,
      teamB: teamB,
      server: srvKey.charAt(0) || 'A',
      referee: referee,
      roster: roster
    })

    this.setData({ showTeamSetup: false })
    // 更新 post 的场地名（如果设置了）
    if (d.setupLocation) {
      d.post.location = d.setupLocation
      this.setData({ post: d.post })
    }
    // 直接应用新计分
    this._applyNewScore(ls, d.setupJoiners, d.post, d.joinersLabel, d.canControl, this._computeCanEdit(ls, d.post))
    // 首次建局也走服务端权限校验，不能依赖客户端数据库规则。
    wx.cloud.callFunction({
      name: 'updateLiveScore',
      data: { postId: this.postId, liveScore: ls, location: d.setupLocation || '' }
    }).then(function(res) {
      if (res && res.result && res.result.error) wx.showToast({ title: res.result.error, icon: 'none' })
    }).catch(function() { wx.showToast({ title: '比赛设置保存失败', icon: 'none' }) })
    // 对搜索选中的球员发邀请
    this._sendPendingInvites(roster, this.postId)
  },

  // ── Text Moment ──

  showTextInput: function() { this.setData({ showInput: true, inputText: '' }) },
  cancelInput: function() { this.setData({ showInput: false }) },
  onInput: function(e) { this.setData({ inputText: e.detail.value }) },

  postText: function() {
    var text = (this.data.inputText || '').trim()
    if (!text) { wx.showToast({ title: '请输入内容', icon: 'none' }); return }
    this.setData({ showInput: false })
    this.addMoment({ type: 'text', content: text })
  },

  logScoreEvent: function() {
    if (this._logging) return
    this._logging = true
    var self = this

    if (this.data.isNewScore) {
      var ls = this.data.ls
      var msg = '局分 ' + ls.gamesA + ':' + ls.gamesB +
        ' · 第' + ls.currentSet + '盘' + (ls.tiebreak ? '（抢七 ' + ls.tiebreakA + ':' + ls.tiebreakB + '）' : '')
      this.addMoment({ type: 'score', content: msg }).then(function() {
        self._logging = false
      }).catch(function() {
        self._logging = false
      })
    } else {
      var a = this.data.scoreA, b = this.data.scoreB
      var suffix = this.data.tiebreak ? '（抢七）' : ' 第' + this.data.currentSet + '盘'
      this.addMoment({ type: 'score', content: '比分 ' + a + ':' + b + suffix }).then(function() {
        self._logging = false
      }).catch(function() {
        self._logging = false
      })
    }
  },

  // ── Photo Upload ──

  choosePhoto: async function() {
    if (this.data.uploading) return
    var self = this
    try {
      var res = await wx.chooseMedia({
        count: 4,
        mediaType: ['image'],
        sizeType: ['compressed'],
        sourceType: ['album', 'camera']
      })
      var paths = (res.tempFiles || []).map(function(f) { return f.tempFilePath })
      if (!paths.length) return
      self.setData({ uploading: true })
      wx.showLoading({ title: '上传中...' })
      var imageUrls = []
      for (var i = 0; i < paths.length; i++) {
        var up = await wx.cloud.uploadFile({
          cloudPath: 'moments/' + self.postId + '/' + Date.now() + '_' + i + '.jpg',
          filePath: paths[i]
        })
        imageUrls.push(up.fileID)
      }
      wx.hideLoading()
      self.setData({ uploading: false })
      self.addMoment({ type: 'photo', content: '', imageUrls: imageUrls })
    } catch(e) {
      wx.hideLoading()
      self.setData({ uploading: false })
      if (e && e.errMsg && e.errMsg.indexOf('cancel') === -1) {
        wx.showToast({ title: '上传失败', icon: 'none' })
      }
    }
  },

  // ── Add Moment ──

  addMoment: async function(opts) {
    var self = this
    var now = Date.now()
    var doc = {
      postId: self.postId,
      type: opts.type || 'text',
      author: opts.author || self.data.myName,
      content: opts.content || '',
      line1: opts.line1 || '',
      line2: opts.line2 || '',
      matchNo: opts.matchNo || 1,
      imageUrls: opts.imageUrls || [],
      createdAt: now
    }
    try {
      var dbRes = await db.collection('moments').add({ data: doc })
      var m = {
        id: dbRes._id,
        type: doc.type,
        author: doc.author,
        content: doc.content,
        line1: doc.line1,
        line2: doc.line2,
        matchNo: doc.matchNo,
        imageUrls: doc.imageUrls,
        emoji: doc.type === 'photo' ? '📸' : doc.type === 'score' ? '🎾' : '✍️',
        nodeClass: 'dot-' + doc.type,
        agoLabel: '刚刚',
        createdAt: now
      }
      var alreadyIn = self.data.moments.some(function(x) { return x.id === dbRes._id })
      if (!alreadyIn) {
        self.setData({ moments: [m].concat(self.data.moments) })
      }
    } catch(e) {
      wx.showToast({ title: '发布失败，请重试', icon: 'none' })
    }
  },

  previewImg: function(e) {
    wx.previewImage({
      current: e.currentTarget.dataset.url,
      urls: e.currentTarget.dataset.urls
    })
  },

  // ── End Session ──

  endSession: function() {
    // 仅创建者/裁判可结束球局
    if (!this._requireEdit()) return
    var self = this
    var title = self.data.isNewScore ? '结束比赛 🎾' : '结束球局 🎾'
    var content = self.data.isNewScore
      ? '确认结束本场比赛？结束后将生成球报'
      : '确认结束今天的球局？结束后将生成今日球报'

    wx.showModal({
      title: title,
      content: content,
      confirmText: '结束',
      confirmColor: '#A6FF33',
      cancelText: '继续打',
      success: function(res) {
        if (res.confirm) self.doEndSession()
      }
    })
  },

  doEndSession: async function() {
    var self = this
    if (!self.data.isNewScore) {
      self._endLegacySession()
      return
    }
    this._endingSession = true
    wx.showLoading({ title: '保存比赛...' })
    try {
      var ls = JSON.parse(JSON.stringify(this.data.ls))

      if (!ls.matchOver) {
        ls.status = 'interrupted'
        // 手动结束：当前盘有局分（或一盘未打）时，把当前盘记入
        if (ls.sets.length === 0 || ls.gamesA > 0 || ls.gamesB > 0) {
          ls.sets.push({ gamesA: ls.gamesA || 0, gamesB: ls.gamesB || 0, tiebreak: !!ls.tiebreak })
        }

        var wonA = ls.sets.filter(function(s) { return (s.gamesA || 0) > (s.gamesB || 0) }).length
        var wonB = ls.sets.filter(function(s) { return (s.gamesB || 0) > (s.gamesA || 0) }).length
        if (wonA > wonB) {
          ls.winner = 'A'
        } else if (wonB > wonA) {
          ls.winner = 'B'
        } else {
          // 盘数相同 → 按总局数决胜，仍相同才归 A
          var gA = 0, gB = 0
          ls.sets.forEach(function(s) { gA += (s.gamesA || 0); gB += (s.gamesB || 0) })
          ls.winner = gA >= gB ? 'A' : 'B'
        }
        ls.matchOver = true
        ls.matchEndedAt = Date.now()
      }
      ls.currentSet = Math.max(1, ls.sets.length)

      var finalWonA = ls.sets.filter(function(s) { return (s.gamesA || 0) > (s.gamesB || 0) }).length
      var finalWonB = ls.sets.filter(function(s) { return (s.gamesB || 0) > (s.gamesA || 0) }).length

      var currentV = typeof this.data.ls.v === 'number' ? this.data.ls.v : 0
      ls.v = currentV + 1
      var saveRes = await wx.cloud.callFunction({
        name: 'updateLiveScore',
        data: { postId: self.postId, liveScore: ls, expectV: currentV, finalize: true }
      })
      if (!saveRes.result || saveRes.result.error || saveRes.result.conflict) {
        throw new Error((saveRes.result && saveRes.result.error) || '比分已更新，请重试')
      }

      wx.hideLoading()
      self.stopTimer()
      self.stopMomentRefresh()
      // 结束球局确认后 → 跳转球局球报统计页面
      wx.redirectTo({ url: '/pages/game-report/game-report?id=' + self.postId })
    } catch(e) {
      this._endingSession = false
      wx.hideLoading()
      wx.showToast({ title: '保存失败，请重试', icon: 'none' })
    }
  },

  /** 旧格式比赛的结束流程（无 this.data.ls，走独立逻辑防止崩溃） */
  _endLegacySession: async function() {
    var self = this
    wx.showLoading({ title: '保存球局...' })
    try {
      var legacyScore = {
        a: self.data.scoreA,
        b: self.data.scoreB,
        set: self.data.currentSet,
        tiebreak: self.data.tiebreak,
        sets: self.data.setScores
      }
      var saveRes = await wx.cloud.callFunction({
        name: 'updateLiveScore',
        data: { postId: self.postId, liveScore: legacyScore, finalize: true }
      })
      if (!saveRes.result || saveRes.result.error) throw new Error((saveRes.result && saveRes.result.error) || '保存失败')
      wx.hideLoading()
      self.stopTimer()
      self.stopMomentRefresh()
      // 结束球局确认后 → 跳转球局球报统计页面
      wx.redirectTo({ url: '/pages/game-report/game-report?id=' + self.postId })
    } catch(e) {
      wx.hideLoading()
      wx.showToast({ title: '保存失败，请重试', icon: 'none' })
    }
  },

  /** 比赛已结束后查看球报（补写 manuallyEnded 并跳转） */
  viewReport: function() {
    var self = this
    if (self.data.post && self.data.post.manuallyEnded) {
      wx.redirectTo({ url: '/pages/game-report/game-report?id=' + self.postId })
      return
    }
    self.doEndSession()
  },

  noop: function() {},

  showRules: function() { this.setData({ showRulesSheet: true }) },
  closeRules: function() { this.setData({ showRulesSheet: false }) },

  goBack: function() {
    // 页面栈无上级（分享/直达进入）时 navigateBack 会静默无响应 → 回退到个人中心
    var pages = getCurrentPages()
    if (pages.length > 1) {
      wx.navigateBack()
    } else {
      wx.reLaunch({ url: '/pages/profile/profile' })
    }
  },

  goHome: function() { wx.reLaunch({ url: '/pages/profile/profile' }) },
})
