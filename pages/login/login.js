var app = getApp()

Page({
  data: {
    avatarUrl: '',
    nickname: '',
    saving: false,
    showPrivacy: false,
    canGoBack: false,
    showNickBar: false,
    focusNick: false,
    statusBarHeight: 44,
    navTopPx: 8,
    kbOffset: 0
  },

  onLoad: function(options) {
    this._returnUrl = options.return ? decodeURIComponent(options.return) : ''
    var pages = getCurrentPages()
    this.setData({ canGoBack: pages.length > 1 })
    var sysInfo = wx.getWindowInfo()
    var statusBarHeight = sysInfo.statusBarHeight || 44
    var menu = wx.getMenuButtonBoundingClientRect()
    var navHPx = 72 / 750 * sysInfo.windowWidth
    var navTopPx = Math.round(menu.top + menu.height / 2 - navHPx / 2)
    this.setData({ statusBarHeight: statusBarHeight, navTopPx: navTopPx })
    var self = this
    app.globalData._onPrivacyNeeded = function() {
      self.setData({ showPrivacy: true })
    }
    // 注意：不在 onLoad 因历史页面悬挂的 privacyResolve 自动弹窗——
    // 审核合规要求进入页面时不先弹授权，隐私弹窗只在本页触发隐私 API 时才出现
    this._kbHandler = function(res) {
      self.setData({ kbOffset: res.height })
    }
    wx.onKeyboardHeightChange(this._kbHandler)
  },

  onUnload: function() {
    // 只解绑本页面的监听，避免误清其他页面的键盘监听
    if (this._kbHandler) wx.offKeyboardHeightChange(this._kbHandler)
  },

  onAgreePrivacy: function() {
    var resolve = app.globalData._privacyResolve
    if (resolve) {
      resolve({ buttonId: 'privacy-agree-btn' })
      app.globalData._privacyResolve = null
    }
    this.setData({ showPrivacy: false })
  },

  onDenyPrivacy: function() {
    var app = getApp()
    if (app.globalData._privacyResolve) app.globalData._privacyResolve = null
    this.setData({ showPrivacy: false })
    wx.showToast({ title: '需要授权才能继续', icon: 'none' })
  },

  goBack: function() { wx.navigateBack() },

  onChooseAvatar: function(e) {
    var tempUrl = e.detail.avatarUrl
    var self = this
    this.setData({ avatarUrl: tempUrl, showNickBar: true, focusNick: true })
    // 渲染稳定后复位，避免后续 setData 重复触发聚焦
    setTimeout(function() { self.setData({ focusNick: false }) }, 600)
    wx.cloud.uploadFile({
      cloudPath: 'avatars/' + Date.now() + '.jpg',
      filePath: tempUrl,
      success: function(res) {
        self.setData({ avatarUrl: res.fileID })
        wx.setStorageSync('avatarUrl', res.fileID)
      },
      fail: function() {}
    })
  },

  onNickFocus: function() {},

  onNickBlur: function() {},

  onNicknameInput: function(e) {
    this.setData({ nickname: e.detail.value })
  },

  confirm: async function() {
    var nickname = (this.data.nickname || '').trim()
    if (!nickname) {
      wx.showToast({ title: '请填写昵称', icon: 'none' })
      return
    }
    if (this.data.saving) return
    this.setData({ saving: true })
    wx.showLoading({ title: '正在登录...', mask: true })

    var avatarUrl = this.data.avatarUrl

    // 头像是临时路径时再试一次上传
    if (avatarUrl && avatarUrl.indexOf('cloud://') === -1 && avatarUrl.indexOf('http') === -1) {
      try {
        var res = await wx.cloud.uploadFile({
          cloudPath: 'avatars/' + Date.now() + '.jpg',
          filePath: avatarUrl
        })
        avatarUrl = res.fileID
        wx.setStorageSync('avatarUrl', avatarUrl)
      } catch(e) { console.error('[login] avatar upload failed:', e) }
    }

    var isNew = true
    var saveFailed = false
    try {
      var saveRes = await wx.cloud.callFunction({
        name: 'savePlayer',
        data: { nickname: nickname, avatarUrl: avatarUrl || '' }
      })
      isNew = !!(saveRes.result && saveRes.result.isNew)
    } catch(e) {
      // savePlayer 失败时不能按"新用户"处理——否则会用残缺档案覆盖老用户的本地缓存
      console.error('[login] savePlayer failed:', e)
      saveFailed = true
    }

    if (saveFailed) {
      // 云端保存失败：仅更新昵称/头像两个字段，保留本地已有的完整档案
      var partial = Object.assign({}, app.globalData.player || {}, { nickname: nickname, avatarUrl: avatarUrl || (app.globalData.player || {}).avatarUrl || '' })
      app.globalData.player = partial
      wx.setStorageSync('playerProfile', partial)
      wx.hideLoading()
      wx.showToast({ title: '网络不佳，档案将稍后同步', icon: 'none' })
      setTimeout(function() { wx.navigateBack() }, 800)
      return
    }

    if (!isNew) {
      // 老用户：从云端拉全量档案，防止退出重登后字段丢失
      try {
        var playerRes = await wx.cloud.callFunction({ name: 'getPlayer' })
        var full = (playerRes.result && playerRes.result.player) || {}
        var merged = Object.assign({}, full, { nickname: nickname, avatarUrl: avatarUrl || full.avatarUrl || '' })
        app.globalData.player = merged
        wx.setStorageSync('playerProfile', merged)
      } catch(e) {
        var fallback = Object.assign({}, app.globalData.player || {}, { nickname: nickname, avatarUrl: avatarUrl || '' })
        app.globalData.player = fallback
        wx.setStorageSync('playerProfile', fallback)
      }
    } else {
      var player = Object.assign({}, app.globalData.player || {}, { nickname: nickname, avatarUrl: avatarUrl || '' })
      app.globalData.player = player
      wx.setStorageSync('playerProfile', player)
    }
    wx.setStorageSync('nickname', nickname)

    wx.hideLoading()

    if (isNew) {
      wx.redirectTo({ url: '/pages/setup/setup' })
    } else {
      if (this._returnUrl) {
        wx.redirectTo({ url: this._returnUrl })
      } else {
        wx.reLaunch({ url: '/pages/profile/profile' })
      }
    }
  },

  noop: function() {}
})
