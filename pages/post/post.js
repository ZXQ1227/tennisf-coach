const db = wx.cloud.database()

var SLOT_COLORS = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B']
var INTENT_OPTIONS = [
  { value: 'rally', label: '稳定对拉' },
  { value: 'drill', label: '专项练球' },
  { value: 'match', label: '计分对抗' },
  { value: 'doubles_rot', label: '双打轮转' }
]
var LEVEL_OPTIONS = [
  { value: 'any', label: '不限' },
  { value: 'beginner', label: '2.0-2.5' },
  { value: 'intermediate', label: '3.0-3.5' },
  { value: 'advanced', label: '4.0+' }
]
var NEED_OPTIONS = [
  { value: 2, label: '2人单打' },
  { value: 4, label: '4人双打' },
  { value: 6, label: '6人轮转' }
]
var CANCEL_OPTIONS = [
  { value: 2, label: '开赛前2h' },
  { value: 6, label: '开赛前6h' },
  { value: 12, label: '开赛前12h' }
]

function slotColor(name) {
  if (!name) return '#CCCCCC'
  return SLOT_COLORS[name.charCodeAt(name.length - 1) % SLOT_COLORS.length]
}

function parseFeeNum(val) {
  var n = parseFloat(val)
  return Number.isFinite(n) && n > 0 ? Math.min(99999, Math.round(n * 10) / 10) : 0
}

function calcAaPreview(courtFeeStr, ballFeeStr, need) {
  var total = parseFeeNum(courtFeeStr) + parseFeeNum(ballFeeStr)
  var people = Math.max(1, Number(need) || 4)
  if (total <= 0) return ''
  var per = Math.round((total / people) * 10) / 10
  return '预计合计 ¥' + total + ' · 按 ' + people + ' 人 AA 约 ¥' + per + '/人'
}

