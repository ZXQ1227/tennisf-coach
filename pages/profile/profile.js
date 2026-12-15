var app = getApp()
var playerData = require('../../utils/player-data')
var identity = require('../../utils/player-identity')
var gearHealth = require('../../utils/gear-health')
var db = wx.cloud.database()

var SKILL_ORDER = [
  { key: 'serve',    name: '发球', en: 'SERVE',    protocolName: '二发入区校准',     condition: '同一侧发球区以二发动作发球，落入正确发球区记成功。' },
  { key: 'forehand', name: '正手', en: 'FOREHAND', protocolName: '正手目标区校准',   condition: '固定慢速喂球，击球落入对方单打场后半区记成功。' },
  { key: 'backhand', name: '反手', en: 'BACKHAND', protocolName: '反手目标区校准',   condition: '固定慢速喂球，反手击球落入对方单打场后半区记成功。' },
  { key: 'return',   name: '接发', en: 'RETURN',   protocolName: '接发入区校准',     condition: '固定慢速发球，将回球稳定送回对方单打场后半区记成功。' },
  { key: 'volley',   name: '网前', en: 'VOLLEY',   protocolName: '网前截击目标',     condition: '站于发球线前固定中速喂球，截击落入对方单打深区记成功。' },
  { key: 'footwork', name: '步伐', en: 'FOOTWORK', protocolName: '分腿移位回位校准', condition: '底线中点分腿垫步启动，向左右边线折返触点并稳定回位记成功。' }
]

// ── 今日推荐计划逻辑 (与 training.js 共用同一套映射) ──────────
var _WEAKNESS_PLAN = {
  '正手不稳': { title: '正手稳定性训练', sub: '提升正手击球节奏与落点控制' },
  '反手偏弱': { title: '反手稳定性训练', sub: '提升反手击球的稳定性和控制力' },
  '发球不稳': { title: '发球专项训练', sub: '提升发球稳定性与落点控制' },
  '二发太短': { title: '二发深度训练', sub: '提升二发落点深度与旋转' },
  '网前不自信': { title: '网前截击训练', sub: '提升网前判断力与接触点控制' },
  '步伐跟不上': { title: '步伐专项训练', sub: '提升移位速度与重心控制能力' },
  '方向控制差': { title: '落点控制训练', sub: '提升击球方向与目标控制' },
  '心理紧张': { title: '比赛专注训练', sub: '建立发球前与关键分的固定流程' },
  '双反':    { title: '双手反手稳定性训练', sub: '强化反手握拍与跟进击球节奏' },
  '单反':    { title: '单手反手技术训练',   sub: '提升单反引拍时机与发力链' },
  '反手':    { title: '反手稳定性训练',     sub: '提升反手击球的稳定性和控制力' },
  '正手':    { title: '正手稳定性训练',     sub: '提升正手击球节奏与落点控制' },
  '发球':    { title: '发球专项训练',       sub: '提升发球速度与落点精准度' },
  '发球无力':{ title: '发球力量训练',       sub: '增强发球爆发力与身体旋转协调' },
  '截击':    { title: '网前截击训练',       sub: '提升网前判断力与接触点控制' },
  '网前':    { title: '网前技术训练',       sub: '加强上网时机判断与截击手感' },
  '步伐':    { title: '步伐专项训练',       sub: '提升移位速度与重心控制能力' },
  '步伐慢':  { title: '步伐灵活性训练',     sub: '改善移动效率与脚步灵活性' },
  '移动':    { title: '移动步伐训练',       sub: '强化横向移动与急停启动能力' },
  '下网':    { title: '过网高度控制训练',   sub: '调整击球弧度，减少下网失误' },
  '不会上旋':{ title: '上旋球技术训练',     sub: '掌握正确的拉球动作与旋转发力' },
  '高压球':  { title: '高压球专项训练',     sub: '强化头顶球判断与发力节奏' },
}
var _GOAL_PLAN = {
  '稳定对拍': { title: '底线稳定性训练', sub: '强化底线对拉节奏与容错率' },
  '提升发球威胁': { title: '发球专项训练', sub: '提升发球速度与落点精准度' },
  '加强正手': { title: '正手稳定性训练', sub: '提升正手击球节奏与落点控制' },
  '改善反手': { title: '反手稳定性训练', sub: '提升反手击球的稳定性和控制力' },
  '提升步伐': { title: '步伐灵活性训练', sub: '提升移步速度与重心稳定性' },
  '学会上旋': { title: '上旋球技术训练', sub: '掌握正确的拉球动作与旋转发力' },
  '建立网前攻击': { title: '上网攻击性训练', sub: '练习上网时机选择与截击手感' },
  '提升比赛胜率': { title: '比赛策略训练', sub: '复盘关键分并建立可执行战术' },
  '稳定对拉': { title: '底线稳定性训练',  sub: '强化底线对拉节奏与容错率' },
  '发球提升': { title: '发球专项训练',    sub: '提升发球速度与落点精准度' },
  '上网截击': { title: '上网攻击性训练',  sub: '练习上网时机选择与截击手感' },
  '步伐改善': { title: '步伐灵活性训练',  sub: '提升移步速度与重心稳定性' },
  '提高稳定性':{ title: '全场稳定性训练', sub: '减少非受迫性失误，建立技术框架' },
}
var _LEVEL_META = {
  '1.5': { label: '入门', duration: 20 }, '2.0': { label: '初级', duration: 25 },
  '2.5': { label: '初中级', duration: 30 }, '3.0': { label: '中级', duration: 35 },
  '3.5': { label: '中高级', duration: 40 }, '4.0': { label: '进阶', duration: 50 },
  '4.5': { label: '高级', duration: 60 }, '5.0': { label: '竞技', duration: 70 },
}

// NTRP 等级对应的综合评分区间（用于计算成长进度）
var _NTRP_SCORE_RANGE = {
  '1.5': { min: 10, max: 20 },
  '2.0': { min: 20, max: 32 },
  '2.5': { min: 32, max: 45 },
  '3.0': { min: 45, max: 58 },
  '3.5': { min: 58, max: 72 },
  '4.0': { min: 72, max: 85 },
  '4.5': { min: 85, max: 92 }, '5.0': { min: 92, max: 99 },
}

// NTRP 等级顺序（用于确定下一级）
var _NTRP_ORDER = ['1.5', '2.0', '2.5', '3.0', '3.5', '4.0', '4.5', '5.0']

var LEVEL_MAP = {
  beginner: { label: '新手', range: '2.0-2.5', color: '#4ECDC4' },
  intermediate: { label: '进阶', range: '3.0-3.5', color: '#F7B731' },
  advanced: { label: '竞技', range: '4.0+', color: '#FF6B6B' }
}

var STYLE_LABEL = {
  steady: '稳健型', aggressive: '进攻型', allround: '全能型', defensive: '防守型'
}


