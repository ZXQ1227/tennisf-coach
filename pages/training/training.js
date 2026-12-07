var app = getApp()
var playerData = require('../../utils/player-data')
var db = wx.cloud.database()

var WEAKNESS_PLAN_MAP = {
  '正手不稳': { title: '正手稳定性训练', sub: '提升正手击球节奏与落点控制', skillKey: 'forehand' },
  '反手偏弱': { title: '反手稳定性训练', sub: '提升反手击球的稳定性和控制力', skillKey: 'backhand' },
  '发球不稳': { title: '发球专项训练', sub: '提升发球稳定性与落点控制', skillKey: 'serve' },
  '二发太短': { title: '二发深度训练', sub: '提升二发落点深度与旋转', skillKey: 'serve' },
  '网前不自信': { title: '网前截击训练', sub: '提升网前判断力与接触点控制', skillKey: 'volley' },
  '步伐跟不上': { title: '步伐专项训练', sub: '提升移位速度与重心控制能力', skillKey: 'footwork' },
  '方向控制差': { title: '落点控制训练', sub: '提升击球方向与目标控制', skillKey: 'forehand' },
  '心理紧张': { title: '比赛专注训练', sub: '建立关键分固定流程', skillKey: 'footwork' },
  '双反':    { title: '双手反手稳定性训练', sub: '强化反手握拍与跟进击球节奏', skillKey: 'backhand' },
  '单反':    { title: '单手反手技术训练',   sub: '提升单反引拍时机与发力链',     skillKey: 'backhand' },
  '反手':    { title: '反手稳定性训练',     sub: '提升反手击球的稳定性和控制力', skillKey: 'backhand' },
  '正手':    { title: '正手稳定性训练',     sub: '提升正手击球节奏与落点控制',   skillKey: 'forehand' },
  '发球':    { title: '发球专项训练',       sub: '提升发球速度与落点精准度',     skillKey: 'serve' },
  '发球无力':{ title: '发球力量训练',       sub: '增强发球爆发力与身体旋转协调', skillKey: 'serve' },
  '截击':    { title: '网前截击训练',       sub: '提升网前判断力与接触点控制',   skillKey: 'volley' },
  '网前':    { title: '网前技术训练',       sub: '加强上网时机判断与截击手感',   skillKey: 'volley' },
  '步伐':    { title: '步伐专项训练',       sub: '提升移位速度与重心控制能力',   skillKey: 'footwork' },
  '步伐慢':  { title: '步伐灵活性训练',     sub: '改善移动效率与脚步灵活性',     skillKey: 'footwork' },
  '移动':    { title: '移动步伐训练',       sub: '强化横向移动与急停启动能力',   skillKey: 'footwork' },
  '下网':    { title: '过网高度控制训练',   sub: '调整击球弧度，减少下网失误',   skillKey: 'forehand' },
  '不会上旋':{ title: '上旋球技术训练',     sub: '掌握正确的拉球动作与旋转发力', skillKey: 'forehand' },
  '高压球':  { title: '高压球专项训练',     sub: '强化头顶球判断与发力节奏',     skillKey: 'highball' },
}

var GOAL_PLAN_MAP = {
  '稳定对拍': { title: '底线稳定性训练', sub: '强化底线对拉节奏与容错率' },
  '提升发球威胁': { title: '发球专项训练', sub: '提升发球速度与落点精准度' },
  '加强正手': { title: '正手稳定性训练', sub: '提升正手击球节奏与落点控制' },
  '改善反手': { title: '反手稳定性训练', sub: '提升反手击球的稳定性和控制力' },
  '提升步伐': { title: '步伐灵活性训练', sub: '提升移步速度与重心稳定性' },
  '学会上旋': { title: '上旋球技术训练', sub: '掌握正确的拉球动作与旋转发力' },
  '建立网前攻击': { title: '上网攻击性训练', sub: '练习上网时机选择与截击手感' },
  '提升比赛胜率': { title: '比赛策略训练', sub: '复盘关键分并建立可执行战术' },
  '稳定对拉': { title: '底线稳定性训练',   sub: '强化底线对拉节奏与容错率' },
  '发球提升': { title: '发球专项训练',     sub: '提升发球速度与落点精准度' },
  '上网截击': { title: '上网攻击性训练',   sub: '练习上网时机选择与截击手感' },
  '步伐改善': { title: '步伐灵活性训练',   sub: '提升移步速度与重心稳定性' },
  '提高稳定性':{ title: '全场稳定性训练',  sub: '减少非受迫性失误，建立技术框架' },
}

