var app = getApp()
var playerData = require('../../utils/player-data')

var TIPS_BY_TYPE = {
  forehand: ['保持击球后的随挥动作，有助于稳定落点', '注意脚步，提前移动到合适位置', '放松肩膀，用腰腹带动手臂发力'],
  backhand: ['保持双手握拍稳定，减少手腕晃动', '击球时重心下沉，膝盖微弯', '控制好随挥方向，避免出界'],
  serve: ['抛球高度稳定是关键，多练抛球', '击球瞬间手腕内旋加速', '注意站位，利用好身体旋转'],
  volley: ['截击时减少引拍，以接触为主', '脚步前进截击，不要后退', '保持拍面稳定，控制角度'],
  free: ['关注自己的击球节奏，保持专注', '每10球做一次休息和评估', '注意击球质量，不只是数量'],
}

function fmt(sec) {
  var m = Math.floor(sec / 60)
  var s = sec % 60
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s
}

Page({
  data: {
    statusBarHeight: 44,
    navTopPx: 44,
    navBarHeight: 88,
    trainingType: 'free',
    trainingName: '自由训练',
    elapsed: 0,
    elapsedText: '00:00',
    targetText: '30:00',
    targetSec: 1800,
    targetHitRate: 70,
    swingCount: 0,
    swingCountText: '0',
    aiTip: '',
    isPaused: false,
    isLocked: false,
    // 关键点
    keyPoints: [],
    // 编辑弹窗
    editSheetOpen: false,
    editField: '',
    editFieldName: '',
    editValue: '',
    protocol: null,
    drills: [],
    drillAttempts: '',
    drillSuccesses: '',
    saveError: '',
    saving: false,
  },

  _timer: null,
  _tipIdx: 0,
  _tips: [],

  onLoad: function(options) {
    var info = wx.getWindowInfo()
    var type = options.type || 'free'
    var name = decodeURIComponent(options.name || '自由训练')
    var training = app.globalData.currentTraining || {}
    var config = training.config || {}
    var goals = config.goals || []
    var plan = training.plan || {}
    var targetSec = plan.durationMin ? plan.durationMin * 60 : (goals[2] && goals[2].targetSec) || 1800
    var targetHitRate = (goals[1] && goals[1].targetRate) || 70
    var tips = TIPS_BY_TYPE[type] || TIPS_BY_TYPE.free

    this._tips = tips
    this._occurredAt = Date.now()
    this._sessionId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    this._unloaded = false  // 守卫：销毁后 setData 会触发 __subPageFrameEndTime__ of null
    var menu = wx.getMenuButtonBoundingClientRect()
    var navTopPx = menu.top
    var navBarHeight = menu.top + menu.height + 8

    this.setData({
      statusBarHeight: info.statusBarHeight || 44,
      navTopPx: navTopPx,
      navBarHeight: navBarHeight,
      trainingType: type,
      trainingName: name,
      protocol: plan.protocol || null,
      targetText: fmt(targetSec),
      targetSec: targetSec,
      targetHitRate: targetHitRate,
      aiTip: tips[0],
      keyPoints: ['正在生成个性化要点...'],
    })
    this._startTimer()
    this._loadTips(type, name)
  },

  /** 已卸载页面安全 setData，避开微信框架访问已销毁 sub-page frame */
  _safeSetData: function(data) {
    if (this._unloaded) return
    if (!this.setData) return
    try { this.setData(data) } catch (e) { /* page frame 已销毁，忽略 */ }
  },

  _startTimer: function() {
    var self = this
    if (this._timer) clearInterval(this._timer)
    this._timer = setInterval(function() {
      if (self._unloaded) { clearInterval(self._timer); self._timer = null; return }
      if (self.data.isPaused) return
      var e = self.data.elapsed + 1
      if (e % 300 === 0) {
        self._tipIdx = (self._tipIdx + 1) % self._tips.length
        self._safeSetData({ aiTip: self._tips[self._tipIdx] })
      }

      self._safeSetData({ elapsed: e, elapsedText: fmt(e) })
    }, 1000)
  },

  onHide: function() {
    // 切后台时停止计时（小程序 onHide 不会触发 onUnload），防止训练时长虚增
    this._unloaded = true
    if (this._timer) { clearInterval(this._timer); this._timer = null }
  },

  onShow: function() {
    // 回到前台恢复计时
    this._unloaded = false
    if (!this._timer) this._startTimer()
  },

  togglePause: function() {
    if (this._pendingPayload) { wx.showToast({ title: '请先保存本次训练', icon: 'none' }); return }
    this.setData({ isPaused: !this.data.isPaused })
  },

  toggleLock: function() {
    var next = !this.data.isLocked
    this.setData({ isLocked: next })
    wx.showToast({ title: next ? '已锁屏' : '已解锁', icon: 'none', duration: 800 })
  },

  onUnload: function() {
    this._unloaded = true
    if (this._timer) { clearInterval(this._timer); this._timer = null }
  },

  endSession: function() {
    if (this.data.saving) return
    var self = this
    var hasDraft = this.data.drillAttempts !== '' || this.data.drillSuccesses !== ''
    wx.showModal({
      title: '结束训练',
      content: hasDraft ? '本组质量记录尚未保存，是否先保存本组并结束训练？' : '确定结束本次训练吗？将保存训练记录。',
      confirmText: hasDraft ? '保存结束' : '结束',
      confirmColor: '#B2FF33',
      success: function(res) {
        if (!res.confirm) return
        if (hasDraft) {
          var before = self.data.drills.length
          self.addDrill()
          if (self.data.drills.length === before) return
        }
        self._saveAndNavigate()
      },
    })
  },

  onDrillAttempts: function(e) { this.setData({ drillAttempts: e.detail.value }) },
  onDrillSuccesses: function(e) { this.setData({ drillSuccesses: e.detail.value }) },
  pickDrillAttempts: function(e) {
    if (this.data.isLocked || this.data.saving || this._pendingPayload) return
    var val = String(e.currentTarget.dataset.val || '')
    var max = Number(val)
    var curSuc = this.data.drillSuccesses
    var nextSuc = (curSuc !== '' && Number(curSuc) > max) ? val : curSuc
    this.setData({ drillAttempts: val, drillSuccesses: nextSuc })
  },
  stepDrillSuccesses: function(e) {
    if (this.data.isLocked || this.data.saving || this._pendingPayload) return
    var delta = Number(e.currentTarget.dataset.delta || 0)
    var attempts = Number(this.data.drillAttempts)
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 20) {
      attempts = (this.data.protocol && this.data.protocol.attempts) || 20
      this.setData({ drillAttempts: String(attempts) })
    }
    var current = this.data.drillSuccesses === '' ? (delta > 0 ? 0 : attempts) : Number(this.data.drillSuccesses)
    if (!Number.isFinite(current)) current = 0
    var next = Math.max(0, Math.min(attempts, Math.round(current) + delta))
    this.setData({ drillSuccesses: String(next) })
  },
  clearDrillDraft: function() {
    if (this.data.isLocked || this.data.saving) return
    this.setData({ drillAttempts: '', drillSuccesses: '' })
  },
  removeDrill: function(e) {
    if (this.data.isLocked || this.data.saving || this._pendingPayload) return
    var idx = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.data.drills.length) return
    var rows = this.data.drills.slice()
    rows.splice(idx, 1)
    this.setData({ drills: rows })
  },
  addDrill: function() {
    if (!this.data.protocol || this.data.isLocked || this._pendingPayload) return
    var attempts = Number(this.data.drillAttempts)
    var successes = Number(this.data.drillSuccesses)
    if (!this.data.drillAttempts || this.data.drillSuccesses === '' || !Number.isInteger(attempts) || !Number.isInteger(successes) || attempts < 1 || attempts > 20 || successes < 0 || successes > attempts || this.data.drills.length >= 10) {
      wx.showToast({ title: '请填写1至20次尝试及有效成功数', icon: 'none' }); return
    }
    var rows = this.data.drills.concat([{ protocolId: this.data.protocol.id, attempts: attempts, successes: successes }])
    this.setData({ drills: rows, drillAttempts: '', drillSuccesses: '' })
    wx.vibrateShort({ type: 'light', fail: function() {} })
  },
  _saveAndNavigate: async function() {
    if (this.data.saving) return
    if (this.data.drillAttempts !== '' || this.data.drillSuccesses !== '') {
      wx.showToast({ title: '请先保存或清空本组结果', icon: 'none' }); return
    }
    var elapsed = this.data.elapsed
    var count = this._countRecorded ? this.data.swingCount : null
    var training = app.globalData.currentTraining || {}
    var session = this._pendingPayload || {
      sessionId: this._sessionId, trainingType: this.data.trainingType,
      trainingName: this.data.trainingName, durationSec: elapsed, swingCount: count,
      occurredAt: this._occurredAt, drills: this.data.drills,
      recommendationId: training.recommendationId || ''
    }
    this.setData({ saving: true, saveError: '', isPaused: true })
    try {
      this._pendingPayload = session
      var saved = await playerData.saveTraining(session, training.ownerId)
      var review = '本次已记录训练时长。' + (count === null ? '击球数未记录。' : '人工记录击球' + count + '次。')
      var protocolComparison = null
      if (session.drills.length && this.data.protocol) {
        var totalAtt = session.drills.reduce(function(n, d) { return n + d.attempts }, 0)
        var totalSuc = session.drills.reduce(function(n, d) { return n + d.successes }, 0)
        var curPct = totalAtt > 0 ? Math.round(totalSuc / totalAtt * 100) : 0
        var prev = training.previousMetric
        if (prev && prev.denominator > 0 && prev.protocolId === this.data.protocol.id) {
          var prevPct = Math.round(prev.numerator / prev.denominator * 100)
          var delta = curPct - prevPct
          var badge = delta > 0 ? ('本次更高 +' + delta + '%') : (delta < 0 ? ('本次偏低 ' + delta + '%') : '与近期持平')
          var nextSessions = (prev.sessions || 0) + 1
          var nextAttempts = prev.denominator + totalAtt
          protocolComparison = {
            protocolName: this.data.protocol.name,
            isFirst: false,
            curText: totalSuc + '/' + totalAtt + '（' + curPct + '%）',
            prevText: prev.numerator + '/' + prev.denominator + '（' + prevPct + '%）',
            badge: badge,
            deltaType: delta > 0 ? 'up' : (delta < 0 ? 'down' : 'flat'),
            nextAction: nextSessions >= 3 && nextAttempts >= 60
              ? '已达 3 次且 60 球样本，可结合近期观测调整下一阶段重点。'
              : '已积累 ' + nextSessions + ' 次/' + nextAttempts + ' 球，继续同协议满 3 次且 60 球开放趋势观察。'
          }
          review += '本次 ' + this.data.protocol.name + ' ' + totalSuc + '/' + totalAtt + '（' + curPct + '%），' + badge + '。'
        } else {
          protocolComparison = {
            protocolName: this.data.protocol.name,
            isFirst: true,
            curText: totalSuc + '/' + totalAtt + '（' + curPct + '%）',
            prevText: '',
            badge: '首条基线已点亮',
            deltaType: 'up',
            nextAction: '下次继续完成同一协议，系统将自动对比本次基线变化。'
          }
          review += '已点亮「' + this.data.protocol.name + '」首条观测基线（' + totalSuc + '/' + totalAtt + '）。'
        }
      }
      app.globalData.lastTrainingSession = {
        name: session.trainingName, type: session.trainingType,
        elapsed: elapsed, elapsedText: fmt(elapsed), swingCount: count,
        score: Math.min(100, Math.round(elapsed / this.data.targetSec * 100)),
        goalResults: [], aiReview: review, timestamp: Date.now(),
        sessionId: this._sessionId, saved: true, profileStatus: saved.profileStatus,
        hasSensorData: false, drills: session.drills,
        protocolComparison: protocolComparison,
        dataSource: { elapsed: 'timer', swingCount: count === null ? 'missing' : 'manual' }
      }
      if (typeof app.refreshPlayer === 'function') app.refreshPlayer()
      wx.redirectTo({ url: '/pages/training-summary/training-summary' })
    } catch (error) {
      this.setData({ saveError: error.message + '；可再次点击结束重试。若已联网提交失败，记录会保留在本机待同步。' })
    } finally { this._safeSetData({ saving: false }) }
  },

  goBack: function() { wx.navigateBack() },
  goHome: function() { wx.reLaunch({ url: '/pages/profile/profile' }) },

  // ── AI 教练生成个性化关键点 ──
  _loadTips: async function(type, name) {
    var self = this
    if (self._unloaded) return
    var player = app.globalData.player || {}
    var focus = app.globalData.currentFocus
    try {
      var res = await wx.cloud.callFunction({
        name: 'getTrainingTips',
        data: {
          trainingType: type,
          trainingName: name,
          focusSkill: focus ? focus.skillName : '',
        }
      })
      if (self._unloaded) return
      var tips = (res && res.result && res.result.tips) || []
      if (tips.length > 0) {
        self._safeSetData({ keyPoints: tips })
      } else {
        self._safeSetData({ keyPoints: ['专注当下击球节奏，保持呼吸平稳', '每完成一组后做简短自我评估'] })
      }
    } catch(e) {
      console.error('[training-session] getTrainingTips failed:', e)
      if (!self._unloaded) {
        self._safeSetData({ keyPoints: ['专注当下击球节奏，保持呼吸平稳', '每完成一组后做简短自我评估'] })
      }
    }
  },

  // ── 击球计数：点一下 +1，把采集成本压到接近零 ──
  bumpCount: function() {
    if (this.data.isLocked || this.data.saving || this._pendingPayload) return
    this._countRecorded = true
    var n = (this.data.swingCount || 0) + 1
    this.setData({ swingCount: n, swingCountText: String(n) })
    wx.vibrateShort({ type: 'light', fail: function() {} })
  },

  // ── 手动修正 ──
  editStat: function(e) {
    if (this._pendingPayload || this.data.saving || this.data.isLocked) return
    var field = e.currentTarget.dataset.field
    var NAMES = { swingCount: '击球数' }
    this.setData({
      editSheetOpen: true,
      editField: field,
      editFieldName: NAMES[field] || '',
      editValue: String(this.data[field] || ''),
    })
  },
  closeEditSheet: function() {
    this.setData({ editSheetOpen: false })
  },
  onEditInput: function(e) {
    this.setData({ editValue: e.detail.value })
  },
  confirmEdit: function() {
    if (this._pendingPayload || this.data.saving) return
    this._countRecorded = true
    var field = this.data.editField
    var val = Number(this.data.editValue)
    if (!Number.isInteger(val) || val < 0 || val > 10000) { wx.showToast({ title: '请输入0至10000的整数', icon: 'none' }); return }
    var update = {}
    update[field] = val
    update[field + 'Text'] = String(val)
    this.setData(Object.assign(update, { editSheetOpen: false }))
  },

  noop: function() {},
})