Page({
  data: {
    player: null,
    dynamicProfile: null,
    dynamicPlan: null,
    capabilityRows: [],
    visibleCapabilityRows: [],
    capabilitiesExpanded: false,
    profileStatusText: '',
    pendingSyncText: '',
    hasProfile: false,
    nickname: '',
    avatarUrl: '',
    avatarColor: '#2BB673',
    levelInfo: null,
    styleLabel: '',
    bio: '',
    overallScore: 0,
    scoreChange: 0,
    ntrpProgress: 0,         // NTRP 等级成长进度百分比
    nextNTRP: '',            // 下一级 NTRP 等级
    suggestUpgrade: false,   // 是否建议升级
    ntrpProgressDisplay: '', // 进度显示文字 如 "72%"
    ntrpLevelLabel: '',     // 当前等级标签 如 "初中级"
    remainToUpgrade: 0,     // 距升级还差多少
    growthSnapshotCount: 0,
    growthPoints: [],
    growthMilestones: [],
    growthViewStart: 13,
    growthHasData: false,
    currentFocus: null,
    growthEventPopup: null,
    totalGames: 0,
    monthlyGames: 0,
    streak: 0,
    totalHoursNum: '0',
    totalHoursUnit: '小时',
    totalHoursDisplay: '--',
    hoursChangeStr: '',
    hoursChangeColor: 'rgba(255,255,255,0.4)',
    lastActiveLabel: '',
    isActiveToday: false,
    homeCourt: '',
    partners: [],
    likedPartners: {},
    partnerNotes: {},
    noteSheetOpen: false,
    activeNotePartner: '',
    noteInput: '',
    recentGames: [],
    activeSessions: [],
    weeklyDays: [],
    heatmapWeeks: [],
    showDaySheet: false,
    daySheetDate: '',
    daySheetGames: [],
    loading: true,
    invites: [],
    inviteCount: 0,
    showInviteSheet: false,
    quickRecordOpen: false,
    qrFormat: 'singles',
    qrScoreA: 6,
    qrScoreB: 4,
    qrOpponent: '',
    qrPartner: '',
    qrLocation: '',
    qrSubmitting: false,
    swingStats: { fhTotal: 0, bhTotal: 0, svTotal: 0, vlTotal: 0, sessions: 0, lastSession: null },
    swingChartData: { series: [], labels: ['周日','周一','周二','周三','周四','周五','周六'], todayIdx: 0, maxVal: 100, hasData: false },
    statusBarHeight: 0,
    // 首页改版：自定义导航栏（与胶囊对齐）
    navBarTop: 44, navBarHeight: 44, navBarRightPad: 96, navBarTotal: 88,
    // HeroStage
    stageImage: '/images/identity/avatar-male.jpg',
    attrLabel: '',
    heroGearCards: [],
    // 进行中比赛 / 开始打球弹窗 / 我的表现 / 最近记录
    ongoingMatch: null,
    playSheetOpen: false,
    recentMatchCount: 0,
    recentTrainCount: 0,
    perfColdStart: true,
    recentRecordItems: [],
    weeklyCount: 0,
    swingTotal: 0,
    todayDateText: '',
    todayPlan: { title: '基础稳定性训练', sub: '全面提升击球基础', badge: '今日推荐', difficulty: '中级', duration: 30, calories: 240 },
    todaySessionInfo: null,
    copied: false,
    showPrivacy: false,
    // Player Identity 状态
    avatarProfile: null,
    equipped: null,
    playerLoadout: { revision: 0, accessoryIds: [] },
    gearSlots: [],
    gearQuickAlert: null,
    skillCards: [],
    observedSkillCount: 0,
    skillRadarImg: '',
    // 快捷换装 Sheet
    gearSheetOpen: false,
    gearSheetSlot: 'racket',
    gearSheetTitle: '',
    gearSheetOptions: [],
    gearSheetSwitching: false,
    // 技能观测详情 Sheet
    skillDetailOpen: false,
    activeSkillDetail: null,
  },

  onLoad: function() {
    this._profileDisposed = false
    var nav = this._computeNavBar()
    this.setData({
      statusBarHeight: nav.statusBarHeight,
      navBarTop: nav.navBarTop,
      navBarHeight: nav.navBarHeight,
      navBarRightPad: nav.navBarRightPad,
      navBarTotal: nav.navBarTotal
    })
    // 「复制链接」会调用剪贴板隐私接口，本页必须挂载隐私弹窗回调，
    // 否则未授权时调用会一直 pending（无 success 也无 fail）→ 点了没反应
    app.bindPrivacyPopup(this)
    var self = this
    this._networkHandler = function(status) {
      if (status.isConnected && self._visible && self.data.hasProfile) self.refreshDynamicProfile()
    }
    wx.onNetworkStatusChange(this._networkHandler)
  },

  // ── 隐私授权弹窗 ──
  onAgreePrivacy: function() {
    app.resolvePrivacy(this, 'profile-privacy-agree-btn')
  },

  onDenyPrivacy: function() {
    app.rejectPrivacy(this, '未授权剪贴板，无法自动复制')
  },

  onShow: function() {
    this._visible = true
    var player = app.globalData.player
    var hasProfile = !!(player && player.nickname)
    var nickname = hasProfile ? player.nickname : ''
    var COLORS = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B']
    var avatarColor = nickname ? COLORS[nickname.charCodeAt(nickname.length - 1) % COLORS.length] : '#2BB673'
    var levelInfo = hasProfile ? (LEVEL_MAP[player.level] || LEVEL_MAP.intermediate) : null
    var styleLabel = hasProfile ? (STYLE_LABEL[player.playStyle] || '') : ''
    var likedPartners = wx.getStorageSync('likedPartners') || {}
    var partnerNotes = wx.getStorageSync('partnerNotes') || {}

    var DAYNAMES_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    var todayDateText = DAYNAMES_FULL[new Date().getDay()]
    this.setData({
      player: player || null,
      hasProfile: hasProfile,
      nickname: nickname,
      avatarUrl: (player && player.avatarUrl) || '',
      avatarColor: avatarColor,
      levelInfo: levelInfo,
      styleLabel: styleLabel,
      bio: (player && player.bio) || '',
      todayDateText: todayDateText,
    })
    this._syncPlayerIdentity(player)
    var now = Date.now()
    var stale = !this._lastLoadTs || (now - this._lastLoadTs) > 5000 || app.globalData.activityStale
    if (hasProfile) {
      this.refreshDynamicProfile()
      this._refreshLatestPlayerIdentity()
    } else {
      this._buildSkillCards(null)
    }
    if (stale) {
      this._lastLoadTs = now
      if (hasProfile) {
        this.loadActivity()
        this.loadInvites()
      } else {
        this._buildEmptyWeeklyDays()
      }
    }
  },

  _refreshLatestPlayerIdentity: function() {
    var self = this
    wx.cloud.callFunction({ name: 'getPlayer' }).then(function(res) {
      if (self._profileDisposed) return
      var latest = res && res.result && res.result.player
      if (!latest || !latest.nickname) return
      // 防止刚保存的新形象被稍早发出的云端读请求覆盖
      var localAv = app.globalData.player && app.globalData.player.avatarProfile
      var remoteAv = latest.avatarProfile
      if (localAv && localAv.updatedAt && (!remoteAv || (remoteAv.updatedAt || 0) < localAv.updatedAt)) {
        latest = Object.assign({}, latest, { avatarProfile: localAv })
      }
      app.globalData.player = latest
      try { wx.setStorageSync('playerProfile', latest) } catch (e) {}
      self.setData({ player: latest })
      self._syncPlayerIdentity(latest)
    }).catch(function() {})
  },

  _syncPlayerIdentity: function(player) {
    var resolved = identity.resolvePlayerIdentity(player)
    var eq = resolved.equipped
    var healthReport = gearHealth.computeGearHealthReport(
      resolved.gear,
      [],
      (player && Array.isArray(player.bodyCheckins)) ? player.bodyCheckins : [],
      Date.now(),
      resolved.loadout
    )
    var primaryRacketHealth = healthReport.primaryRacket ? healthReport.primaryRacket.health : null
    var gearQuickAlert = healthReport.injuryAlert || (healthReport.alerts && healthReport.alerts[0]) || null

    var accSummary = eq.accessories && eq.accessories.length
      ? eq.accessories.map(function(a) { return a.displayTitle }).join(' · ')
      : ''
    var firstAcc = eq.accessories && eq.accessories[0] ? eq.accessories[0] : null

    var slots = [
      {
        slot: 'racket',
        label: '球拍',
        icon: '🎾',
        large: true,
        equipped: !!eq.racket,
        title: eq.racket ? eq.racket.displayTitle : '未装备球拍',
        sub: eq.racket ? (eq.racket.displaySubtitle || eq.racket.assetMapping.seriesLabel) : '点击添加你的真实球拍',
        primaryColor: eq.racket ? eq.racket.assetMapping.primaryColor : '#1E6B4B',
        accentColor: eq.racket ? eq.racket.assetMapping.accentColor : '#252B28',
        image: eq.racket ? eq.racket.assetMapping.displayImage : '/images/identity/gear-racket-blade.jpg',
        matchLabel: eq.racket ? eq.racket.assetMapping.shortMatchLabel : '',
        matchTone: eq.racket ? eq.racket.assetMapping.matchTone : 'dim',
        statusHint: primaryRacketHealth && primaryRacketHealth.status !== 'unset'
          ? (primaryRacketHealth.status === 'overdue' ? '建议换线' : (primaryRacketHealth.status === 'warn' ? '临近掉磅' : '球线良好'))
          : '',
        statusTone: primaryRacketHealth ? primaryRacketHealth.status : ''
      },
      {
        slot: 'shoe',
        label: '球鞋',
        icon: '👟',
        large: true,
        equipped: !!eq.shoes,
        title: eq.shoes ? eq.shoes.displayTitle : '未装备球鞋',
        sub: eq.shoes ? (eq.shoes.displaySubtitle || eq.shoes.assetMapping.seriesLabel) : '点击添加你的球场战靴',
        primaryColor: eq.shoes ? eq.shoes.assetMapping.primaryColor : '#F5F7F5',
        accentColor: eq.shoes ? eq.shoes.assetMapping.accentColor : '#1E3A5F',
        image: eq.shoes ? eq.shoes.assetMapping.displayImage : '/images/identity/gear-outfit-shoes.jpg',
        matchLabel: eq.shoes ? eq.shoes.assetMapping.shortMatchLabel : '',
        matchTone: eq.shoes ? eq.shoes.assetMapping.matchTone : 'dim',
        statusHint: '',
        statusTone: ''
      },
      {
        slot: 'top',
        label: '上装',
        icon: '👕',
        large: false,
        equipped: !!eq.top,
        title: eq.top ? eq.top.displayTitle : '默认上装',
        sub: eq.top ? (eq.top.colorway || '已穿戴') : '快速选款式配色',
        primaryColor: eq.top ? eq.top.assetMapping.primaryColor : '#F5F7F5',
        accentColor: eq.top ? eq.top.assetMapping.accentColor : '#B2FF33',
        matchLabel: eq.top ? eq.top.assetMapping.shortMatchLabel : '',
        matchTone: eq.top ? eq.top.assetMapping.matchTone : 'dim'
      },
      {
        slot: 'bottom',
        label: '下装',
        icon: '🩳',
        large: false,
        equipped: !!eq.bottom,
        title: eq.bottom ? eq.bottom.displayTitle : '默认下装',
        sub: eq.bottom ? (eq.bottom.colorway || '已穿戴') : '快速选款式配色',
        primaryColor: eq.bottom ? eq.bottom.assetMapping.primaryColor : '#252B28',
        accentColor: eq.bottom ? eq.bottom.assetMapping.accentColor : '#B2FF33',
        matchLabel: eq.bottom ? eq.bottom.assetMapping.shortMatchLabel : '',
        matchTone: eq.bottom ? eq.bottom.assetMapping.matchTone : 'dim'
      },
      {
        slot: 'accessory',
        label: '配件',
        icon: '🧢',
        large: false,
        equipped: !!firstAcc,
        title: accSummary || '未佩戴配件',
        sub: firstAcc ? ('已佩戴 ' + eq.accessories.length + ' 件') : '球帽/发带/护腕/球袜',
        primaryColor: firstAcc ? firstAcc.assetMapping.primaryColor : '#F5F7F5',
        accentColor: firstAcc ? firstAcc.assetMapping.accentColor : '#B2FF33',
        matchLabel: firstAcc ? firstAcc.assetMapping.shortMatchLabel : '',
        matchTone: firstAcc ? firstAcc.assetMapping.matchTone : 'dim'
      }
    ]

    var heroGearCards = slots.filter(function(s) { return s.large }).map(function(s) {
      return { slot: s.slot, label: s.label, title: s.equipped ? s.title : ('未装备' + s.label), image: s.image }
    })
    var genderLabel = resolved.avatarProfile.genderPresentation === 'female' ? '女子球员' : '男子球员'
    var playStyleLabel = player && STYLE_LABEL[player.playStyle] ? STYLE_LABEL[player.playStyle] : ''
    var attrLabel = playStyleLabel ? (genderLabel + ' · ' + playStyleLabel) : genderLabel
    this._resolvedGear = resolved.gear
    this.setData({
      avatarProfile: resolved.avatarProfile,
      equipped: eq,
      playerLoadout: resolved.loadout,
      gearSlots: slots,
      gearQuickAlert: gearQuickAlert,
      stageImage: resolved.stageImage,
      attrLabel: attrLabel,
      heroGearCards: heroGearCards
    })
  },

  _buildSkillCards: function(profile) {
    var caps = (profile && profile.capabilities) || {}
    var cards = SKILL_ORDER.map(function(meta) {
      var cap = caps[meta.key]
      var metric = cap && Array.isArray(cap.metrics) && cap.metrics[0] ? cap.metrics[0] : null
      var hasMetric = !!(metric && Number.isFinite(metric.denominator) && metric.denominator > 0)
      var pct = hasMetric ? Math.max(0, Math.min(100, Math.round((Number(metric.numerator) || 0) / metric.denominator * 100))) : 0
      return {
        key: meta.key,
        name: meta.name,
        en: meta.en,
        protocolName: meta.protocolName,
        condition: meta.condition,
        hasMetric: hasMetric,
        pct: pct,
        numerator: hasMetric ? (Number(metric.numerator) || 0) : 0,
        denominator: hasMetric ? (Number(metric.denominator) || 0) : 0,
        sessions: hasMetric ? (Number(metric.sessions) || 1) : 0,
        freshness: hasMetric ? (metric.freshness === 'stale' ? 'stale' : 'fresh') : 'none',
        sampleText: hasMetric
          ? (metric.numerator + '/' + metric.denominator + ' · ' + metric.sessions + '次' + (metric.freshness === 'stale' ? ' · 建议复测' : ''))
          : '待建立记录'
      }
    })
    var observedCount = cards.filter(function(c) { return c.hasMetric }).length
    var self = this
    this.setData({
      skillCards: cards,
      observedSkillCount: observedCount
    }, function() {
      self._drawSkillRadar(cards)
      self._syncPerfCard()
    })
  },

  _drawSkillRadar: function(cards) {
    if (!wx.createSelectorQuery || !Array.isArray(cards) || !cards.length) return
    var self = this
    try {
      var query = wx.createSelectorQuery()
      query.select('#home-skill-radar').fields({ node: true, size: true }).exec(function(res) {
        if (!res || !res[0] || !res[0].node) return
        var canvas = res[0].node
        var width = res[0].width || 220
        var height = res[0].height || 220
        var dpr = (wx.getWindowInfo && wx.getWindowInfo().pixelRatio) || 2
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
        var ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.scale(dpr, dpr)
        ctx.clearRect(0, 0, width, height)

        var cx = width / 2
        var cy = height / 2
        var r = Math.min(width, height) * 0.34
        var n = cards.length

        function pt(idx, ratio) {
          var angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n
          return { x: cx + Math.cos(angle) * r * ratio, y: cy + Math.sin(angle) * r * ratio }
        }

        // 3 层六边形网格
        ;[0.33, 0.66, 1].forEach(function(lv) {
          ctx.beginPath()
          for (var i = 0; i < n; i++) {
            var p = pt(i, lv)
            if (i === 0) ctx.moveTo(p.x, p.y)
            else ctx.lineTo(p.x, p.y)
          }
          ctx.closePath()
          ctx.strokeStyle = lv === 1 ? 'rgba(178, 255, 51, 0.24)' : 'rgba(255, 255, 255, 0.09)'
          ctx.lineWidth = 1
          ctx.stroke()
        })

        // 轴线与标签
        for (var i = 0; i < n; i++) {
          var end = pt(i, 1)
          ctx.beginPath()
          ctx.moveTo(cx, cy)
          ctx.lineTo(end.x, end.y)
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
          ctx.stroke()

          var lp = pt(i, 1.24)
          ctx.font = 'bold 11px sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = cards[i].hasMetric ? '#B2FF33' : 'rgba(255, 255, 255, 0.45)'
          ctx.fillText(cards[i].name, lp.x, lp.y)
        }

        // 仅针对真实已观测数据绘制荧光绿多边形（未观测项保持 0.08 基底提示不造假）
        var hasAny = cards.some(function(c) { return c.hasMetric })
        if (hasAny) {
          ctx.beginPath()
          for (var k = 0; k < n; k++) {
            var ratio = cards[k].hasMetric ? Math.max(0.14, cards[k].pct / 100) : 0.08
            var v = pt(k, ratio)
            if (k === 0) ctx.moveTo(v.x, v.y)
            else ctx.lineTo(v.x, v.y)
          }
          ctx.closePath()
          ctx.fillStyle = 'rgba(178, 255, 51, 0.22)'
          ctx.fill()
          ctx.strokeStyle = '#B2FF33'
          ctx.lineWidth = 2
          ctx.stroke()

          for (var m = 0; m < n; m++) {
            if (!cards[m].hasMetric) continue
            var dot = pt(m, Math.max(0.14, cards[m].pct / 100))
            ctx.beginPath()
            ctx.arc(dot.x, dot.y, 3.5, 0, Math.PI * 2)
            ctx.fillStyle = cards[m].freshness === 'stale' ? '#F7B731' : '#B2FF33'
            ctx.fill()
          }
        }
      })
    } catch (e) {}
  },

  // ── 首页改版：自定义导航栏 / 开始打球弹窗 / 我的表现雷达 ──
  _computeNavBar: function() {
    var win = (wx.getWindowInfo && wx.getWindowInfo()) || {}
    var statusBarHeight = win.statusBarHeight || 44
    var windowWidth = win.windowWidth || 375
    var mbr = null
    try { mbr = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null } catch (e) { mbr = null }
    var top = mbr && mbr.top ? mbr.top : statusBarHeight
    var height = mbr && mbr.height ? mbr.height : 44
    var capsuleLeft = mbr && mbr.left ? mbr.left : (windowWidth - 96)
    var rightPad = Math.max(0, windowWidth - capsuleLeft)
    // 导航栏总高 = 胶囊上沿 + 胶囊高度 + 下侧等距留白，Hero 内容从这条线以下开始布局
    var total = top + height + Math.max(0, top - statusBarHeight)
    return { navBarTop: top, navBarHeight: height, navBarRightPad: rightPad, navBarTotal: total, statusBarHeight: statusBarHeight }
  },

  openPlaySheet: function() {
    if (!app.requireAuth()) return
    this.setData({ playSheetOpen: true })
  },
  closePlaySheet: function() {
    this.setData({ playSheetOpen: false })
  },
  onPlaySheetSelect: function(e) {
    var action = e && e.detail && e.detail.action
    this.closePlaySheet()
    if (action === 'match') this.goQuickMatch()
    else if (action === 'train') this.goEvidenceTraining()
    else if (action === 'record') this.openQuickRecord()
  },

  _syncPerfCard: function() {
    var act = (this.data.dynamicProfile && this.data.dynamicProfile.activity) || {}
    var recentMatchCount = (Number(act.singles28d) || 0) + (Number(act.doubles28d) || 0)
    var recentTrainCount = Number(act.trainingSessions28d) || 0
    var perfColdStart = recentMatchCount === 0 && recentTrainCount === 0
    this.setData({ recentMatchCount: recentMatchCount, recentTrainCount: recentTrainCount, perfColdStart: perfColdStart })
    var self = this
    setTimeout(function() { self._drawPerfRadar(self.data.skillCards, self.data.perfColdStart) }, 60)
  },

  // 六维雷达：Canvas 2D，dpr 高清适配；顺时针 发球 / 正手 / 反手 / 接发 / 网前 / 步伐
  _drawPerfRadar: function(cards, coldStart) {
    if (!wx.createSelectorQuery) return
    var list = (Array.isArray(cards) && cards.length === 6)
      ? cards
      : SKILL_ORDER.map(function(m) { return Object.assign({ hasMetric: false, pct: 0, freshness: 'none' }, m) })
    try {
      wx.createSelectorQuery().select('#perf-radar').fields({ node: true, size: true }).exec(function(res) {
        if (!res || !res[0] || !res[0].node) return
        var canvas = res[0].node
        var width = res[0].width || 130
        var height = res[0].height || 120
        var dpr = (wx.getWindowInfo && wx.getWindowInfo().pixelRatio) || 2
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
        var ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.scale(dpr, dpr)
        ctx.clearRect(0, 0, width, height)

        var n = 6
        var cx = width / 2
        var cy = height / 2 + 6
        var r = Math.min(width, height) * 0.34
        function pt(idx, ratio) {
          var angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n
          return { x: cx + Math.cos(angle) * r * ratio, y: cy + Math.sin(angle) * r * ratio }
        }
        function trace(fn) {
          ctx.beginPath()
          for (var i = 0; i < n; i++) {
            var p = pt(i, fn(i))
            if (i === 0) ctx.moveTo(p.x, p.y)
            else ctx.lineTo(p.x, p.y)
          }
          ctx.closePath()
        }

        ;[0.33, 0.66, 1].forEach(function(lv) {
          trace(function() { return lv })
          ctx.strokeStyle = lv === 1 ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.08)'
          ctx.lineWidth = 1
          ctx.stroke()
        })
        for (var a = 0; a < n; a++) {
          var end = pt(a, 1)
          ctx.beginPath()
          ctx.moveTo(cx, cy)
          ctx.lineTo(end.x, end.y)
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
          ctx.lineWidth = 1
          ctx.stroke()
        }
        ctx.font = 'bold 10px sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        for (var l = 0; l < n; l++) {
          var lp = pt(l, 1.26)
          ctx.fillStyle = (list[l].hasMetric && !coldStart) ? '#B2FF33' : 'rgba(255, 255, 255, 0.5)'
          ctx.fillText(list[l].name, lp.x, lp.y)
        }

        if (coldStart) {
          // 0 数据冷启动：仅绘制虚线基准轮廓，不填充高亮实心面
          trace(function() { return 1 })
          ctx.setLineDash([4, 3])
          ctx.strokeStyle = 'rgba(178, 255, 51, 0.6)'
          ctx.lineWidth = 1.5
          ctx.stroke()
          ctx.setLineDash([])
          return
        }

        var hasAny = list.some(function(c) { return c.hasMetric })
        if (hasAny) {
          // 仅对真实已观测的同协议命中率绘制实心高亮面；未观测项保持基底，不造假
          trace(function(i) { return list[i].hasMetric ? Math.max(0.14, list[i].pct / 100) : 0.08 })
          ctx.fillStyle = 'rgba(178, 255, 51, 0.24)'
          ctx.fill()
          ctx.strokeStyle = '#B2FF33'
          ctx.lineWidth = 2
          ctx.stroke()
          for (var m = 0; m < n; m++) {
            if (!list[m].hasMetric) continue
            var dot = pt(m, Math.max(0.14, list[m].pct / 100))
            ctx.beginPath()
            ctx.arc(dot.x, dot.y, 3, 0, Math.PI * 2)
            ctx.fillStyle = list[m].freshness === 'stale' ? '#F7B731' : '#B2FF33'
            ctx.fill()
          }
        } else {
          // 有比赛/训练但尚无校准值：实线轮廓，不填充
          trace(function() { return 1 })
          ctx.strokeStyle = 'rgba(178, 255, 51, 0.45)'
          ctx.lineWidth = 1.5
          ctx.stroke()
        }
      })
    } catch (e) {}
  },

  goAvatarEditor: function() {
    wx.navigateTo({ url: '/pages/avatar-editor/avatar-editor' })
  },

  onStageTapSlot: function(e) {
    var slot = (e && e.detail && e.detail.slot) || 'racket'
    this.openGearSlotSheet({ currentTarget: { dataset: { slot: slot } } })
  },

  openGearSlotSheet: function(e) {
    if (!app.requireAuth('/pages/gear/gear')) return
    var slot = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.slot) || 'racket'
    var gear = this._resolvedGear || identity.normalizeGear(null)
    var loadout = this.data.playerLoadout || { revision: 0, accessoryIds: [] }
    var titleMap = { racket: '更换当前球拍', shoe: '更换当前球鞋', top: '更换当前上装', bottom: '更换当前下装', accessory: '佩戴 / 卸下配件' }
    var rawList = slot === 'racket' ? gear.rackets
      : slot === 'shoe' ? gear.shoes
      : slot === 'top' ? gear.apparel.tops
      : slot === 'bottom' ? gear.apparel.bottoms
      : gear.accessories

    var accSet = {}
    ;(loadout.accessoryIds || []).forEach(function(id) { accSet[id] = true })

    var options = (rawList || [])
      .filter(function(item) { return item && item.status !== 'archived' })
      .map(function(item) {
        var equipped = slot === 'racket' ? loadout.racketId === item.id
          : slot === 'shoe' ? loadout.shoesId === item.id
          : slot === 'top' ? loadout.topId === item.id
          : slot === 'bottom' ? loadout.bottomId === item.id
          : !!accSet[item.id]
        return {
          id: item.id,
          title: identity.formatGearTitle(slot, item),
          sub: identity.formatGearSubtitle(slot, item) || (item.assetMapping && item.assetMapping.seriesLabel) || '',
          primaryColor: (item.assetMapping && item.assetMapping.primaryColor) || '#1E6B4B',
          accentColor: (item.assetMapping && item.assetMapping.accentColor) || '#252B28',
          matchLabel: (item.assetMapping && item.assetMapping.shortMatchLabel) || '通用配色',
          matchTone: (item.assetMapping && item.assetMapping.matchTone) || 'muted',
          equipped: equipped
        }
      })

    this.setData({
      gearSheetOpen: true,
      gearSheetSlot: slot,
      gearSheetTitle: titleMap[slot] || '更换装备',
      gearSheetOptions: options
    })
  },

  closeGearSlotSheet: function() {
    this.setData({ gearSheetOpen: false })
  },

  selectQuickEquip: async function(e) {
    if (this.data.gearSheetSwitching) return
    var itemId = e.currentTarget.dataset.id
    var slot = this.data.gearSheetSlot
    var cur = this.data.playerLoadout || { revision: 0, accessoryIds: [] }
    var patch = {}
    if (slot === 'racket') patch.racketId = itemId
    else if (slot === 'shoe') patch.shoesId = itemId
    else if (slot === 'top') patch.topId = itemId
    else if (slot === 'bottom') patch.bottomId = itemId
    else if (slot === 'accessory') {
      var nextIds = (cur.accessoryIds || []).slice()
      var pos = nextIds.indexOf(itemId)
      if (pos >= 0) nextIds.splice(pos, 1)
      else nextIds.push(itemId)
      patch.accessoryIds = nextIds
    }

    this.setData({ gearSheetSwitching: true })
    try {
      var res = await wx.cloud.callFunction({
        name: 'saveGear',
        data: { action: 'saveLoadout', loadout: patch, expectedRevision: cur.revision }
      })
      var result = (res && res.result) || {}
      if (!result.success) throw new Error(result.error || '更新失败')
      var updatedPlayer = Object.assign({}, this.data.player || app.globalData.player || {}, {
        gear: result.gear,
        playerLoadout: result.playerLoadout
      })
      app.globalData.player = updatedPlayer
      try { wx.setStorageSync('playerProfile', updatedPlayer) } catch (err) {}
      this.setData({ player: updatedPlayer, gearSheetSwitching: false, gearSheetOpen: false })
      this._syncPlayerIdentity(updatedPlayer)
      wx.showToast({ title: '角色穿戴已更新', icon: 'success' })
    } catch (err) {
      this.setData({ gearSheetSwitching: false })
      wx.showToast({ title: (err && err.message) || '切换失败，请重试', icon: 'none' })
    }
  },

  goAddSlotGear: function() {
    var slot = this.data.gearSheetSlot || 'racket'
    this.setData({ gearSheetOpen: false })
    wx.navigateTo({ url: '/pages/gear/gear?add=' + slot })
  },

  openSkillDetail: function(e) {
    var key = e.currentTarget.dataset.key
    var found = (this.data.skillCards || []).find(function(c) { return c.key === key })
    if (!found) return
    this.setData({ skillDetailOpen: true, activeSkillDetail: found })
  },

  closeSkillDetail: function() {
    this.setData({ skillDetailOpen: false })
  },

  goCalibrateSkill: function(e) {
    var key = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key)
      || (this.data.activeSkillDetail && this.data.activeSkillDetail.key)
      || 'serve'
    var found = SKILL_ORDER.find(function(s) { return s.key === key }) || SKILL_ORDER[0]
    this.setData({ skillDetailOpen: false })
    wx.navigateTo({
      url: '/pages/training-prep/training-prep?type=' + encodeURIComponent(found.key) + '&name=' + encodeURIComponent(found.protocolName)
    })
  },

  loadDynamicProfile: async function() {
    if (this._profileDisposed) return
    this.setData({ profileStatusText: '正在同步动态档案…' })
    try {
      var result = await playerData.request('recommend', { options: {} })
      if (this._profileDisposed) return
      var labels = { serve: '发球', forehand: '正手', backhand: '反手', return: '接发', volley: '网前', footwork: '步伐', highball: '高压球' }
      var rows = Object.keys(result.profile.capabilities).map(function(key) {
        var capability = result.profile.capabilities[key]
        var metric = capability.metrics[0]
        return {
          key: key,
          name: labels[key] || key,
          hasMetric: !!metric,
          detail: metric ? '同协议 ' + metric.numerator + '/' + metric.denominator + ' · ' + metric.sessions + '次' + (metric.freshness === 'stale' ? ' · 建议复测' : '') : '待建立质量记录'
        }
      })
      this.setData({
        dynamicProfile: result.profile,
        dynamicPlan: result.plan,
        capabilityRows: rows,
        visibleCapabilityRows: this._visibleCapabilities(rows, this.data.capabilitiesExpanded),
        profileStatusText: '已按最新运动记录更新；技术等级保持自评'
      })
      this._buildSkillCards(result.profile)
    } catch (error) {
      if (!this._profileDisposed) {
        this.setData({ profileStatusText: error.message, dynamicProfile: null, dynamicPlan: null, capabilityRows: [], visibleCapabilityRows: [] })
        this._buildSkillCards(null)
      }
    }
  },
  _visibleCapabilities: function(rows, expanded) {
    if (!Array.isArray(rows) || !rows.length) return []
    if (expanded) return rows
    return rows.filter(function(item) { return item.hasMetric }).slice(0, 3)
  },
  toggleCapabilities: function() {
    var next = !this.data.capabilitiesExpanded
    this.setData({
      capabilitiesExpanded: next,
      visibleCapabilityRows: this._visibleCapabilities(this.data.capabilityRows, next)
    })
  },
  openArchiveInfo: function() {
    var scope = (this.data.dynamicProfile && this.data.dynamicProfile.historyScope) || '新模型运动记录及有稳定会话标识的历史训练摘要；旧比赛未批量迁移。'
    wx.showModal({
      title: '档案统计口径',
      content: '训练投入、专项质量观测与 NTRP 自评分开展示，不以训练量自动升级技术等级。' + scope,
      showCancel: false,
      confirmText: '知道了'
    })
  },
  /** Use a fresh profile identity to skip empty queues; refresh again after syncing actual drafts. */
  refreshDynamicProfile: function() {
    if (this._profileRefresh) return this._profileRefresh
    var self = this
    this._profileRefresh = (async function() {
      await self.loadDynamicProfile()
      if (self._profileDisposed || !self.data.dynamicProfile) return
      var synced = 0
      var syncError = ''
      try { synced = await playerData.retryPending(self.data.dynamicProfile.playerId) }
      catch (error) { syncError = '有训练尚未同步：' + error.message + '；联网或返回首页时会自动重试' }
      if (self._profileDisposed) return
      if (synced) await self.loadDynamicProfile()
      if (self._profileDisposed) return
      self.setData({ pendingSyncText: syncError })
      if (synced) self.loadActivity()
    })().finally(function() { self._profileRefresh = null })
    return this._profileRefresh
  },
  onHide: function() { this._visible = false },
  goEvidenceTraining: function() {
    wx.navigateTo({ url: '/pages/training-prep/training-prep?type=free&name=' + encodeURIComponent('档案推荐训练') })
  },

  goLogin: function() { wx.navigateTo({ url: '/pages/login/login' }) },
  goEdit: function() {
    if (!this.data.hasProfile) { wx.navigateTo({ url: '/pages/login/login' }); return }
    wx.navigateTo({ url: '/pages/setup/setup?mode=edit' })
  },
  goTraining: function() {
    wx.navigateTo({ url: '/pages/training/training' })
  },
  goMatches: function() { wx.navigateTo({ url: '/pages/training/training' }) },
  goCreateSession: function() {
    if (!app.requireAuth()) return
    wx.navigateTo({ url: '/pages/post/post' })
  },
  goGear: function() {
    if (!this.data.hasProfile) { wx.navigateTo({ url: '/pages/login/login' }); return }
    wx.navigateTo({ url: '/pages/gear/gear' })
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
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: '创建失败，请重试', icon: 'none' })
    }
  },

  openQuickRecord: function() {
    if (!app.requireAuth()) return
    this.setData({
      quickRecordOpen: true,
      qrFormat: 'singles',
      qrScoreA: 6,
      qrScoreB: 4,
      qrOpponent: '',
      qrPartner: '',
      qrLocation: '',
      qrSubmitting: false,
    })
  },
  closeQuickRecord: function() {
    if (this.data.qrSubmitting) return
    this.setData({ quickRecordOpen: false })
  },
  setQrFormat: function(e) {
    var fmt = e.currentTarget.dataset.format === 'doubles' ? 'doubles' : 'singles'
    this.setData({ qrFormat: fmt })
  },
  stepQrScore: function(e) {
    var side = e.currentTarget.dataset.side
    var delta = Number(e.currentTarget.dataset.delta || 0)
    var key = side === 'B' ? 'qrScoreB' : 'qrScoreA'
    var next = Math.max(0, Math.min(7, (this.data[key] || 0) + delta))
    var patch = {}
    patch[key] = next
    this.setData(patch)
  },
  onQrOpponentInput: function(e) { this.setData({ qrOpponent: e.detail.value }) },
  onQrPartnerInput: function(e) { this.setData({ qrPartner: e.detail.value }) },
  onQrLocationInput: function(e) { this.setData({ qrLocation: e.detail.value }) },
  submitQuickRecord: async function() {
    if (this.data.qrSubmitting) return
    var scoreA = Number(this.data.qrScoreA)
    var scoreB = Number(this.data.qrScoreB)
    if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0 || (scoreA === 0 && scoreB === 0)) {
      wx.showToast({ title: '请输入有效局分', icon: 'none' })
      return
    }
    var player = app.globalData.player || {}
    var nickname = player.nickname || wx.getStorageSync('nickname') || '球友'
    var fmt = this.data.qrFormat === 'doubles' ? 'doubles' : 'singles'
    var opponent = (this.data.qrOpponent || '').trim() || '对手'
    var partner = (this.data.qrPartner || '').trim() || '搭档'
    var location = (this.data.qrLocation || '').trim() || '赛后补录'

    this.setData({ qrSubmitting: true })
    try {
      var openidRes = await wx.cloud.callFunction({ name: 'getOpenId' })
      var openid = (openidRes && openidRes.result && openidRes.result.openid) || ''
      if (!openid) throw new Error('身份校验失败')

      var now = Date.now()
      var dt = new Date(now)
      var pad = function(n) { return String(n).padStart(2, '0') }
      var dateStr = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate())
      var timeStr = pad(dt.getHours()) + ':' + pad(dt.getMinutes())

      var teamA = fmt === 'doubles' ? [nickname, partner] : [nickname]
      var teamB = fmt === 'doubles' ? [opponent, '对手2'] : [opponent]
      var roster = fmt === 'doubles'
        ? [{ name: nickname, openid: openid, accepted: true }, { name: partner, openid: '', accepted: false }, { name: opponent, openid: '', accepted: false }, { name: '对手2', openid: '', accepted: false }]
        : [{ name: nickname, openid: openid, accepted: true }, { name: opponent, openid: '', accepted: false }]

      var addRes = await db.collection('posts').add({
        data: {
          nickname: nickname,
          creatorNickname: nickname,
          location: location,
          date: dateStr,
          time: timeStr,
          gameTimestamp: now - 30 * 60 * 1000,
          estimatedDuration: 30,
          need: fmt === 'doubles' ? 4 : 2,
          level: player.level || 'intermediate',
          matchType: fmt,
          courtType: 'hard',
          indoor: false,
          fee: 'free',
          joined: 1,
          joiners: [nickname],
          joinerOpenids: [openid],
          recruitingOpen: false,
          cancelled: false,
          createdAt: db.serverDate()
        }
      })
      if (!addRes || !addRes._id) throw new Error('创建比赛记录失败')

      var winner = scoreA > scoreB ? 'A' : (scoreB > scoreA ? 'B' : null)
      var liveScore = {
        v: 1,
        matchNo: 1,
        format: fmt,
        ruleMode: 'quick',
        teamA: teamA,
        teamB: teamB,
        roster: roster,
        gameA: 0,
        gameB: 0,
        sets: [{ gamesA: scoreA, gamesB: scoreB }],
        winner: winner,
        matchOver: true,
        status: winner ? 'completed' : 'interrupted',
        points: [],
        pointLog: [],
        perfRecords: [],
        history: [],
        pointCoverage: 'legacy',
        startedAt: now - 30 * 60 * 1000,
        matchEndedAt: now,
        endedAt: now
      }
      var syncRes = await wx.cloud.callFunction({
        name: 'updateLiveScore',
        data: { postId: addRes._id, liveScore: liveScore, finalize: true }
      })
      if (syncRes && syncRes.result && syncRes.result.error) {
        throw new Error(syncRes.result.error)
      }
      this.setData({ quickRecordOpen: false, qrSubmitting: false })
      wx.showToast({ title: '比分已补录，档案已更新', icon: 'none' })
      await this.loadDynamicProfile()
      this.loadActivity()
    } catch (e) {
      this.setData({ qrSubmitting: false })
      wx.showToast({ title: (e && e.message && e.message.length <= 24) ? e.message : '补录失败，请重试', icon: 'none' })
    }
  },
  goTrainingRecords: function() {
    if (!app.hasProfile()) {
      wx.showToast({ title: '请先登录', icon: 'none' })
      return
    }
    wx.navigateTo({ url: '/pages/training-records/training-records' })
  },

  openAICoach: async function() {
    if (!this.data.hasProfile) { wx.navigateTo({ url: '/pages/login/login' }); return }
    var H5_BASE = 'https://zxq1227.github.io/tennisf-coach/coach.html'
    var tokenRes
    try {
      wx.showLoading({ title: '生成安全链接...' })
      tokenRes = await wx.cloud.callFunction({ name: 'generateAIToken' })
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: '链接生成失败，请重试', icon: 'none' })
      return
    }
    wx.hideLoading()
    var token = tokenRes && tokenRes.result && tokenRes.result.token
    if (!token) { wx.showToast({ title: '链接生成失败，请重试', icon: 'none' }); return }
    var url = H5_BASE + '?t=' + encodeURIComponent(token)
    var self = this
    wx.showModal({
      title: '教练助手',
      content: '点击"复制链接"后，在手机浏览器粘贴即可访问教练助手',
      cancelText: '取消',
      confirmText: '复制链接',
      success: function(res) {
        if (!res.confirm) return
        app.copyText(self, url, '链接已复制')
      }
    })
  },

  // ── 教学视频已整合进 coach.html（AI 教练页内），不再单独设入口 ──

  goDetailFromTimeline: function(e) {
    var id = e.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: '/pages/tennis-mode/tennis-mode?id=' + id })
  },

  viewPartner: function(e) {
    var name = e.currentTarget.dataset.name || ''
    if (!name) return
    wx.navigateTo({ url: '/pages/pub-profile/pub-profile?nickname=' + encodeURIComponent(name) })
  },

  invitePartner: function(e) {
    var name = e.currentTarget.dataset.name || ''
    if (name) {
      wx.setStorageSync('postPrefillNote', '约 ' + name + ' 一起打')
      wx.setStorageSync('postPrefillPartner', name)
    }
    wx.navigateTo({ url: '/pages/post/post' })
  },

  likePartner: function(e) {
    var name = e.currentTarget.dataset.name
    var liked = Object.assign({}, this.data.likedPartners)
    if (liked[name]) {
      delete liked[name]
    } else {
      liked[name] = true
      wx.showToast({ title: '已添加喜爱 ❤️', icon: 'none' })
    }
    wx.setStorageSync('likedPartners', liked)
    this.setData({ likedPartners: liked })
  },

  showNoteSheet: function(e) {
    var name = e.currentTarget.dataset.name
    var note = (this.data.partnerNotes || {})[name] || ''
    this.setData({ noteSheetOpen: true, activeNotePartner: name, noteInput: note })
  },

  closeNoteSheet: function() { this.setData({ noteSheetOpen: false }) },

  onNoteInput: function(e) { this.setData({ noteInput: e.detail.value }) },

  clearNote: function() {
    var name = this.data.activeNotePartner
    var notes = Object.assign({}, this.data.partnerNotes)
    delete notes[name]
    wx.setStorageSync('partnerNotes', notes)
    this.setData({ partnerNotes: notes, noteSheetOpen: false })
  },

  submitNote: function() {
    var name = this.data.activeNotePartner
    var note = (this.data.noteInput || '').trim()
    var notes = Object.assign({}, this.data.partnerNotes)
    if (note) { notes[name] = note } else { delete notes[name] }
    wx.setStorageSync('partnerNotes', notes)
    this.setData({ partnerNotes: notes, noteSheetOpen: false })
    if (note) wx.showToast({ title: '备注已保存', icon: 'none' })
  },

  // ── Heatmap ──

  onHeatmapCellTap: function(e) {
    var date = e.currentTarget.dataset.date
    var count = e.currentTarget.dataset.count
    if (!count || count <= 0) return
    var games = (this._gamesByDate && this._gamesByDate[date]) || []
    var parts = date.split('-')
    var label = parts.length >= 3 ? (parseInt(parts[1]) + '月' + parseInt(parts[2]) + '日') : date
    this.setData({ showDaySheet: true, daySheetDate: label, daySheetGames: games })
  },

  closeDaySheet: function() { this.setData({ showDaySheet: false }) },

  noop: function() {},

  // ── Invitations ──

  loadInvites: async function() {
    try {
      var res = await wx.cloud.callFunction({ name: 'getInvitations' })
      var invites = (res && res.result && res.result.invitations) || []
      this.setData({ invites: invites, inviteCount: invites.length })
    } catch(e) { console.error('[profile] loadInvites failed:', e) }
  },

  openInviteSheet: function() { this.setData({ showInviteSheet: true }) },
  closeInviteSheet: function() { this.setData({ showInviteSheet: false }) },

  acceptInvite: async function(e) {
    var inviteId = e.currentTarget.dataset.id
    var fromNickname = e.currentTarget.dataset.from
    var postId = e.currentTarget.dataset.postid
    try {
      await wx.cloud.callFunction({ name: 'respondInvite', data: { inviteId: inviteId, action: 'accept' } })
    } catch(e) { console.error('[profile] acceptInvite failed:', e) }
    var invites = this.data.invites.filter(function(i) { return i._id !== inviteId })
    this.setData({ invites: invites, inviteCount: invites.length, showInviteSheet: false })
    if (postId) {
      // 接受邀请后直接进入实况计分页（未加入时页面提供「加入球局」）
      wx.navigateTo({ url: '/pages/tennis-mode/tennis-mode?id=' + postId })
    } else {
      wx.setStorageSync('postPrefillNote', '约 ' + fromNickname + ' 一起打')
      wx.setStorageSync('postPrefillPartner', fromNickname)
      wx.navigateTo({ url: '/pages/post/post' })
    }
  },

  ignoreInvite: async function(e) {
    var inviteId = e.currentTarget.dataset.id
    try {
      await wx.cloud.callFunction({ name: 'respondInvite', data: { inviteId: inviteId, action: 'ignore' } })
    } catch(e) { console.error('[profile] ignoreInvite failed:', e) }
    var invites = this.data.invites.filter(function(i) { return i._id !== inviteId })
    this.setData({ invites: invites, inviteCount: invites.length })
    if (invites.length === 0) this.setData({ showInviteSheet: false })
  },

  _buildEmptyWeeklyDays: function() {
    var DAYNAMES = ['日', '一', '二', '三', '四', '五', '六']
    var weeklyDays = []
    for (var wi = 6; wi >= 0; wi--) {
      var wd = new Date()
      wd.setDate(wd.getDate() - wi)
      weeklyDays.push({
        date: '', dayName: '周' + DAYNAMES[wd.getDay()],
        count: 0, durationText: '', isToday: wi === 0, hasGame: false
      })
    }
    this.setData({ weeklyDays: weeklyDays, weeklyCount: 0, loading: false })
  },

  loadActivity: async function() {
    app.globalData.activityStale = false
    this.setData({ loading: true })
    try {
      var callRes = await wx.cloud.callFunction({ name: 'getMyActivity' })
      var freshPlayer = this.data.player || {}
      var result = (callRes && callRes.result) || {}
      var created = result.created || []
      var joined = result.joined || []
      var allRaw = created.concat(joined).sort(function(a, b) {
        var ta = (a.createdAt && (a.createdAt.$date || a.createdAt)) || 0
        var tb = (b.createdAt && (b.createdAt.$date || b.createdAt)) || 0
        if (ta && tb) return tb - ta
        return new Date(b.date + ' ' + b.time) - new Date(a.date + ' ' + a.time)
      })

      var pad = function(n) { return String(n).padStart(2, '0') }
      var now = new Date()
      var monthStr = now.getFullYear() + '-' + pad(now.getMonth() + 1)
      var todayStr = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())

      // 提前拉取训练快照，合并到统计数据 + 刷新 globalData
      var scoreSnapshots = []
      var scoreMilestones = []
      try {
        var snapRes = await wx.cloud.callFunction({ name: 'getPlayer' })
        var snapPlayer = (snapRes && snapRes.result && snapRes.result.player) || {}
        if (snapPlayer._id) {
          app.globalData.player = Object.assign({}, app.globalData.player, snapPlayer)
        }
        scoreSnapshots = snapPlayer.scoreSnapshots || []
        scoreMilestones = snapPlayer.scoreMilestones || []
      } catch(e) { console.error('[profile] early getPlayer failed:', e) }

      var totalGames = allRaw.length + scoreSnapshots.length
      var monthlyGames = allRaw.filter(function(p) { return p.date && p.date.indexOf(monthStr) === 0 }).length
      scoreSnapshots.forEach(function(s) {
        if (s.date && s.date.indexOf(monthStr) === 0) monthlyGames++
      })

      var courtCounts = {}
      allRaw.forEach(function(p) {
        if (p.location) courtCounts[p.location] = (courtCounts[p.location] || 0) + 1
      })
      var courtKeys = Object.keys(courtCounts).sort(function(a, b) { return courtCounts[b] - courtCounts[a] })
      var homeCourt = courtKeys[0] || (this.data.player && this.data.player.homeBase) || ''

      var gameDates = {}
      allRaw.forEach(function(p) { if (p.date) gameDates[p.date] = true })
      scoreSnapshots.forEach(function(s) { if (s.date) gameDates[s.date] = true })
      var streak = 0
      for (var i = 0; i < 60; i++) {
        var d = new Date(now)
        d.setDate(d.getDate() - i)
        var ds = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
        if (gameDates[ds]) streak++
        else if (i > 0) break
      }

      var lastActiveLabel = '暂无记录'
      // 按打球日期（date）而非创建时间（createdAt）取最近一次，且忽略未来日期的球局
      var pastDates = allRaw.map(function(p) { return p.date }).filter(function(d) { return d && d <= todayStr })
      if (pastDates.length > 0) {
        pastDates.sort()
        var lastDate = pastDates[pastDates.length - 1]
        var diff = Math.floor((new Date(todayStr) - new Date(lastDate)) / 86400000)
        lastActiveLabel = diff === 0 ? '今天打球了 🎾' : diff === 1 ? '昨天打球' : diff + '天前打球'
      }

      var nickname = this.data.nickname
      // 球搭子统计：次数 + 最近同场日期 + openid（joiners 与 joinerOpenids 索引平行）
      // 加入时可输入任意昵称，openid 是头像匹配的唯一可靠键
      var partnerInfo = {}
      allRaw.forEach(function(p) {
        var joiners = p.joiners || []
        var openids = p.joinerOpenids || []
        // 防御索引错位：joinerOpenids 与 joiners 平行成立的前提是 index 0 = 创建者。
        // startNextMatch 等创建的 post 只把创建者 openid 放 index 0，若创建者名字不在 index 0
        // （如创建者在 B 队），index 0 会被误配创建者 openid（他人继承创建者头像）。
        // 该 post 的 openid 归因不可信 → 只统计次数/日期，不归因 openid
        var aligned = !p.creatorNickname || joiners[0] === p.creatorNickname
        joiners.forEach(function(j, i) {
          // 跳过 null/空昵称（历史数据混入过空值），避免出现「null」球搭子
          if (j === null || j === undefined) return
          var jn = String(j).trim()
          if (!jn || jn === nickname) return
          var info = partnerInfo[jn] || { count: 0, openid: '', lastDate: '' }
          info.count++
          if (aligned && openids[i] && !info.openid) info.openid = openids[i]
          if (p.date && p.date > info.lastDate) info.lastDate = p.date
          partnerInfo[jn] = info
        })
      })
      var PCOLORS = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B', '#FD79A8']
      // 时间倒序：按最近同场日期排序（同日期按场次）
      var partnerKeys = Object.keys(partnerInfo).sort(function(a, b) {
        var da = partnerInfo[a].lastDate
        var db_ = partnerInfo[b].lastDate
        if (da !== db_) return da > db_ ? -1 : 1
        return partnerInfo[b].count - partnerInfo[a].count
      })

      // 真实用户判定 + 头像获取：优先按 openid 精确匹配 players 档案（_id = openid），
      // 昵称变体不影响匹配；临时昵称（无 openid / 无档案）不显示
      var openidToName = {}
      var openids = []
      partnerKeys.forEach(function(n) {
        var oid = partnerInfo[n].openid
        if (oid && !openidToName[oid]) {
          openidToName[oid] = n
          openids.push(oid)
        }
      })
      var realNames = {}
      var avatarMap = {}
      var partnerQueryOk = false
      try {
        if (openids.length > 0) {
          var avatarRes = await db.collection('players')
            .where({ _id: db.command.in(openids.slice(0, 50)) })
            .field({ nickname: true, avatarUrl: true })
            .get()
          ;(avatarRes.data || []).forEach(function(p) {
            var n = openidToName[p._id]
            if (n) { realNames[n] = true; avatarMap[n] = p.avatarUrl || '' }
          })
        }
        // 兜底：老数据 post 无 joinerOpenids 时按昵称精确匹配补全
        if (Object.keys(realNames).length < partnerKeys.length) {
          var missing = partnerKeys.filter(function(n) { return !realNames[n] }).slice(0, 20)
          if (missing.length > 0) {
            var nameRes = await db.collection('players')
              .where({ nickname: db.command.in(missing) })
              .field({ nickname: true, avatarUrl: true })
              .get()
            ;(nameRes.data || []).forEach(function(p) {
              realNames[p.nickname] = true
              avatarMap[p.nickname] = p.avatarUrl || ''
            })
          }
        }
        partnerQueryOk = true
      } catch(e) { console.error('[profile] loadActivity avatar query failed:', e) }
      // 查询失败时优雅降级：退回按昵称显示（无法区分真实/临时用户）
      var partnerNames = partnerQueryOk
        ? partnerKeys.filter(function(n) { return realNames[n] }).slice(0, 5)
        : partnerKeys.slice(0, 5)
      var partners = partnerNames.map(function(name, i) {
        return { name: name, count: partnerInfo[name].count, color: PCOLORS[i % PCOLORS.length], initial: name.slice(-1), avatarUrl: avatarMap[name] || '' }
      })

      // Per-day data for heatmap + total hours
      var dayMatchData = {}
      allRaw.forEach(function(p) {
        if (!p.date) return
        if (!dayMatchData[p.date]) dayMatchData[p.date] = { count: 0, minutes: 0 }
        dayMatchData[p.date].count++
        var minutes = (p.manuallyEnded && p.endedAt && p.gameTimestamp)
          ? Math.max(0, Math.floor((p.endedAt - p.gameTimestamp) / 60000))
          : (p.estimatedDuration || 120)
        dayMatchData[p.date].minutes += minutes
      })
      // 合并训练快照的时长
      scoreSnapshots.forEach(function(s) {
        if (!s.date) return
        if (!dayMatchData[s.date]) dayMatchData[s.date] = { count: 0, minutes: 0 }
        dayMatchData[s.date].count++
        var trainingMins = s.sessionData && s.sessionData.elapsed
          ? Math.floor(s.sessionData.elapsed / 60)
          : 30
        dayMatchData[s.date].minutes += trainingMins
      })

      var prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      var prevMonthStr = prevMonthDate.getFullYear() + '-' + pad(prevMonthDate.getMonth() + 1)

      var totalMinutes = 0, curMonthMinutes = 0, prevMonthMinutes = 0
      Object.keys(dayMatchData).forEach(function(k) {
        totalMinutes += dayMatchData[k].minutes
        if (k.indexOf(monthStr) === 0) curMonthMinutes += dayMatchData[k].minutes
        if (k.indexOf(prevMonthStr) === 0) prevMonthMinutes += dayMatchData[k].minutes
      })
      var totalH = Math.floor(totalMinutes / 60)
      var totalHoursNum = totalH > 0 ? String(totalH) : String(totalMinutes)
      var totalHoursUnit = totalH > 0 ? '小时' : '分钟'
      var totalHoursDisplay = totalH > 0 ? totalH + 'h' : totalMinutes + 'min'

      var curMonthH = Math.round(curMonthMinutes / 60 * 10) / 10
      var prevMonthH = Math.round(prevMonthMinutes / 60 * 10) / 10
      var hoursChangeDelta = Math.round((curMonthH - prevMonthH) * 10) / 10
      var hoursChangeStr = prevMonthMinutes === 0 ? '' : (hoursChangeDelta >= 0 ? '+' + hoursChangeDelta + 'h' : hoursChangeDelta + 'h')
      var hoursChangeColor = hoursChangeDelta > 0 ? '#B2FF33' : hoursChangeDelta < 0 ? '#FF6B6B' : 'rgba(255,255,255,0.4)'

      // Games by date (for day sheet tap)
      var gamesByDate = {}
      allRaw.forEach(function(p) {
        if (!p.date) return
        var processed = app.processPost(p)
        processed.partners = (p.joiners || []).filter(function(j) { return j !== nickname }).join('、') || '独自练球'
        if (!gamesByDate[p.date]) gamesByDate[p.date] = []
        gamesByDate[p.date].push(processed)
      })
      this._gamesByDate = gamesByDate

      // Heatmap: 17 weeks × 7 days, columns = weeks, rows = days (Mon→Sun)
      var heatmapWeeks = []
      var todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      var dayOfWeek = (todayDate.getDay() + 6) % 7 // 0=Mon 6=Sun
      var startDate = new Date(todayDate)
      startDate.setDate(startDate.getDate() - dayOfWeek - 16 * 7)
      for (var w = 0; w < 17; w++) {
        var week = []
        for (var dd = 0; dd < 7; dd++) {
          var cellDate = new Date(startDate)
          cellDate.setDate(cellDate.getDate() + w * 7 + dd)
          var cellDs = cellDate.getFullYear() + '-' + pad(cellDate.getMonth() + 1) + '-' + pad(cellDate.getDate())
          var isFuture = cellDate > todayDate
          var dayData = dayMatchData[cellDs] || { count: 0, minutes: 0 }
          var cnt = dayData.count
          var intensity = isFuture ? 0 : (cnt >= 3 ? 3 : cnt >= 2 ? 2 : cnt >= 1 ? 1 : 0)
          week.push({
            date: cellDs, count: cnt, intensity: intensity,
            isFuture: isFuture,
            cellClass: isFuture ? 'hm-future' : 'hm-i' + intensity
          })
        }
        heatmapWeeks.push(week)
      }

      var AVATAR_COLORS = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B']
      var recentGames = allRaw.slice(0, 8).map(function(p) {
        var processed = app.processPost(p)

        // 对阵球友
        var opponents = (p.joiners || []).filter(function(j) { return j !== nickname })
        var hasOpponent = opponents.length > 0
        var opponentAvatars = opponents.slice(0, 2).map(function(name) {
          return { name: name, initial: name.slice(-1), color: AVATAR_COLORS[name.charCodeAt(name.length - 1) % AVATAR_COLORS.length] }
        })
        var opponentText = opponents.length > 2
          ? opponents.slice(0, 2).join('、') + ' 等' + opponents.length + '人'
          : opponents.join('、')

        // 比分（兼容新旧 liveScore 格式）
        var ls = p.liveScore
        var scoreText = ''
        if (ls && ls.gameA !== undefined) {
          // 新格式：显示盘分胜负数
          var _swA = (ls.sets || []).filter(function(s) { return s.gamesA > s.gamesB }).length
          var _swB = (ls.sets || []).filter(function(s) { return s.gamesB > s.gamesA }).length
          scoreText = '盘 ' + _swA + ':' + _swB
          if (!ls.matchOver && (ls.gamesA > 0 || ls.gamesB > 0)) {
            scoreText += ' · 局 ' + ls.gamesA + ':' + ls.gamesB
          }
        } else if (ls && ls.a !== undefined && ls.b !== undefined) {
          scoreText = ls.a + ':' + ls.b
          if (ls.set && ls.set > 1) scoreText += '（第' + ls.set + '盘）'
        }

        // 打球时长
        var mins = (p.manuallyEnded && p.endedAt && p.gameTimestamp)
          ? Math.max(0, Math.floor((p.endedAt - p.gameTimestamp) / 60000))
          : (p.estimatedDuration || 120)
        var dh = Math.floor(mins / 60); var dm = mins % 60
        var durationText = dh > 0 ? dh + 'h' + (dm > 0 ? dm + 'm' : '') : dm + 'm'

        // 时间描述
        var dayDiff = Math.floor((new Date(todayStr) - new Date(p.date)) / 86400000)
        var dayAgoText = dayDiff === 0 ? '今天' : dayDiff === 1 ? '昨天' : (p.date || '').slice(5).replace('-', '月') + '日'

        // 氛围描述
        var vibeText
        if (p.cancelled) { vibeText = '已取消' }
        else if (!hasOpponent) { vibeText = '独自练球' }
        else if (p.matchType === 'doubles') { vibeText = '双打搭档' }
        else { vibeText = '单打对决' }

        // 轻 feed 一行描述
        var rmDesc
        if (p.cancelled) {
          rmDesc = '🚫 已取消'
        } else if (!hasOpponent) {
          rmDesc = '🎾 独自练球 · ' + durationText
        } else if (scoreText) {
          rmDesc = '🎾 对战 ' + opponentText + ' · ' + scoreText
        } else {
          rmDesc = '🎾 和 ' + opponentText + ' · ' + durationText
        }

        return Object.assign({}, processed, {
          hasOpponent: hasOpponent, opponentAvatars: opponentAvatars, opponentText: opponentText,
          scoreText: scoreText, durationText: durationText, dayAgoText: dayAgoText,
          vibeText: vibeText, rmDesc: rmDesc, mediaUrls: [], hasMedia: false, mediaCount: 0
        })
      })

      // Today session info for Today card
      var todayGames = allRaw.filter(function(p) { return p.date === todayStr && !p.cancelled })
      var isActiveToday = todayGames.length > 0
      var todaySessionInfo = null
      if (todayGames.length > 0) {
        var tg = todayGames[0]
        var tgMins = (tg.manuallyEnded && tg.endedAt && tg.gameTimestamp)
          ? Math.max(0, Math.floor((tg.endedAt - tg.gameTimestamp) / 60000))
          : (tg.estimatedDuration || 120)
        var tgH = Math.floor(tgMins / 60), tgM = tgMins % 60
        todaySessionInfo = {
          location: tg.location || '球场',
          durationText: tgH > 0 ? tgH + 'h' + (tgM > 0 ? tgM + 'm' : '') : tgM + 'm',
          partners: (tg.joiners || []).filter(function(j) { return j !== nickname }).slice(0, 2).join('、') || '独自练球',
          count: todayGames.length,
        }
      }

      // Weekly rhythm: last 7 days
      var DAYNAMES = ['日', '一', '二', '三', '四', '五', '六']
      var weeklyDays = []
      for (var wi = 6; wi >= 0; wi--) {
        var wd = new Date(now)
        wd.setDate(wd.getDate() - wi)
        var wds = wd.getFullYear() + '-' + pad(wd.getMonth() + 1) + '-' + pad(wd.getDate())
        var wdData = dayMatchData[wds] || { count: 0, minutes: 0 }
        var wdH = Math.floor(wdData.minutes / 60)
        var wdM = wdData.minutes % 60
        weeklyDays.push({
          date: wds,
          dayName: '周' + DAYNAMES[wd.getDay()],
          count: wdData.count,
          durationText: wdData.count > 0 ? (wdH > 0 ? wdH + 'h' : wdM + 'm') : '',
          isToday: wi === 0,
          hasGame: wdData.count > 0
        })
      }

      // ── 球搭子系统 v2 ──
      var partnerLastGame = {}
      var partnerCourts = {}     // name → { courtName: count }
      var partnerNight = {}      // name → { night: 0, total: 0 }
      var partnerDoubles = {}    // name → { doubles: 0, total: 0 }

      allRaw.forEach(function(p) {
        var hour = p.time ? parseInt(p.time.split(':')[0]) : 12
        var isNight = hour >= 18
        var isDoubles = p.matchType === 'doubles'
        ;(p.joiners || []).forEach(function(j) {
          // 跳过 null/空昵称（与上方球搭子统计一致）
          if (j === null || j === undefined || !String(j).trim() || j === nickname) return
          if (!partnerLastGame[j] || p.date > partnerLastGame[j]) partnerLastGame[j] = p.date
          if (p.location) {
            if (!partnerCourts[j]) partnerCourts[j] = {}
            partnerCourts[j][p.location] = (partnerCourts[j][p.location] || 0) + 1
          }
          if (!partnerNight[j]) partnerNight[j] = { night: 0, total: 0 }
          partnerNight[j].total++
          if (isNight) partnerNight[j].night++
          if (!partnerDoubles[j]) partnerDoubles[j] = { doubles: 0, total: 0 }
          partnerDoubles[j].total++
          if (isDoubles) partnerDoubles[j].doubles++
        })
      })

      partners = partners.map(function(p) {
        var cnt = p.count

        // 主关系称号（按场次）
        var title, titleIcon, isStrong
        if (cnt >= 10) { title = '黄金搭子'; titleIcon = '🏆'; isStrong = true }
        else if (cnt >= 6) { title = '固定搭子'; titleIcon = '🤝'; isStrong = true }
        else if (cnt >= 3) { title = '老搭子'; titleIcon = '⭐'; isStrong = false }
        else { title = '球搭子'; titleIcon = '🎾'; isStrong = false }

        // 上次时间
        var lastDate = partnerLastGame[p.name] || ''
        var lastText = ''
        if (lastDate) {
          var ld = Math.floor((new Date(todayStr) - new Date(lastDate)) / 86400000)
          lastText = ld === 0 ? '今天' : ld === 1 ? '昨天' : ld + ' 天前'
        }

        // 情景标签：夜场搭子 / 黄金双打
        var badges = []
        var nd = partnerNight[p.name] || { night: 0, total: 1 }
        var dd = partnerDoubles[p.name] || { doubles: 0, total: 1 }
        if (cnt >= 3 && nd.night >= 2 && nd.night / nd.total >= 0.55) {
          badges.push({ label: '夜场搭子', icon: '🌙' })
        }
        if (cnt >= 3 && dd.doubles >= 2 && dd.doubles / dd.total >= 0.5) {
          badges.push({ label: '黄金双打', icon: '🎾' })
        }
        if (badges.length > 0) isStrong = true

        // 常去球场（最多 2 个）
        var courts = partnerCourts[p.name] || {}
        var commonCourts = Object.keys(courts)
          .sort(function(a, b) { return courts[b] - courts[a] })
          .slice(0, 2)

        return Object.assign({}, p, {
          title: title, titleIcon: titleIcon, lastText: lastText,
          badges: badges, commonCourts: commonCourts, isStrong: isStrong
        })
      })

      // 挥拍统计（用 freshPlayer 拿最新 swingHistory）
      var raw = (freshPlayer.swingStats) || {}
      var swingHistory = (freshPlayer.swingHistory) || []
      var fhTotal = raw.fhTotal || 0
      var bhTotal = raw.bhTotal || 0
      var svTotal = raw.svTotal || 0
      var vlTotal = raw.vlTotal || 0
      var lastSession = null
      if (raw.lastSession) {
        var lsDate = raw.lastSession.date
        var lsTs = lsDate && (lsDate.$date || lsDate)
        var lsDiff = lsTs ? Math.floor((Date.now() - lsTs) / 86400000) : -1
        var lsDateText = lsDiff === 0 ? '今天' : lsDiff === 1 ? '昨天' : (lsDiff > 0 ? lsDiff + '天前' : '')
        lastSession = { fh: raw.lastSession.fh || 0, bh: raw.lastSession.bh || 0, sv: raw.lastSession.sv || 0, vl: raw.lastSession.vl || 0, dateText: lsDateText }
      }
      var swingStats = { fhTotal: fhTotal, bhTotal: bhTotal, svTotal: svTotal, vlTotal: vlTotal, sessions: raw.sessions || 0, lastSession: lastSession }

      // 本周挥拍趋势图
      var weekDayNames = ['周日','周一','周二','周三','周四','周五','周六']
      var todayDate = new Date()
      var todayDayIdx = todayDate.getDay()
      var weekStartTs = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - todayDayIdx).getTime()
      var dailyTotals = { fh:[0,0,0,0,0,0,0], bh:[0,0,0,0,0,0,0], sv:[0,0,0,0,0,0,0], vl:[0,0,0,0,0,0,0] }
      swingHistory.forEach(function(entry) {
        var ts = entry.ts || (entry.date && (entry.date.$date || entry.date)) || 0
        var diff = ts - weekStartTs
        if (diff < 0 || diff >= 7 * 86400000) return
        var di = Math.floor(diff / 86400000)
        if (di < 0 || di > 6) return
        dailyTotals.fh[di] += entry.fh || 0
        dailyTotals.bh[di] += entry.bh || 0
        dailyTotals.sv[di] += entry.sv || 0
        dailyTotals.vl[di] += entry.vl || 0
      })
      if (!swingHistory.length && lastSession) {
        dailyTotals.fh[todayDayIdx] = lastSession.fh
        dailyTotals.bh[todayDayIdx] = lastSession.bh
        dailyTotals.sv[todayDayIdx] = lastSession.sv
        dailyTotals.vl[todayDayIdx] = lastSession.vl
      }
      var cumData = { fh:[], bh:[], sv:[], vl:[] }
      var running = { fh:0, bh:0, sv:0, vl:0 }
      for (var di = 0; di < 7; di++) {
        var pushDay = function(k) {
          if (di <= todayDayIdx) { running[k] += dailyTotals[k][di]; cumData[k].push(running[k]) }
          else cumData[k].push(null)
        }
        pushDay('fh'); pushDay('bh'); pushDay('sv'); pushDay('vl')
      }
      var chartMax = 0
      ;['fh','bh','sv','vl'].forEach(function(k) {
        cumData[k].forEach(function(v) { if (v !== null && v > chartMax) chartMax = v })
      })
      if (chartMax > 0) {
        var niceStep = chartMax <= 500 ? 100 : chartMax <= 2000 ? 500 : chartMax <= 10000 ? 1000 : 2000
        chartMax = Math.ceil(chartMax / niceStep) * niceStep
      } else {
        chartMax = 100
      }
      var swingChartData = {
        hasData: chartMax > 100,
        labels: weekDayNames,
        todayIdx: todayDayIdx,
        maxVal: chartMax,
        series: [
          { key:'sv', label:'发球', color:'#00E5B4', rgba:'rgba(0,229,180,', total:svTotal, totalDisplay:svTotal.toLocaleString(), data:cumData.sv },
          { key:'fh', label:'正手', color:'#DDDE00', rgba:'rgba(221,222,0,', total:fhTotal, totalDisplay:fhTotal.toLocaleString(), data:cumData.fh },
          { key:'bh', label:'反手', color:'#FF2D78', rgba:'rgba(255,45,120,', total:bhTotal, totalDisplay:bhTotal.toLocaleString(), data:cumData.bh },
          { key:'vl', label:'截击', color:'#B06EFF', rgba:'rgba(176,110,255,', total:vlTotal, totalDisplay:vlTotal.toLocaleString(), data:cumData.vl },
        ]
      }

      var weeklyCount = weeklyDays.filter(function(d) { return d.hasGame }).length

      // 计算综合评分 + 成长曲线
      var freshPlayerRef = this.data.player || freshPlayer
      // 合并最新 swingStats（getPlayer 可能已刷新）
      if (app.globalData.player && app.globalData.player.swingStats) {
        var gs = app.globalData.player.swingStats
        swingStats = {
          fhTotal: gs.fhTotal || 0, bhTotal: gs.bhTotal || 0,
          svTotal: gs.svTotal || 0, vlTotal: gs.vlTotal || 0,
          sessions: gs.sessions || 0,
          lastSession: swingStats.lastSession
        }
        freshPlayerRef = app.globalData.player
      }

      // 提取进行中 / 即将开场 / 待开场球局直接上浮首页
      var activeSessions = allRaw.filter(function(p) {
        return !p.cancelled && !p.manuallyEnded
      }).map(function(p) {
        var processed = app.processPost(p)
        var code = processed && processed.gameStatus ? processed.gameStatus.code : ''
        if (code !== 'in-progress' && code !== 'starting-soon' && code !== 'recruiting') return null
        var isLive = code === 'in-progress'
        var statusLabel = isLive ? '进行中' : (code === 'starting-soon' ? '即将开场' : '待开场')
        return {
          _id: p._id,
          location: p.location || '球场',
          timeLabel: (p.date ? p.date.slice(5) : '') + ' ' + (p.time || ''),
          time: p.time || '',
          joined: p.joined || (p.joiners ? p.joiners.length : 1),
          isLive: isLive,
          statusLabel: statusLabel,
          sortRank: isLive ? 0 : (code === 'starting-soon' ? 1 : 2),
          ts: p.gameTimestamp || 0
        }
      }).filter(Boolean).sort(function(a, b) {
        if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank
        return a.ts - b.ts
      }).slice(0, 3)

      // 首页改版：进行中比赛横幅 + 最近打球记录列表
      var liveSession = activeSessions.filter(function(s) { return s.isLive })[0] || null
      var ongoingMatch = liveSession ? { _id: liveSession._id, time: liveSession.time, location: liveSession.location } : null
      var recentRecordItems = recentGames.slice(0, 5).map(function(g) {
        var timeText = ((g.date || '').slice(5) + ' ' + (g.time || '')).trim()
        var desc = g.cancelled ? '已取消' : ((g.location || '球场') + ' · ' + (g.joined || 1) + '人')
        return { _id: g._id, timeText: timeText, desc: desc }
      })
      this.setData({
        activeSessions: activeSessions,
        ongoingMatch: ongoingMatch,
        recentRecordItems: recentRecordItems,
        totalGames: totalGames, monthlyGames: monthlyGames, streak: streak,
        totalHoursNum: totalHoursNum, totalHoursUnit: totalHoursUnit,
        totalHoursDisplay: totalHoursDisplay,
        hoursChangeStr: hoursChangeStr, hoursChangeColor: hoursChangeColor,
        lastActiveLabel: lastActiveLabel, isActiveToday: isActiveToday, homeCourt: homeCourt,
        partners: partners,
        recentGames: recentGames, heatmapWeeks: heatmapWeeks,
        weeklyDays: weeklyDays, weeklyCount: weeklyCount, loading: false,
        todaySessionInfo: todaySessionInfo,
      })
      app.globalData.activityCache = {
        nickname: nickname,
        streak: streak,
        achievements: [],
        partners: partners,
        weeklyCount: weeklyCount,
        weeklyDays: weeklyDays,
        totalHoursNum: totalH,
        updatedAt: Date.now(),
      }
    } catch(e) {
      this.setData({ loading: false })
    }
  },

  goSquare: function() { wx.navigateTo({ url: '/pages/post/post' }) },

  onUnload: function() {
    this._profileDisposed = true
    this._visible = false
    wx.offNetworkStatusChange(this._networkHandler)
    app.unbindPrivacyPopup(this)
  }
})