var LEVEL_META = {
  '1.5': { label: '入门',   duration: 20 },
  '2.0': { label: '初级',   duration: 25 },
  '2.5': { label: '初中级', duration: 30 },
  '3.0': { label: '中级',   duration: 35 },
  '3.5': { label: '中高级', duration: 40 },
  '4.0': { label: '进阶',   duration: 50 },
  '4.5': { label: '高级',   duration: 60 },
  '5.0': { label: '竞技',   duration: 70 },
}

var WEAKNESS_SKILL_MAP = {
  '双反': 'backhand', '单反': 'backhand', '反手': 'backhand',
  '正手': 'forehand', '下网': 'forehand', '不会上旋': 'forehand',
  '发球': 'serve', '发球无力': 'serve',
  '截击': 'volley', '网前': 'volley',
  '步伐': 'footwork', '步伐慢': 'footwork', '移动': 'footwork',
  '高压球': 'highball',
}

var GOAL_SKILL_MAP = {
  '稳定对拉': ['forehand', 'backhand'],
  '发球提升': ['serve'],
  '上网截击': ['volley'],
  '步伐改善': ['footwork'],
}

/** 两点球面距离（Haversine） */
function _calcDistance(lat1, lng1, lat2, lng2) {
  var R = 6371
  var dLat = (lat2 - lat1) * Math.PI / 180
  var dLng = (lng2 - lng1) * Math.PI / 180
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
          Math.sin(dLng / 2) * Math.sin(dLng / 2)
  var km = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  if (km < 1) return Math.round(km * 1000) + 'm'
  return km.toFixed(1) + 'km'
}