Page({
  data: {
    nickname: '',
    location: '',
    locationName: '',
    locationAddress: '',
    locationLat: null,
    locationLng: null,
    date: '',
    time: '',
    need: 4,
    // 球局契约配置
    intent: 'rally',
    intentOptions: INTENT_OPTIONS,
    level: 'intermediate',
    levelOptions: LEVEL_OPTIONS,
    needOptions: NEED_OPTIONS,
    freeCancelHours: 6,
    cancelOptions: CANCEL_OPTIONS,
    courtFeeInput: '',
    ballFeeInput: '',
    aaPreviewText: '',
    // 固定默认值（提交时写入避免下游缺字段）
    estimatedDuration: 120,
    courtType: 'hard',
    indoor: false,
    matchType: 'doubles',
    fee: 'free',
    contactInfo: '',
    note: '',
    dateMin: '',
    avatarUrl: '',
    submitting: false,
    // 坑位管理
    slots: [],
    showSlotSheet: false,
    editingSlotIndex: -1,
    slotInput: '',
    slotSearchResults: [],
    showPrivacy: false
  },

  onLoad: function(options) {
    const today = new Date()
    const pad = function(n) { return String(n).padStart(2, '0') }
    const todayStr = today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate())
    this.todayStr = todayStr
    if (options && options.note) this.setData({ note: decodeURIComponent(options.note) })
    if (options && options.autoTennisMode) this._autoTennisMode = true
    // 预填对阵形式（单打/双打）；提交时按人数自动判定
    if (options && options.matchType) {
      var mt = options.matchType
      this.setData({
        matchType: mt,
        need: mt === 'singles' ? 2 : 4
      })
    }
    var player = getApp().globalData.player
    var savedNickname = (player && player.nickname) || wx.getStorageSync('nickname') || ''
    var savedAvatar = (player && player.avatarUrl) || wx.getStorageSync('avatarUrl') || ''
    this.setData({ dateMin: todayStr, date: todayStr, time: this.getDefaultTime(), nickname: savedNickname, avatarUrl: savedAvatar })
    this._rebuildSlots()

    // 隐私授权：post 页也需挂载回调，否则 chooseLocation 触发隐私弹窗时卡死
    var self = this
    var app = getApp()
    app.globalData._onPrivacyNeeded = function() {
      self.setData({ showPrivacy: true })
    }
    if (app.globalData._privacyResolve) {
      this.setData({ showPrivacy: true })
    }
  },

  onAgreePrivacy: function() {
    var app = getApp()
    var resolve = app.globalData._privacyResolve
    if (resolve) {
      resolve({ buttonId: 'post-privacy-agree-btn' })
      app.globalData._privacyResolve = null
    }
    this.setData({ showPrivacy: false })
  },

  onDenyPrivacy: function() {
    var app = getApp()
    if (app.globalData._privacyResolve) app.globalData._privacyResolve = null
    this.setData({ showPrivacy: false })
    wx.showToast({ title: '需要授权才能选择球场', icon: 'none' })
  },

  onShow: function() {
    var update = {}
    var player = getApp().globalData.player
    update.nickname = (player && player.nickname) || wx.getStorageSync('nickname') || ''
    update.avatarUrl = (player && player.avatarUrl) || wx.getStorageSync('avatarUrl') || ''
    var prefillNote = wx.getStorageSync('postPrefillNote')
    if (prefillNote) { update.note = prefillNote; wx.removeStorageSync('postPrefillNote') }
    this.setData(update)
    this._rebuildSlots()

    // 预留约球对象的坑位
    var partnerName = wx.getStorageSync('postPrefillPartner')
    if (partnerName) {
      wx.removeStorageSync('postPrefillPartner')
      this._prefillPartnerSlot(partnerName)
    }
  },

  getDefaultTime: function() {
    const t = new Date()
    return String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0')
  },

  onContactInput: function(e) { this.setData({ contactInfo: e.detail.value }) },

  chooseLocation: function() {
    var self = this
    wx.chooseLocation({
      success: function(res) {
        self.setData({
          locationName: res.name || '',
          locationAddress: res.address || '',
          locationLat: res.latitude,
          locationLng: res.longitude,
          location: res.name || ''
        })
      },
      fail: function(err) {
        var msg = (err && err.errMsg) || ''
        if (msg === 'chooseLocation:fail cancel' || msg === 'chooseLocation:fail:cancel') return
        if (msg.indexOf('auth') !== -1 || msg.indexOf('deny') !== -1) {
          wx.showModal({
            title: '需要位置权限',
            content: '选择球场需要位置权限，请在设置中开启后重试',
            confirmText: '去设置',
            cancelText: '取消',
            success: function(r) { if (r.confirm) wx.openSetting() }
          })
        } else {
          wx.showToast({ title: '选择球场失败，请重试', icon: 'none' })
        }
      }
    })
  },

  clearLocation: function() {
    this.setData({ locationName: '', locationAddress: '', locationLat: null, locationLng: null, location: '' })
  },
  onNoteInput: function(e) { this.setData({ note: e.detail.value }) },

  // ── 球局契约配置 ──
  onSelectIntent: function(e) {
    var val = e.currentTarget.dataset.val
    if (val) this.setData({ intent: val })
  },
  onSelectLevel: function(e) {
    var val = e.currentTarget.dataset.val
    if (val) this.setData({ level: val })
  },
  onSelectNeed: function(e) {
    var val = Number(e.currentTarget.dataset.val)
    if (!val) return
    this.setData({
      need: val,
      matchType: val === 2 ? 'singles' : 'doubles',
      aaPreviewText: calcAaPreview(this.data.courtFeeInput, this.data.ballFeeInput, val)
    })
    this._rebuildSlots()
  },
  onSelectCancelHours: function(e) {
    var val = Number(e.currentTarget.dataset.val)
    if (Number.isFinite(val)) this.setData({ freeCancelHours: val })
  },
  onCourtFeeInput: function(e) {
    var val = e.detail.value
    this.setData({
      courtFeeInput: val,
      aaPreviewText: calcAaPreview(val, this.data.ballFeeInput, this.data.need)
    })
  },
  onBallFeeInput: function(e) {
    var val = e.detail.value
    this.setData({
      ballFeeInput: val,
      aaPreviewText: calcAaPreview(this.data.courtFeeInput, val, this.data.need)
    })
  },

  onDateChange: function(e) {
    const date = e.detail.value
    const update = { date: date }
    if (date === this.todayStr) update.time = this.getDefaultTime()
    this.setData(update)
  },

  onTimeChange: function(e) { this.setData({ time: e.detail.value }) },

  // ── 坑位管理 ──

  _prefillPartnerSlot: async function(partnerName) {
    var slots = this.data.slots
    if (slots.length < 2) return  // 人数只有1时无可预留的坑
    var avatarUrl = ''
    try {
      var res = await db.collection('players').where({ nickname: partnerName }).limit(1).get()
      if (res.data && res.data[0]) avatarUrl = res.data[0].avatarUrl || ''
    } catch(e) { console.error('[post] slot partner avatar query failed:', e) }
    var newSlots = slots.map(function(s) {
      if (s.slotIndex === 1 && s.status === 'OPEN') {
        return { slotIndex: 1, status: 'RESERVED', nickname: partnerName, avatarUrl: avatarUrl, avatarColor: slotColor(partnerName) }
      }
      return s
    })
    this.setData({ slots: newSlots })
  },

  _rebuildSlots: function() {
    var need = this.data.need
    var name = this.data.nickname || wx.getStorageSync('nickname') || ''
    var existingSlots = this.data.slots || []
    var slots = []

    // 坑 0：发起人，永远 CONFIRMED
    slots.push({ slotIndex: 0, status: 'CONFIRMED', nickname: name, avatarColor: slotColor(name) })

    // 其余坑：保留已预留的，其他设为 OPEN
    for (var i = 1; i < need; i++) {
      var existing = null
      for (var j = 0; j < existingSlots.length; j++) {
        if (existingSlots[j].slotIndex === i) { existing = existingSlots[j]; break }
      }
      if (existing && existing.status === 'RESERVED') {
        slots.push(existing)
      } else {
        slots.push({ slotIndex: i, status: 'OPEN', nickname: null, avatarColor: null })
      }
    }
    this.setData({ slots: slots })
  },

  onSlotPlusTap: function(e) {
    var idx = e.currentTarget.dataset.index
    this.setData({ showSlotSheet: true, editingSlotIndex: idx, slotInput: '' })
  },

  clearSlot: function(e) {
    var idx = e.currentTarget.dataset.index
    var slots = this.data.slots.map(function(s) {
      if (s.slotIndex === idx) return { slotIndex: idx, status: 'OPEN', nickname: null, avatarColor: null }
      return s
    })
    this.setData({ slots: slots })
  },

  onSlotSearch: async function(e) {
    var keyword = (e.detail.value || '').trim()
    this.setData({ slotInput: keyword })
    if (!keyword) { this.setData({ slotSearchResults: [] }); return }
    try {
      var db = wx.cloud.database()
      var res = await db.collection('players')
        .where({ nickname: db.RegExp({ regexp: keyword, options: 'i' }) })
        .limit(8).get()
      var myName = this.data.nickname
      var LEVEL = { beginner: '新手 2.0-2.5', intermediate: '进阶 3.0-3.5', advanced: '竞技 4.0+' }
      var results = (res.data || []).filter(function(p) { return p.nickname !== myName }).map(function(p) {
        return { nickname: p.nickname, avatarUrl: p.avatarUrl || '', avatarColor: slotColor(p.nickname), initial: p.nickname.slice(-1), levelLabel: LEVEL[p.level] || '' }
      })
      this.setData({ slotSearchResults: results })
    } catch(e) { this.setData({ slotSearchResults: [] }) }
  },

  selectSlotPartner: function(e) {
    var idx = e.currentTarget.dataset.index
    var partner = this.data.slotSearchResults[idx]
    if (!partner) return
    var slotIdx = this.data.editingSlotIndex
    var slots = this.data.slots.map(function(s) {
      if (s.slotIndex === slotIdx) {
        return { slotIndex: slotIdx, status: 'RESERVED', nickname: partner.nickname, avatarUrl: partner.avatarUrl, avatarColor: partner.avatarColor }
      }
      return s
    })
    this.setData({ slots: slots, showSlotSheet: false, slotInput: '', slotSearchResults: [] })
  },

  closeSlotSheet: function() { this.setData({ showSlotSheet: false, slotInput: '', slotSearchResults: [] }) },

  noop: function() {},

  // ── 提交 ──

  submit: async function() {
    const data = this.data
    if (data.submitting) return
    if (!getApp().hasProfile()) { getApp().requireProfile(null); return }
    // 单页表单校验
    if (!data.locationName.trim() || !data.date || !data.time) {
      wx.showToast({ title: '请选择球场和时间', icon: 'none' })
      return
    }

    this.setData({ submitting: true })
    try {
      var player = getApp().globalData.player
      var nickname = (player && player.nickname) || wx.getStorageSync('nickname') || '球友'
      const year = Number(data.date.split('-')[0])
      const month = Number(data.date.split('-')[1])
      const day = Number(data.date.split('-')[2])
      const hour = Number(data.time.split(':')[0])
      const minute = Number(data.time.split(':')[1])
      const gameTimestamp = new Date(year, month - 1, day, hour, minute).getTime()

      let myOpenid = ''
      try {
        const r = await wx.cloud.callFunction({ name: 'getOpenId' })
        myOpenid = r.result.openid
      } catch(e) { console.error('[post] getOpenId failed:', e) }

      // 同步 slot 0 昵称（可能在 onShow 之后昵称更新了）
      var slots = data.slots.slice()
      if (slots.length > 0) slots[0] = { slotIndex: 0, status: 'CONFIRMED', nickname: nickname, avatarColor: slotColor(nickname) }

      // 对阵形式按人数自动判定：2人 → 单打，其余 → 双打
      var matchType = data.need === 2 ? 'singles' : 'doubles'
      var intentObj = INTENT_OPTIONS.find(function(x) { return x.value === data.intent }) || INTENT_OPTIONS[0]
      var courtFee = parseFeeNum(data.courtFeeInput)
      var ballFee = parseFeeNum(data.ballFeeInput)
      var feeMode = (courtFee + ballFee) > 0 ? 'split' : 'free'

      var addRes = await db.collection('posts').add({
        data: {
          nickname: nickname,
          location: data.locationName || data.location,
          locationAddress: data.locationAddress || '',
          locationLat: data.locationLat || null,
          locationLng: data.locationLng || null,
          date: data.date,
          time: data.time,
          gameTimestamp: gameTimestamp,
          estimatedDuration: data.estimatedDuration,
          need: data.need,
          intent: data.intent || 'rally',
          intentLabel: intentObj.label,
          level: data.level || 'intermediate',
          courtType: data.courtType,
          indoor: data.indoor,
          matchType: matchType,
          fee: feeMode,
          courtFee: courtFee,
          ballFee: ballFee,
          freeCancelHours: Number.isFinite(Number(data.freeCancelHours)) ? Number(data.freeCancelHours) : 6,
          contactInfo: data.contactInfo,
          note: data.note,
          creatorNickname: nickname,
          joined: 1,
          joiners: [nickname],
          joinerOpenids: myOpenid ? [myOpenid] : [],
          slots: slots,
          recruitingOpen: true,
          waitlist: [],
          notified: false,
          cancelled: false,
          createdAt: db.serverDate()
        }
      })

      // 为预留坑位的球友发送带 postId 的约球邀请
      var postId = addRes._id
      slots.forEach(function(s) {
        if (s.status === 'RESERVED' && s.nickname && s.nickname !== nickname) {
          wx.cloud.callFunction({
            name: 'sendInvite',
            data: { toNickname: s.nickname, fromNickname: nickname, postId: postId }
          }).catch(function() {})
        }
      })

      // 写最终生效的昵称（而非输入框值），保持 nickname 键与实际提交一致
      wx.setStorageSync('nickname', nickname)
      getApp().globalData.activityStale = true
      if (this._autoTennisMode && addRes && addRes._id) {
        wx.showToast({ title: '开赛 🎾', icon: 'none' })
        setTimeout(function() {
          wx.navigateTo({ url: '/pages/tennis-mode/tennis-mode?id=' + addRes._id })
        }, 600)
      } else {
        wx.showToast({ title: '球局已发布 🎾', icon: 'none' })
        setTimeout(function() { wx.navigateBack() }, 800)
      }
    } catch(e) {
      wx.showToast({ title: '发布失败，请重试', icon: 'none' })
    }
    this.setData({ submitting: false })
  }
})
