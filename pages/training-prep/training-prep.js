var app = getApp()
var playerData = require('../../utils/player-data')

var TRAINING_TYPES = [
  { key: 'free', name: '档案推荐' },
  { key: 'forehand', name: '正手' },
  { key: 'backhand', name: '反手' },
  { key: 'serve', name: '发球' },
  { key: 'return', name: '接发' },
  { key: 'volley', name: '截击' },
  { key: 'footwork', name: '步伐' },
  { key: 'highball', name: '高压球' },
]

Page({
  data: {
    trainingType: 'free',
    trainingName: '自由训练',
    trainingTypes: TRAINING_TYPES,
    selectedTrainingType: 'free',
    goalItems: [],
    aiTip: '',
    recommendation: null,
    recommendationLoading: false,
    contextStatus: '正在读取最新档案…',
    contextError: '',
    availableMinutes: '20',
    hasCourt: true,
    discomfort: false,
    hasPartner: true,
    conditionsExpanded: false,
    goPressed: false,
    statusBarHeight: 0,
    navTopPx: 44,
    navBarHeight: 88,
  },

  onLoad: function(options) {
    var info = wx.getWindowInfo()
    var type = TRAINING_TYPES.some(function(item) { return item.key === options.type }) ? options.type : 'free'
    var name = decodeURIComponent(options.name || '自由训练')
    this._requestedType = type
    app.globalData.currentTraining = { type: type, name: name, config: { goals: [] } }
    var menu = wx.getMenuButtonBoundingClientRect()
    var navTopPx = menu.top
    var navBarHeight = menu.top + menu.height + 8

    this.setData({
      statusBarHeight: info.statusBarHeight || 44,
      navTopPx: navTopPx,
      navBarHeight: navBarHeight,
      trainingType: type,
      selectedTrainingType: type,
      trainingName: name,
      goalItems: [],
      aiTip: '正在从最新档案读取训练依据…',
    })
    this.loadRecommendation()
  },

  goBack: function() { wx.navigateBack() },
  goHome: function() { wx.reLaunch({ url: '/pages/profile/profile' }) },

  loadRecommendation: async function() {
    var requestId = (this._contextRequest || 0) + 1
    this._contextRequest = requestId
    this._recommendationId = ''
    // The previous protocol must not leak into a newly selected training project.
    app.globalData.currentTraining = Object.assign({}, app.globalData.currentTraining, { plan: null, recommendationId: '' })
    this.setData({ recommendationLoading: true, recommendation: null, goalItems: [], contextStatus: '正在读取最新档案…', contextError: '', aiTip: '正在读取训练依据…' })
    try {
      var res = await playerData.request('recommend', { options: {
        trainingType: this._requestedType,
        availableMinutes: Number(this.data.availableMinutes),
        hasCourt: this.data.hasCourt, hasPartner: this.data.hasPartner, discomfort: this.data.discomfort
      } })
      if (requestId !== this._contextRequest) return
      var plan = res.plan
      this._recommendationId = res.recommendationId
      this._profileVersion = res.profile.profileVersion
      var cap = res.profile && res.profile.capabilities && res.profile.capabilities[plan.type]
      var prevMetric = (cap && cap.metrics && cap.metrics[0]) || null
      app.globalData.currentTraining = Object.assign({}, app.globalData.currentTraining, {
        type: plan.type, name: plan.title, plan: plan, ownerId: res.profile.playerId, recommendationId: res.recommendationId,
        previousMetric: prevMetric
      })
      this.setData({ recommendation: plan, contextStatus: plan.status === 'ready' ? '已读取最新档案' : '请先确认身体状态', trainingType: plan.type, trainingName: plan.title,
        aiTip: plan.reason,
        goalItems: [{ icon: '🎯', name: plan.title, desc: plan.requiredOutcome, progress: plan.mode === 'calibration' ? '建立基线' : '继续记录' },
          { icon: '⏰', name: '训练 ' + plan.durationMin + ' 分钟', desc: '以本次实际完成为准', progress: '待开始' }]
      })
    } catch (error) {
      if (requestId !== this._contextRequest) return
      this.setData({ contextStatus: '档案暂未更新', contextError: error.message, aiTip: '暂时无法读取训练建议', recommendation: null, goalItems: [] })
    } finally {
      if (requestId === this._contextRequest) this.setData({ recommendationLoading: false })
    }
  },
  selectTrainingType: function(e) {
    var type = e.currentTarget.dataset.type
    if (this._starting || type === this.data.selectedTrainingType) return
    var choice = TRAINING_TYPES.find(function(item) { return item.key === type })
    if (!choice) return
    this._requestedType = type
    this.setData({ selectedTrainingType: type, trainingType: type, trainingName: choice.name + '训练' })
    return this.loadRecommendation()
  },
  retryRecommendation: function() { if (!this.data.recommendationLoading) this.loadRecommendation() },
  toggleConditions: function() { this.setData({ conditionsExpanded: !this.data.conditionsExpanded }) },
  selectMinutes: function(e) {
    if (this._starting) return
    var min = String(e.currentTarget.dataset.min || '')
    if (!min || min === this.data.availableMinutes) return
    this.setData({ availableMinutes: min, recommendation: null })
    return this.loadRecommendation()
  },
  onMinutesInput: function(e) { this._contextRequest = (this._contextRequest || 0) + 1; this.setData({ availableMinutes: e.detail.value, recommendation: null, recommendationLoading: false, contextStatus: '条件已更改，请刷新建议', contextError: '', aiTip: '训练条件已更改，请重新读取建议' }) },
  toggleDiscomfort: function(e) { this.setData({ discomfort: e.detail.value, recommendation: null }); this.loadRecommendation() },
  toggleCourt: function(e) { this.setData({ hasCourt: e.detail.value, recommendation: null }); this.loadRecommendation() },
  togglePartner: function(e) { this.setData({ hasPartner: e.detail.value, recommendation: null }); this.loadRecommendation() },
  startSession: async function() {
    if (this._starting) return
    if (!this.data.recommendation || this.data.recommendation.status !== 'ready') {
      wx.showToast({ title: '请先刷新可用训练建议', icon: 'none' }); return
    }
    this._starting = true
    this.setData({ goPressed: true })
    try {
      var result = await playerData.request('start', { recommendationId: this._recommendationId })
      app.globalData.currentTraining.plan = result.plan
      wx.navigateTo({ url: '/pages/training-session/training-session?type=' + result.plan.type + '&name=' + encodeURIComponent(result.plan.title) })
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
      await this.loadRecommendation()
    } finally { this._starting = false; this.setData({ goPressed: false }) }
  },

  noop: function() {},
  onUnload: function() { this._contextRequest = (this._contextRequest || 0) + 1 },
})