Page({
  data: {
    statusBarHeight: 0,
    hasProfile: false,
    planTitle: '基础稳定性训练',
    planSub: '全面提升击球基础，建立稳定技术框架',
    planBadge: '推荐',
    planDifficulty: '中级',
    planDuration: 30,
    planCalories: 240,
    skillItems: [],
    mySessions: [],
  },

  onLoad: function() {
    var sysInfo = wx.getWindowInfo()
    this.setData({ statusBarHeight: sysInfo.statusBarHeight || 44 })
    this._loadData()
    this._initLocation()
  },

  /**
   * 审核合规：不得在用户浏览前自动触发隐私授权。
   * 仅当用户已同意隐私指引时才自动模糊定位；未同意则静默跳过（球局列表仍正常加载，仅不显示距离）。
   */
  _initLocation: function() {
    var self = this
    wx.getPrivacySetting({
      success: function(res) {
        if (res && !res.needAuthorization) self._fetchUserLocation()
      },
      fail: function() {}
    })
  },

  /** 模糊定位：用于显示球局与当前用户的距离 */
  _fetchUserLocation: function() {
    var self = this
    wx.getFuzzyLocation({
      type: 'gcj02',
      success: function(res) {
        self._userLat = res.latitude
        self._userLng = res.longitude
        self._loadMySessions()
      },
      fail: function() {}
    })
  },

  onShow: function() {
    this._loadData()
    this._loadMySessions()
  },

  _loadData: function() {
    var player = app.globalData.player || {}
    var swingStats = player.swingStats || {}
    var cache = app.globalData.activityCache || {}
    var weaknesses = player.weaknesses || []
    var strengths = player.strengths || []
    var goals = player.goals || []
    var ntrpLevel = player.ntrpLevel || ''
    var techScores = player.techScores || {}

    var hasProfile = !!(player.nickname && (weaknesses.length > 0 || ntrpLevel))

    // ── 技能优先级 ──────────────────────────────
    var weakSkillKeys = {}
    var goalSkillKeys = {}
    var strengthSkillKeys = {}

    weaknesses.forEach(function(w) {
      var k = WEAKNESS_SKILL_MAP[w]; if (k) weakSkillKeys[k] = true
    })
    goals.forEach(function(g) {
      var ks = GOAL_SKILL_MAP[g] || []; ks.forEach(function(k) { goalSkillKeys[k] = true })
    })
    strengths.forEach(function(s) {
      var k = WEAKNESS_SKILL_MAP[s]; if (k) strengthSkillKeys[k] = true
    })
    // techScores 低于 50 也标为重点
    var scoreKeys = ['forehand', 'backhand', 'serve', 'footwork', 'volley']
    scoreKeys.forEach(function(k) {
      if (techScores[k] > 0 && techScores[k] < 50) weakSkillKeys[k] = true
    })

    var skillDefs = [
      { key: 'forehand', name: '正手训练',  count: swingStats.fhTotal || 0 },
      { key: 'backhand', name: '反手训练',  count: swingStats.bhTotal || 0 },
      { key: 'serve',    name: '发球训练',  count: swingStats.svTotal || 0 },
      { key: 'volley',   name: '截击训练',  count: swingStats.vlTotal || 0 },
      { key: 'highball', name: '高压球训练', count: 0 },
      { key: 'return', name: '接发训练', count: 0 },
      { key: 'footwork', name: '步伐训练',  count: 0 },
    ]

    var skillItems = skillDefs.map(function(s) {
      var isPriority = !!weakSkillKeys[s.key]
      var isGoal = !!goalSkillKeys[s.key]
      var isStrength = !!strengthSkillKeys[s.key] && !isPriority
      var sortScore = isPriority ? 3 : (isGoal ? 2 : (isStrength ? 0 : 1))
      return Object.assign({}, s, { isPriority: isPriority, isGoal: isGoal, isStrength: isStrength, _sort: sortScore })
    })
    skillItems.sort(function(a, b) { return b._sort - a._sort })

    // ── 推荐计划：直接读取首页「当前重点提升」，确保一致 ──
    var SKILL_PLAN = {
      forehand:  { title: '正手稳定性训练', sub: '提升正手击球节奏与落点控制' },
      backhand:  { title: '反手稳定性训练', sub: '提升反手击球的稳定性和控制力' },
      serve:     { title: '发球专项训练',   sub: '提升发球速度与落点精准度' },
      volley:    { title: '网前截击训练',   sub: '提升网前判断力与接触点控制' },
      footwork:  { title: '步伐专项训练',   sub: '提升移位速度与重心控制能力' },
      highball:  { title: '高压球专项训练', sub: '强化头顶球判断与发力节奏' },
    }
    // 优先读首页算好的 currentFocus，没有则用 skillItems 第一名兜底
    var focus = app.globalData.currentFocus
    var focusKey = focus ? focus.skillKey : (skillItems[0] && skillItems[0].key)
    var topPlan = SKILL_PLAN[focusKey] || { title: '基础稳定性训练', sub: '全面提升击球基础，建立稳定技术框架' }

    var planTitle = topPlan.title
    var planSub = topPlan.sub
    // 无档案/未登录用户展示通用「推荐」计划（先浏览体验，登录后才有「当前重点」个性化推荐）
    var planBadge = hasProfile ? '当前重点' : '推荐'

    // aiTrainingFocus 覆盖（来自 DeepSeek 画像的专属推荐优先）
    if (player.aiTrainingFocus) {
      planTitle = player.aiTrainingFocus
      planSub = '基于你的球员档案量身定制'
      planBadge = '专属推荐'
    }

    // ── 难度 / 时长 ──────────────────────────────
    var levelMeta = LEVEL_META[ntrpLevel] || { label: '中级', duration: 30 }
    var planCalories = Math.round(levelMeta.duration * 8)

    this.setData({
      hasProfile: hasProfile,
      skillItems: skillItems,
      planTitle: planTitle,
      planSub: planSub,
      planBadge: planBadge,
      planDifficulty: levelMeta.label,
      planDuration: levelMeta.duration,
      planCalories: planCalories,
    })
    if (hasProfile) this._loadEvidencePlan()
  },

  _loadEvidencePlan: async function() {
    try {
      var result = await playerData.request('recommend', { options: {} })
      this.setData({ planTitle: result.plan.title, planSub: result.plan.reason, planBadge: '档案建议', planDuration: result.plan.durationMin, planDifficulty: result.plan.mode === 'calibration' ? '建立基线' : '同协议练习' })
    } catch (error) { this.setData({ planBadge: '待更新', planSub: error.message }) }
  },

  goBack: function() {
    // 页面栈无上级（分享/直达进入）时 navigateBack 会静默无响应 → 回退到个人中心
    var pages = getCurrentPages()
    if (pages.length > 1) {
      wx.navigateBack()
    } else {
      wx.reLaunch({ url: '/pages/profile/profile' })
    }
  },

  goSetup: function() {
    if (!app.requireAuth()) return
    wx.navigateTo({ url: '/pages/setup/setup?isEdit=true' })
  },

  startFreeTraining: function() {
    if (!app.requireAuth()) return
    var name = this.data.planTitle || '自由训练'
    wx.navigateTo({ url: '/pages/training-prep/training-prep?type=free&name=' + encodeURIComponent(name) })
  },

  startSkillTraining: function(e) {
    if (!app.requireAuth()) return
    var key = e.currentTarget.dataset.key
    var names = {
      forehand: '正手稳定性训练', backhand: '反手稳定性训练',
      serve: '发球力量训练', volley: '截击训练',
      highball: '高压球训练', footwork: '步伐训练', return: '接发训练',
    }
    var name = names[key] || '技术训练'
    wx.navigateTo({ url: '/pages/training-prep/training-prep?type=' + key + '&name=' + encodeURIComponent(name) })
  },

  _loadMySessions: async function() {
    try {
      var res = await wx.cloud.callFunction({ name: 'getMyActivity' })
      var result = (res && res.result) || {}
      var all = (result.created || []).concat(result.joined || [])
      if (!this._myOpenid) {
        try {
          var oidRes = await wx.cloud.callFunction({ name: 'getOpenId' })
          this._myOpenid = (oidRes && oidRes.result && oidRes.result.openid) || ''
        } catch(e) { this._myOpenid = '' }
      }
      var myOpenid = this._myOpenid
      var userLat = this._userLat, userLng = this._userLng
      var sessions = all.map(function(p) {
        var processed = app.processPost(p)
        // 球局位置距离（有模糊定位且球局有坐标时显示）
        if (userLat && userLng && processed.locationLat && processed.locationLng) {
          processed.distanceText = _calcDistance(userLat, userLng, processed.locationLat, processed.locationLng)
        }
        return processed
      }).filter(function(p) {
        // 仅展示未结束球局（getMyActivity 已限定为当前用户创建/已加入）
        var code = p.gameStatus && p.gameStatus.code
        if (code === 'finished' || code === 'cancelled') return false
        // 过滤已退出的球局：退出时（cancelJoin）会从 joinerOpenids 移除本人 openid
        if (myOpenid) {
          return (p.joinerOpenids || []).indexOf(myOpenid) !== -1
        }
        return true  // 拿不到 openid 时不过滤，避免误杀
      })
      sessions.sort(function(a, b) {
        return ((b.gameTimestamp || 0) - (a.gameTimestamp || 0))
      })
      this.setData({ mySessions: sessions.slice(0, 5) })
    } catch(e) {
      this.setData({ mySessions: [] })
    }
  },

  goCreateSession: function() {
    if (!app.requireAuth()) return
    wx.navigateTo({ url: '/pages/post/post' })
  },

  goQuickMatch: async function() {
    if (!app.requireAuth()) return
    var player = app.globalData.player || {}
    var nickname = player.nickname || wx.getStorageSync('nickname') || '球友'

    wx.showLoading({ title: '创建比赛中...' })
    try {
      var now = new Date()
      var pad = function(n) { return String(n).padStart(2, '0') }
      var dateStr = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
      var timeStr = pad(now.getHours()) + ':' + pad(now.getMinutes())

      var openidRes = await wx.cloud.callFunction({ name: 'getOpenId' }).catch(function() { return null })
      var openid = (openidRes && openidRes.result && openidRes.result.openid) || ''

      var addRes = await db.collection('posts').add({
        data: {
          nickname: nickname,
          creatorNickname: nickname,
          location: '快速比赛',
          date: dateStr,
          time: timeStr,
          gameTimestamp: now.getTime(),
          estimatedDuration: 120,
          need: 2,
          level: 'intermediate',
          matchType: 'singles',
          courtType: 'hard',
          indoor: false,
          fee: 'free',
          joined: 1,
          joiners: [nickname],
          joinerOpenids: openid ? [openid] : [],
          recruitingOpen: true,
          cancelled: false,
          createdAt: db.serverDate()
        }
      })
      wx.hideLoading()
      if (addRes && addRes._id) {
        wx.navigateTo({ url: '/pages/tennis-mode/tennis-mode?id=' + addRes._id })
      }
    } catch(e) {
      wx.hideLoading()
      wx.showToast({ title: '创建失败，请重试', icon: 'none' })
    }
  },

  goSessionDetail: function(e) {
    var id = e.currentTarget.dataset.id
    // 实战训练卡片直接进入实况计分页
    wx.navigateTo({ url: '/pages/tennis-mode/tennis-mode?id=' + id })
  },
})
