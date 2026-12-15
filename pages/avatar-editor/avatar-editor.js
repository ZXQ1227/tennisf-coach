var app = getApp()
var catalog = require('../../utils/equipment-catalog')
var identity = require('../../utils/player-identity')

Page({
  data: {
    avatarProfile: null,
    equipped: null,
    gender: 'male',
    skinTone: 'warm_medium',
    hairStyle: 'short_sport',
    hairColor: '#232328',
    pose: 'front_hero',
    skinTones: catalog.SKIN_TONES,
    hairColors: catalog.HAIR_COLORS,
    hairStyles: catalog.HAIR_STYLES.male,
    saving: false,
    isGuest: false
  },

  onLoad: function() {
    var player = app.globalData.player || wx.getStorageSync('playerProfile') || null
    var resolved = identity.resolvePlayerIdentity(player)
    var av = resolved.avatarProfile
    var gender = av.genderPresentation
    this.setData({
      avatarProfile: av,
      equipped: resolved.equipped,
      gender: gender,
      skinTone: av.appearance.skinTone,
      hairStyle: av.appearance.hairStyle,
      hairColor: av.appearance.hairColor,
      pose: av.appearance.pose,
      hairStyles: catalog.HAIR_STYLES[gender] || catalog.HAIR_STYLES.male,
      isGuest: !(player && player.nickname)
    })
  },

  _rebuildPreview: function(patch) {
    var gender = patch.gender !== undefined ? patch.gender : this.data.gender
    var hairList = catalog.HAIR_STYLES[gender] || catalog.HAIR_STYLES.male
    var hairStyle = patch.hairStyle !== undefined ? patch.hairStyle : this.data.hairStyle
    if (!hairList.some(function(h) { return h.key === hairStyle })) {
      hairStyle = hairList[0].key
    }
    var skinTone = patch.skinTone !== undefined ? patch.skinTone : this.data.skinTone
    var hairColor = patch.hairColor !== undefined ? patch.hairColor : this.data.hairColor
    var pose = patch.pose !== undefined ? patch.pose : this.data.pose

    var avatarProfile = {
      schemaVersion: 1,
      genderPresentation: gender,
      characterId: gender === 'female' ? 'stylized_f_01' : 'stylized_m_01',
      appearance: {
        skinTone: skinTone,
        hairStyle: hairStyle,
        hairColor: hairColor,
        pose: pose
      },
      isDefault: false,
      updatedAt: Date.now()
    }

    this.setData({
      gender: gender,
      skinTone: skinTone,
      hairStyle: hairStyle,
      hairColor: hairColor,
      pose: pose,
      hairStyles: hairList,
      avatarProfile: avatarProfile
    })
  },

  onPickGender: function(e) {
    var gender = e.currentTarget.dataset.gender
    if (gender !== 'male' && gender !== 'female') return
    this._rebuildPreview({ gender: gender })
  },

  onPickSkin: function(e) {
    var key = e.currentTarget.dataset.key
    if (!key) return
    this._rebuildPreview({ skinTone: key })
  },

  onPickHairStyle: function(e) {
    var key = e.currentTarget.dataset.key
    if (!key) return
    this._rebuildPreview({ hairStyle: key })
  },

  onPickHairColor: function(e) {
    var hex = e.currentTarget.dataset.hex
    if (!hex) return
    this._rebuildPreview({ hairColor: hex })
  },

  onGoGear: function() {
    if (!app.requireAuth('/pages/gear/gear')) return
    wx.navigateTo({ url: '/pages/gear/gear' })
  },

  onSave: async function() {
    if (this.data.saving) return
    if (!app.requireAuth('/pages/avatar-editor/avatar-editor')) return
    this.setData({ saving: true })
    try {
      var res = await wx.cloud.callFunction({
        name: 'saveGear',
        data: {
          action: 'saveAvatar',
          avatarProfile: this.data.avatarProfile
        }
      })
      var result = (res && res.result) || {}
      if (!result.success) throw new Error(result.error || '保存失败')
      if (!result.avatarProfile) {
        throw new Error('云端 saveGear 仍是旧版本，请先在微信开发者工具中上传并部署 cloudfunctions/saveGear 后重试')
      }
      var saved = result.avatarProfile
      var basePlayer = app.globalData.player || wx.getStorageSync('playerProfile') || {}
      var mergedPlayer = Object.assign({}, basePlayer, { avatarProfile: saved })
      app.globalData.player = mergedPlayer
      try { wx.setStorageSync('playerProfile', mergedPlayer) } catch (e) {}
      this.setData({ saving: false, avatarProfile: saved })
      wx.showToast({ title: '角色形象已更新', icon: 'success' })
      setTimeout(function() { wx.navigateBack() }, 650)
    } catch (err) {
      console.error('[avatar-editor] saveAvatar failed:', err)
      this.setData({ saving: false })
      var msg = (err && (err.message || err.errMsg)) || '保存失败，请重试'
      if (/saveGear|旧版本|Cannot find module/.test(msg)) {
        wx.showModal({
          title: '需要部署云函数',
          content: msg,
          showCancel: false,
          confirmText: '知道了'
        })
      } else {
        wx.showToast({ title: msg.slice(0, 28), icon: 'none', duration: 2500 })
      }
    }
  }
})
