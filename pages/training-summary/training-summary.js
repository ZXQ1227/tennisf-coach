var app = getApp()
var gearHealth = require('../../utils/gear-health')

Page({
  data: {
    trainingName: '训练',
    score: 0,
    scoreTitle: '完成训练！',
    elapsedText: '00:00',
    swingCount: 0,
    hitRate: 0,
    calories: 0,
    avgHeartRate: 0,
    maxHeartRate: 0,
    hasSensorData: false,
    aiReview: '',
    goalResults: [],
    swingCountText: '--',
    hitRateText: '--',
    caloriesText: '--',
    statusBarHeight: 0,
    navTopPx: 44,
    navBarHeight: 88,
    copied: false,
    showPrivacy: false,
    saveStatusText: '',
    protocolComparison: null,
    sessionId: '',
    bodyTags: gearHealth.BODY_CHECKIN_TAGS,
    selectedBodyTag: '',
    bodySaving: false,
    bodyTip: '',
  },

  onLoad: function() {
    // 「复制链接」会调用剪贴板隐私接口，本页必须挂载隐私弹窗回调，
    // 否则未授权时调用会一直 pending（无 success 也无 fail）→ 点了没反应
    app.bindPrivacyPopup(this)
    var session = app.globalData.lastTrainingSession || {}
    var score = session.score || 0
    // 没有同类训练的真实基线时不展示“较上次提升”。
    var info = wx.getWindowInfo()
    var menu = wx.getMenuButtonBoundingClientRect()
    var navTopPx = menu.top
    var navBarHeight = menu.top + menu.height + 8
    this.setData({
      statusBarHeight: info.statusBarHeight || 44,
      navTopPx: navTopPx,
      navBarHeight: navBarHeight,
      trainingName: session.name || '训练',
      score: score,
      saveStatusText: session.saved ? (session.profileStatus === 'ready' ? '训练已保存，档案已更新' : '训练已保存，档案正在更新') : '未发现已保存训练，请返回确认',
      scoreTitle: '本次训练已记录',
      elapsedText: session.elapsedText || '00:00',
      swingCount: session.swingCount == null ? null : session.swingCount,
      hitRate: session.hitRate == null ? null : session.hitRate,
      calories: session.calories == null ? null : session.calories,
      swingCountText: session.swingCount == null ? '--' : String(session.swingCount),
      hitRateText: session.hitRate == null ? '--' : String(session.hitRate) + '%',
      caloriesText: session.calories == null ? '--' : String(session.calories),
      avgHeartRate: session.avgHeartRate == null ? null : session.avgHeartRate,
      maxHeartRate: session.maxHeartRate == null ? null : session.maxHeartRate,
      hasSensorData: !!session.hasSensorData,
      aiReview: session.aiReview || '训练完成！继续保持这个好的训练习惯。',
      goalResults: session.goalResults || [],
      protocolComparison: session.protocolComparison || null,
      sessionId: session.sessionId || '',
    })

    var self = this
    if (session.hasSensorData) setTimeout(function() { self._drawHRChart(session) }, 300)

    // 保存成长快照（异步，不阻塞页面）
    // The session API commits records before navigation; opening this page must not save twice.
  },

  _drawHRChart: function() {
    // Real device samples are displayed in the workout history; no synthetic curve is drawn here.
    this.setData({ hasSensorData: false })
  },

  onSelectBodyTag: async function(e) {
    var tag = e.currentTarget.dataset.val
    if (!tag || this.data.bodySaving) return
    var spec = gearHealth.getBodyTagSpec(tag)
    if (!spec) return
    var tip = spec.armRisk
      ? '已记录：建议前往「装备库」检查主力拍球线掉磅与磅数，并暂停高负荷发力动作。'
      : (spec.risk ? '已记录：建议加强热身与拉伸，若持续不适请暂停训练。' : '已记录：身体状态良好，继续保持！')
    this.setData({ selectedBodyTag: tag, bodySaving: true, bodyTip: tip })
    try {
      await wx.cloud.callFunction({
        name: 'saveGear',
        data: {
          action: 'saveBodyCheckin',
          tag: tag,
          source: 'training',
          refId: this.data.sessionId || String(Date.now())
        }
      })
      wx.showToast({ title: '身体状态已记录', icon: 'none' })
    } catch (err) {
      wx.showToast({ title: '记录失败，稍后重试', icon: 'none' })
    }
    this.setData({ bodySaving: false })
  },

  goCoachChat: async function() {
    var session = app.globalData.lastTrainingSession || {}
    var H5_BASE = 'https://zxq1227.github.io/tennisf-coach/coach.html'
    var swingText = session.swingCount == null ? '击球数未记录' : '击球' + session.swingCount + '次'
    var hitRateText = session.hitRate == null ? '命中率未记录' : '命中率' + session.hitRate + '%'
    var bodySpec = this.data.selectedBodyTag ? gearHealth.getBodyTagSpec(this.data.selectedBodyTag) : null
    var bodyNote = bodySpec && bodySpec.risk ? ('，练后体感：' + bodySpec.label) : ''
    var q = '我刚完成了一次' + (session.name || '训练') + '，训练时长' + (session.elapsedText || '') +
            '，' + swingText + '，' + hitRateText + '，时长目标完成度' +
            (session.score || 0) + '%' + bodyNote + '。请给我一个训练复盘和下次的训练建议。'
    var tokenRes
    try {
      wx.showLoading({ title: '生成安全链接...' })
      tokenRes = await wx.cloud.callFunction({
        name: 'generateAIToken',
        data: { initialQuestion: q }
      })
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

  // ── 隐私授权弹窗 ──
  onAgreePrivacy: function() {
    app.resolvePrivacy(this, 'summary-privacy-agree-btn')
  },

  onDenyPrivacy: function() {
    app.rejectPrivacy(this, '未授权剪贴板，无法自动复制')
  },

  onUnload: function() {
    app.unbindPrivacyPopup(this)
  },

  goRecords: function() {
    var app = getApp()
    if (!app.hasProfile()) {
      wx.showToast({ title: '请先登录', icon: 'none' })
      return
    }
    wx.navigateTo({ url: '/pages/training-records/training-records' })
  },

  trainAgain: function() {
    wx.redirectTo({ url: '/pages/training-prep/training-prep?type=free&name=' + encodeURIComponent('档案推荐训练') })
  },

  goBack: function() { wx.navigateBack() },
  goHome: function() { wx.reLaunch({ url: '/pages/profile/profile' }) },
})
