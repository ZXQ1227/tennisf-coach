var gearHealth = require('../../utils/gear-health')
var catalog = require('../../utils/equipment-catalog')
var identity = require('../../utils/player-identity')

var DEVICE_TYPES = [
  { value: 'apple_watch', label: 'Apple Watch',  icon: '⌚' },
  { value: 'garmin',      label: 'Garmin',        icon: '⌚' },
  { value: 'huawei',      label: '华为 Watch',    icon: '⌚' },
  { value: 'suunto',      label: 'Suunto',        icon: '⌚' },
  { value: 'polar',       label: 'Polar',         icon: '⌚' },
  { value: 'other',       label: '其他设备',       icon: '📱' }
]

var CATEGORY_TABS = [
  { key: 'all',       label: '全部' },
  { key: 'racket',    label: '球拍' },
  { key: 'shoe',      label: '球鞋' },
  { key: 'apparel',   label: '服装' },
  { key: 'accessory', label: '配件' },
  { key: 'device',    label: '运动设备' }
]

var STRING_TYPE_OPTIONS = gearHealth.STRING_TYPES

function uid(prefix) { return (prefix || 'g') + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000) }

function stripHealth(list) {
  return (list || []).map(function(item) {
    var copy = Object.assign({}, item)
    delete copy.health
    delete copy.isEquipped
    return copy
  })
}

Page({
  data: {
    loading: true,
    activeTab: 'all',
    categoryTabs: CATEGORY_TABS,
    showArchived: false,
    avatarProfile: null,
    equipped: null,
    loadout: { revision: 0, accessoryIds: [] },
    rackets: [],
    archivedRackets: [],
    shoes: [],
    archivedShoes: [],
    tops: [],
    archivedTops: [],
    bottoms: [],
    archivedBottoms: [],
    accessories: [],
    archivedAccessories: [],
    devices: [],
    gearAlerts: [],
    injuryAlert: null,
    healthConnection: null,
    syncPreparing: false,
    syncToken: '',
    syncTokenExpiresText: '',
    copied: false,
    showPrivacy: false,
    // sheet state
    sheetVisible: false,
    sheetType: 'racket', // 'racket' | 'shoe' | 'top' | 'bottom' | 'accessory' | 'device'
    sheetTitle: '',
    editId: '',
    editIndex: -1,
    saving: false,
    uploadingPhoto: false,
    // options
    colorSwatches: catalog.COLOR_SWATCHES,
    topStyles: catalog.TOP_STYLES,
    bottomStyles: catalog.BOTTOM_STYLES,
    accessoryTypes: catalog.ACCESSORY_TYPES,
    stringTypeOptions: STRING_TYPE_OPTIONS,
    deviceTypeOptions: DEVICE_TYPES,
    todayYmd: '',
    // form fields
    formBrand: '',
    formModel: '',
    formVariant: '',
    formColorKey: 'emerald',
    formColorway: '祖母绿',
    formWeight: '',
    formTension: '',
    formGripSize: '',
    formDampener: '',
    formSize: '',
    formStyleKey: 'polo',
    formSubType: 'cap',
    formStringTypeIndex: 0,
    formStrungAt: '',
    formStartedAt: '',
    formNotes: '',
    formEquipNow: true,
    formPhotoFileIds: [],
    formPhotoUrls: [],
    formLabel: '',
    formDeviceTypeIndex: 0,
    previewMapping: null
  },

  onLoad: async function(options) {
    getApp().bindPrivacyPopup(this)
    this._playLogs = []
    this._bodyCheckins = []
    this._rawGear = null
    this._rawLoadout = null
    this._rawAvatar = null
    this._pendingAdd = (options && options.add) || ''
    var initTab = (options && options.tab) || 'all'
    if (['all', 'racket', 'shoe', 'apparel', 'accessory', 'device'].indexOf(initTab) === -1) initTab = 'all'
    this.setData({
      todayYmd: gearHealth.formatDateYmd(Date.now()),
      activeTab: initTab
    })

    try {
      var results = await Promise.all([
        wx.cloud.callFunction({ name: 'getPlayer' }),
        wx.cloud.callFunction({ name: 'playerData', data: { action: 'sessions' } }).catch(function() { return null }),
        wx.cloud.callFunction({ name: 'playerData', data: { action: 'matches' } }).catch(function() { return null })
      ])
      var player = (results[0] && results[0].result && results[0].result.player) || {}
      var sessions = (results[1] && results[1].result && results[1].result.sessions) || []
      var matches = (results[2] && results[2].result && results[2].result.matches) || []

      var playLogs = []
      sessions.forEach(function(s) {
        if (s && s.durationSec > 0 && s.occurredAt) {
          playLogs.push({ occurredAt: s.occurredAt, durationSec: s.durationSec })
        }
      })
      matches.forEach(function(m) {
        if (m && m.occurredAt) {
          var dur = Number(m.durationSec) > 0 ? Number(m.durationSec) : 3600
          playLogs.push({ occurredAt: m.occurredAt, durationSec: dur })
        }
      })

      this._playLogs = playLogs
      this._bodyCheckins = Array.isArray(player.bodyCheckins) ? player.bodyCheckins : []
      this._rawAvatar = player.avatarProfile || null
      this.setData({ healthConnection: player.healthSync || null })
      this._applyIdentityState(player.gear || {}, player.playerLoadout || null, false)
      this.setData({ loading: false })

      if (this._pendingAdd) {
        var targetAdd = this._pendingAdd
        this._pendingAdd = ''
        if (['racket', 'shoe', 'top', 'bottom', 'accessory'].indexOf(targetAdd) !== -1) {
          this._openSheet(targetAdd, -1)
        }
      }
    } catch (e) {
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  _syncGlobalCache: function(gear, loadout) {
    var app = getApp()
    if (app && app.globalData && app.globalData.player) {
      app.globalData.player = Object.assign({}, app.globalData.player, {
        gear: gear,
        playerLoadout: loadout
      })
      try { wx.setStorageSync('playerProfile', app.globalData.player) } catch (e) {}
    }
  },

  _applyIdentityState: function(rawGear, rawLoadout, syncCache) {
    var resolved = identity.resolvePlayerIdentity({
      avatarProfile: this._rawAvatar,
      gear: rawGear,
      playerLoadout: rawLoadout
    })
    this._rawGear = resolved.gear
    this._rawLoadout = resolved.loadout
    if (syncCache) this._syncGlobalCache(resolved.gear, resolved.loadout)

    var report = gearHealth.computeGearHealthReport(
      resolved.gear,
      this._playLogs || [],
      this._bodyCheckins || [],
      Date.now(),
      resolved.loadout
    )

    var healthById = {}
    report.rackets.forEach(function(r) { healthById[r.id] = r.health })
    report.shoes.forEach(function(s) { healthById[s.id] = s.health })

    var loadout = resolved.loadout
    var accEquippedSet = {}
    ;(loadout.accessoryIds || []).forEach(function(id) { accEquippedSet[id] = true })

    function splitActiveArchived(list, category, equippedCheck) {
      var active = []
      var archived = []
      ;(list || []).forEach(function(item) {
        var decorated = Object.assign({}, item, {
          displayTitle: identity.formatGearTitle(category, item),
          displaySubtitle: identity.formatGearSubtitle(category, item),
          isEquipped: !!(item.status !== 'archived' && equippedCheck(item)),
          health: healthById[item.id] || null
        })
        if (item.status === 'archived') archived.push(decorated)
        else active.push(decorated)
      })
      return { active: active, archived: archived }
    }

    var racketsSplit = splitActiveArchived(resolved.gear.rackets, 'racket', function(r) { return loadout.racketId === r.id })
    var shoesSplit = splitActiveArchived(resolved.gear.shoes, 'shoe', function(s) { return loadout.shoesId === s.id })
    var topsSplit = splitActiveArchived(resolved.gear.apparel.tops, 'top', function(t) { return loadout.topId === t.id })
    var bottomsSplit = splitActiveArchived(resolved.gear.apparel.bottoms, 'bottom', function(b) { return loadout.bottomId === b.id })
    var accSplit = splitActiveArchived(resolved.gear.accessories, 'accessory', function(a) { return !!accEquippedSet[a.id] })

    this.setData({
      avatarProfile: resolved.avatarProfile,
      equipped: resolved.equipped,
      loadout: loadout,
      rackets: racketsSplit.active,
      archivedRackets: racketsSplit.archived,
      shoes: shoesSplit.active,
      archivedShoes: shoesSplit.archived,
      tops: topsSplit.active,
      archivedTops: topsSplit.archived,
      bottoms: bottomsSplit.active,
      archivedBottoms: bottomsSplit.archived,
      accessories: accSplit.active,
      archivedAccessories: accSplit.archived,
      devices: (resolved.gear.devices || []).map(this._enrichDevice),
      gearAlerts: report.alerts,
      injuryAlert: report.injuryAlert
    })
  },

  _enrichDevice: function(d) {
    var t = DEVICE_TYPES.find(function(x) { return x.value === d.type }) || DEVICE_TYPES[DEVICE_TYPES.length - 1]
    return Object.assign({}, d, { typeLabel: t.label, typeIcon: t.icon })
  },

  onSwitchTab: function(e) {
    var tab = e.currentTarget.dataset.tab
    if (tab) this.setData({ activeTab: tab })
  },

  onToggleArchived: function() {
    this.setData({ showArchived: !this.data.showArchived })
  },

  onGoAvatarEditor: function() {
    wx.navigateTo({ url: '/pages/avatar-editor/avatar-editor' })
  },

  // ── 一键设为当前穿戴 / 卸下配件 ──
  onEquipItem: async function(e) {
    var category = e.currentTarget.dataset.category
    var itemId = e.currentTarget.dataset.id
    if (!category || !itemId) return
    var cur = this.data.loadout || { revision: 0, accessoryIds: [] }
    var patch = {}
    if (category === 'racket') patch.racketId = itemId
    else if (category === 'shoe') patch.shoesId = itemId
    else if (category === 'top') patch.topId = itemId
    else if (category === 'bottom') patch.bottomId = itemId
    else if (category === 'accessory') {
      var list = (cur.accessoryIds || []).slice()
      var pos = list.indexOf(itemId)
      if (pos >= 0) list.splice(pos, 1)
      else list.push(itemId)
      patch.accessoryIds = list
    }

    wx.showLoading({ title: '更新穿戴...', mask: true })
    try {
      var res = await wx.cloud.callFunction({
        name: 'saveGear',
        data: {
          action: 'saveLoadout',
          loadout: patch,
          expectedRevision: cur.revision
        }
      })
      wx.hideLoading()
      var result = (res && res.result) || {}
      if (!result.success) throw new Error(result.error || '更新失败')
      if (!result.playerLoadout) throw new Error('请先在开发者工具上传部署新版 saveGear 云函数')
      this._applyIdentityState(result.gear, result.playerLoadout, true)
      wx.showToast({ title: '已更新当前穿戴', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: (err && err.message) || '更新失败，请重试', icon: 'none' })
    }
  },

  // ── 1 键记录「刚重穿线」──
  onRestringRacket: function(e) {
    var idx = e.currentTarget.dataset.index
    var target = this.data.rackets[idx]
    if (!target) return
    var self = this
    var today = gearHealth.formatDateYmd(Date.now())
    wx.showModal({
      title: '记录重新穿线',
      content: '将 ' + target.brand + ' ' + target.model + ' 的穿线日期重置为今天（' + today + '），重新开始计算球线时长？',
      confirmText: '确认重置',
      cancelText: '取消',
      confirmColor: '#B2FF33',
      success: async function(res) {
        if (!res.confirm) return
        var clean = stripHealth([target])[0]
        clean.strungAt = today
        clean.stringType = clean.stringType || 'poly'
        try {
          var call = await wx.cloud.callFunction({
            name: 'saveGear',
            data: {
              action: 'upsertGearItem',
              category: 'racket',
              item: clean,
              equipNow: !!target.isEquipped
            }
          })
          var result = (call && call.result) || {}
          if (!result.success) throw new Error(result.error || '保存失败')
          self._applyIdentityState(result.gear, result.playerLoadout, true)
          wx.showToast({ title: '已重置穿线日期', icon: 'success' })
        } catch (err) {
          wx.showToast({ title: '保存失败，请重试', icon: 'none' })
        }
      }
    })
  },

  // ── Add / Edit / Archive / Restore / Delete ──
  onAddRacket:    function() { this._openSheet('racket', -1) },
  onAddShoe:      function() { this._openSheet('shoe', -1) },
  onAddTop:       function() { this._openSheet('top', -1) },
  onAddBottom:    function() { this._openSheet('bottom', -1) },
  onAddAccessory: function() { this._openSheet('accessory', -1) },
  onAddDevice:    function() { this._openSheet('device', -1) },

  onEditItem: function(e) {
    var category = e.currentTarget.dataset.category
    var idx = Number(e.currentTarget.dataset.index)
    this._openSheet(category, idx)
  },

  onEditRacket: function(e) { this._openSheet('racket', e.currentTarget.dataset.index) },
  onEditShoe:   function(e) { this._openSheet('shoe',   e.currentTarget.dataset.index) },
  onEditDevice: function(e) { this._openSheet('device', e.currentTarget.dataset.index) },

  onArchiveItem: function(e) {
    var category = e.currentTarget.dataset.category
    var itemId = e.currentTarget.dataset.id
    var self = this
    wx.showModal({
      title: '归档这件装备',
      content: '归档后将从当前穿戴卸下，可在底部已归档列表随时恢复。',
      confirmText: '确认归档',
      confirmColor: '#B2FF33',
      success: async function(res) {
        if (!res.confirm) return
        try {
          var call = await wx.cloud.callFunction({
            name: 'saveGear',
            data: { action: 'archiveGearItem', category: category, itemId: itemId }
          })
          var result = (call && call.result) || {}
          if (!result.success) throw new Error(result.error || '归档失败')
          self._applyIdentityState(result.gear, result.playerLoadout, true)
          wx.showToast({ title: '已归档', icon: 'success' })
        } catch (err) {
          wx.showToast({ title: '操作失败，请重试', icon: 'none' })
        }
      }
    })
  },

  onRestoreItem: async function(e) {
    var category = e.currentTarget.dataset.category
    var itemId = e.currentTarget.dataset.id
    try {
      var call = await wx.cloud.callFunction({
        name: 'saveGear',
        data: { action: 'restoreGearItem', category: category, itemId: itemId }
      })
      var result = (call && call.result) || {}
      if (!result.success) throw new Error(result.error || '恢复失败')
      this._applyIdentityState(result.gear, result.playerLoadout, true)
      wx.showToast({ title: '已恢复到装备库', icon: 'success' })
    } catch (err) {
      wx.showToast({ title: '恢复失败，请重试', icon: 'none' })
    }
  },

  onDeleteItem: function(e) {
    var category = e.currentTarget.dataset.category
    var itemId = e.currentTarget.dataset.id
    var self = this
    wx.showModal({
      title: '彻底删除装备',
      content: '删除后不可恢复，如需保留历史建议改为归档。',
      confirmColor: '#FF6B6B',
      success: async function(res) {
        if (!res.confirm) return
        try {
          var call = await wx.cloud.callFunction({
            name: 'saveGear',
            data: { action: 'deleteGearItem', category: category, itemId: itemId }
          })
          var result = (call && call.result) || {}
          if (!result.success) throw new Error(result.error || '删除失败')
          self._applyIdentityState(result.gear, result.playerLoadout, true)
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (err) {
          wx.showToast({ title: '删除失败，请重试', icon: 'none' })
        }
      }
    })
  },

  onDeleteDevice: function(e) {
    var index = e.currentTarget.dataset.index
    var self = this
    wx.showModal({
      title: '确认删除设备',
      content: '删除后不可恢复',
      confirmColor: '#FF6B6B',
      success: async function(res) {
        if (!res.confirm) return
        var list = self.data.devices.slice()
        list.splice(index, 1)
        var cleanDevices = list.map(function(d) {
          return { id: d.id, type: d.type, label: d.label || '' }
        })
        try {
          var call = await wx.cloud.callFunction({
            name: 'saveGear',
            data: { action: 'saveDevices', devices: cleanDevices }
          })
          var result = (call && call.result) || {}
          if (!result.success) throw new Error(result.error || '删除失败')
          self._applyIdentityState(result.gear, self._rawLoadout, true)
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (err) {
          wx.showToast({ title: '删除失败，请重试', icon: 'none' })
        }
      }
    })
  },

  _openSheet: function(type, index) {
    var titles = {
      racket:    index >= 0 ? '编辑球拍' : '添加真实球拍',
      shoe:      index >= 0 ? '编辑球鞋' : '添加真实球鞋',
      top:       index >= 0 ? '编辑上装' : '添加网球上装',
      bottom:    index >= 0 ? '编辑下装' : '添加网球下装',
      accessory: index >= 0 ? '编辑配件' : '添加网球配件',
      device:    index >= 0 ? '编辑运动设备' : '绑定运动设备'
    }
    var today = gearHealth.formatDateYmd(Date.now())
    var defaultColor = type === 'racket' ? catalog.COLOR_SWATCHES[2]
      : type === 'bottom' ? catalog.COLOR_SWATCHES[1]
      : catalog.COLOR_SWATCHES[0]

    var form = {
      editId: '',
      formBrand: '',
      formModel: '',
      formVariant: '',
      formColorKey: defaultColor.key,
      formColorway: defaultColor.label,
      formWeight: '',
      formTension: '',
      formGripSize: '',
      formDampener: '',
      formSize: '',
      formStyleKey: type === 'bottom' ? 'shorts' : 'polo',
      formSubType: 'cap',
      formStringTypeIndex: 0,
      formStrungAt: today,
      formStartedAt: today,
      formNotes: '',
      formEquipNow: true,
      formPhotoFileIds: [],
      formPhotoUrls: [],
      formLabel: '',
      formDeviceTypeIndex: 0
    }

    var sourceMap = {
      racket: this.data.rackets,
      shoe: this.data.shoes,
      top: this.data.tops,
      bottom: this.data.bottoms,
      accessory: this.data.accessories,
      device: this.data.devices
    }
    var targetList = sourceMap[type] || []
    if (index >= 0 && targetList[index]) {
      var cur = targetList[index]
      form.editId = cur.id || ''
      if (type === 'device') {
        var dtIdx = DEVICE_TYPES.findIndex(function(x) { return x.value === cur.type })
        form.formLabel = cur.label || ''
        form.formDeviceTypeIndex = dtIdx >= 0 ? dtIdx : 0
      } else {
        form.formBrand = cur.brand || ''
        form.formModel = cur.model || ''
        form.formVariant = cur.productVariant || ''
        form.formColorKey = cur.colorKey || defaultColor.key
        form.formColorway = cur.colorway || defaultColor.label
        form.formNotes = cur.notes || ''
        form.formEquipNow = !!cur.isEquipped
        form.formPhotoFileIds = Array.isArray(cur.photoFileIds) ? cur.photoFileIds.slice(0, 3) : []
        if (type === 'racket') {
          var stIdx = STRING_TYPE_OPTIONS.findIndex(function(x) { return x.value === cur.stringType })
          form.formWeight = cur.weight || ''
          form.formTension = cur.tension || ''
          form.formGripSize = cur.gripSize || ''
          form.formDampener = cur.dampener || ''
          form.formStringTypeIndex = stIdx >= 0 ? stIdx : 0
          form.formStrungAt = cur.strungAt || ''
        } else if (type === 'shoe') {
          form.formStartedAt = cur.startedAt || ''
          form.formSize = cur.size || ''
        } else if (type === 'top' || type === 'bottom') {
          form.formStyleKey = cur.styleKey || (type === 'bottom' ? 'shorts' : 'polo')
          form.formSize = cur.size || ''
        } else if (type === 'accessory') {
          form.formSubType = cur.subType || 'cap'
        }
      }
    }

    this.setData(Object.assign({
      sheetVisible: true,
      sheetType: type,
      sheetTitle: titles[type] || '编辑装备',
      editIndex: index
    }, form))
    this._refreshPreviewMapping()
    if (form.formPhotoFileIds.length > 0) {
      this._loadTempPhotoUrls(form.formPhotoFileIds)
    }
  },

  _loadTempPhotoUrls: async function(fileIds) {
    try {
      var res = await wx.cloud.callFunction({ name: 'getTempUrls', data: { fileList: fileIds } })
      var list = (res && res.result && res.result.fileList) || []
      var urls = list.map(function(x) { return x.tempFileURL || x.fileID }).filter(Boolean)
      this.setData({ formPhotoUrls: urls })
    } catch (e) {
      this.setData({ formPhotoUrls: fileIds })
    }
  },

  _refreshPreviewMapping: function() {
    var type = this.data.sheetType
    if (type === 'device') { this.setData({ previewMapping: null }); return }
    var sw = catalog.findColorSwatch(this.data.formColorKey) || catalog.COLOR_SWATCHES[0]
    var mapping = catalog.resolveAssetMapping(type, {
      brand: this.data.formBrand,
      model: this.data.formModel,
      productVariant: this.data.formVariant,
      colorKey: this.data.formColorKey,
      colorway: this.data.formColorway || sw.label,
      primaryColor: sw.primary,
      accentColor: sw.accent,
      styleKey: this.data.formStyleKey,
      subType: this.data.formSubType
    })
    this.setData({ previewMapping: mapping })
  },

  onSheetClose: function() { this.setData({ sheetVisible: false }) },

  onPickColorSwatch: function(e) {
    var key = e.currentTarget.dataset.key
    var sw = catalog.findColorSwatch(key)
    if (!sw) return
    this.setData({ formColorKey: sw.key, formColorway: sw.label })
    this._refreshPreviewMapping()
  },

  onPickStyleKey: function(e) {
    var key = e.currentTarget.dataset.key
    if (!key) return
    this.setData({ formStyleKey: key })
    this._refreshPreviewMapping()
  },

  onPickSubType: function(e) {
    var key = e.currentTarget.dataset.key
    if (!key) return
    this.setData({ formSubType: key })
    this._refreshPreviewMapping()
  },

  onUploadPhoto: function() {
    if (this.data.uploadingPhoto) return
    var currentCount = (this.data.formPhotoFileIds || []).length
    if (currentCount >= 3) {
      wx.showToast({ title: '最多上传 3 张实物照片', icon: 'none' })
      return
    }
    var self = this
    wx.chooseMedia({
      count: 3 - currentCount,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: async function(res) {
        var files = (res && res.tempFiles) || []
        if (!files.length) return
        self.setData({ uploadingPhoto: true })
        var myOpenId = wx.getStorageSync('myOpenId') || 'player'
        var uploadedIds = self.data.formPhotoFileIds.slice()
        var previewUrls = self.data.formPhotoUrls.slice()
        try {
          for (var i = 0; i < files.length; i++) {
            var tempPath = files[i].tempFilePath
            var cloudPath = 'gear-photos/' + myOpenId + '/' + self.data.sheetType + '_' + Date.now() + '_' + i + '.jpg'
            var up = await wx.cloud.uploadFile({ cloudPath: cloudPath, filePath: tempPath })
            if (up && up.fileID) {
              uploadedIds.push(up.fileID)
              previewUrls.push(tempPath)
            }
          }
          self.setData({
            formPhotoFileIds: uploadedIds.slice(0, 3),
            formPhotoUrls: previewUrls.slice(0, 3),
            uploadingPhoto: false
          })
          wx.showToast({ title: '实物照片已添加（仅自己可见）', icon: 'none' })
        } catch (err) {
          self.setData({ uploadingPhoto: false })
          wx.showToast({ title: '照片上传失败，请重试', icon: 'none' })
        }
      }
    })
  },

  onRemovePhoto: function(e) {
    var idx = Number(e.currentTarget.dataset.index)
    var ids = this.data.formPhotoFileIds.slice()
    var urls = this.data.formPhotoUrls.slice()
    ids.splice(idx, 1)
    urls.splice(idx, 1)
    this.setData({ formPhotoFileIds: ids, formPhotoUrls: urls })
  },

  onSheetSave: async function() {
    if (this.data.saving || this.data.uploadingPhoto) return
    var type = this.data.sheetType
    var idx = this.data.editIndex

    if (type === 'device') {
      var dt = DEVICE_TYPES[this.data.formDeviceTypeIndex]
      var devItem = { id: idx >= 0 ? this.data.devices[idx].id : uid('dev'), type: dt.value, label: this.data.formLabel.trim() }
      var nextDevices = this.data.devices.map(function(d) { return { id: d.id, type: d.type, label: d.label || '' } })
      if (idx >= 0) nextDevices[idx] = devItem; else nextDevices.push(devItem)
      this.setData({ saving: true })
      try {
        var devRes = await wx.cloud.callFunction({ name: 'saveGear', data: { action: 'saveDevices', devices: nextDevices } })
        var devResult = (devRes && devRes.result) || {}
        if (!devResult.success) throw new Error(devResult.error || '保存失败')
        this._applyIdentityState(devResult.gear, this._rawLoadout, true)
        this.setData({ saving: false, sheetVisible: false })
        wx.showToast({ title: '已保存', icon: 'success' })
      } catch (err) {
        this.setData({ saving: false })
        wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' })
      }
      return
    }

    if ((type === 'racket' || type === 'shoe') && !this.data.formBrand.trim()) {
      wx.showToast({ title: '请填写品牌', icon: 'none' }); return
    }
    if ((type === 'racket' || type === 'shoe') && !this.data.formModel.trim()) {
      wx.showToast({ title: '请填写型号', icon: 'none' }); return
    }

    var sw = catalog.findColorSwatch(this.data.formColorKey) || catalog.COLOR_SWATCHES[0]
    var item = {
      id: this.data.editId || uid(type),
      brand: this.data.formBrand.trim(),
      model: this.data.formModel.trim(),
      productVariant: this.data.formVariant.trim(),
      colorKey: sw.key,
      colorway: this.data.formColorway.trim() || sw.label,
      primaryColor: sw.primary,
      accentColor: sw.accent,
      notes: this.data.formNotes.trim(),
      photoFileIds: this.data.formPhotoFileIds || [],
      source: 'manual',
      verification: 'user_confirmed',
      status: 'active'
    }

    if (type === 'racket') {
      var st = STRING_TYPE_OPTIONS[this.data.formStringTypeIndex] || STRING_TYPE_OPTIONS[0]
      item.weight = this.data.formWeight.trim()
      item.tension = this.data.formTension.trim()
      item.stringType = st.value
      item.strungAt = this.data.formStrungAt || ''
      item.gripSize = this.data.formGripSize.trim()
      item.dampener = this.data.formDampener.trim()
      item.isPrimary = !!this.data.formEquipNow
    } else if (type === 'shoe') {
      item.startedAt = this.data.formStartedAt || ''
      item.size = this.data.formSize.trim()
      item.isPrimary = !!this.data.formEquipNow
    } else if (type === 'top' || type === 'bottom') {
      item.styleKey = this.data.formStyleKey
      item.size = this.data.formSize.trim()
    } else if (type === 'accessory') {
      item.subType = this.data.formSubType
    }

    this.setData({ saving: true })
    try {
      var res = await wx.cloud.callFunction({
        name: 'saveGear',
        data: {
          action: 'upsertGearItem',
          category: type,
          item: item,
          equipNow: !!this.data.formEquipNow
        }
      })
      var result = (res && res.result) || {}
      if (!result.success) throw new Error(result.error || '保存失败')
      if (!result.gear) throw new Error('请先在开发者工具上传部署新版 saveGear 云函数')
      this._applyIdentityState(result.gear, result.playerLoadout, true)
      this.setData({ saving: false, sheetVisible: false })
      wx.showToast({ title: this.data.formEquipNow ? '已保存并更新穿戴' : '已保存到装备库', icon: 'success' })
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' })
    }
  },

  // ── 健康同步授权码（完整保留） ──
  onPrepareHealthSync: async function() {
    if (this.data.syncPreparing) return
    this.setData({ syncPreparing: true })
    try {
      var res = await wx.cloud.callFunction({ name: 'generateHealthSyncToken' })
      var result = (res && res.result) || {}
      if (!result.token) throw new Error(result.error || 'token failed')
      wx.setStorageSync('healthSyncToken', result.token)
      var expires = this._formatExpires(result.expiresAt)
      this.setData({ syncPreparing: false, syncToken: result.token, syncTokenExpiresText: expires })
      var self = this
      wx.showModal({
        title: '同步授权已准备',
        content: '授权码：\n' + result.token + '\n\n有效至 ' + expires + '。请复制到 TennisF 同步 App。',
        confirmText: '复制',
        success: function(modal) {
          if (!modal.confirm) return
          self._copySyncToken()
        },
        fail: function() {
          wx.showToast({ title: '长按上方授权码复制', icon: 'none' })
        }
      })
    } catch (error) {
      this.setData({ syncPreparing: false })
      var detail = (error && (error.message || error.errMsg)) || '未知错误'
      wx.showModal({
        title: '授权准备失败',
        content: '原因：' + detail,
        showCancel: false,
        confirmText: '知道了'
      })
    }
  },

  _formatExpires: function(ts) {
    var d = new Date(ts || Date.now())
    if (isNaN(d.getTime())) d = new Date()
    var pad = function(n) { return n < 10 ? '0' + n : String(n) }
    return pad(d.getHours()) + ':' + pad(d.getMinutes())
  },

  _copySyncToken: function() {
    var token = this.data.syncToken
    if (!token) { wx.showToast({ title: '请先生成授权码', icon: 'none' }); return }
    getApp().copyText(this, token, '授权码已复制')
  },

  onCopySyncToken: function() { this._copySyncToken() },
  onAgreePrivacy: function() { getApp().resolvePrivacy(this, 'gear-privacy-agree-btn') },
  onDenyPrivacy: function() { getApp().rejectPrivacy(this, '未授权剪贴板，可长按授权码手动复制') },
  onUnload: function() { getApp().unbindPrivacyPopup(this) },

  // ── Form inputs ──
  onBrandInput:       function(e) { this.setData({ formBrand: e.detail.value }); this._refreshPreviewMapping() },
  onModelInput:       function(e) { this.setData({ formModel: e.detail.value }); this._refreshPreviewMapping() },
  onVariantInput:     function(e) { this.setData({ formVariant: e.detail.value }); this._refreshPreviewMapping() },
  onColorwayInput:    function(e) { this.setData({ formColorway: e.detail.value }); this._refreshPreviewMapping() },
  onWeightInput:      function(e) { this.setData({ formWeight: e.detail.value }) },
  onTensionInput:     function(e) { this.setData({ formTension: e.detail.value }) },
  onGripSizeInput:    function(e) { this.setData({ formGripSize: e.detail.value }) },
  onDampenerInput:    function(e) { this.setData({ formDampener: e.detail.value }) },
  onSizeInput:        function(e) { this.setData({ formSize: e.detail.value }) },
  onStringTypeChange: function(e) { this.setData({ formStringTypeIndex: parseInt(e.detail.value, 10) || 0 }) },
  onStrungAtChange:   function(e) { this.setData({ formStrungAt: e.detail.value }) },
  onStartedAtChange:  function(e) { this.setData({ formStartedAt: e.detail.value }) },
  onNotesInput:       function(e) { this.setData({ formNotes: e.detail.value }) },
  onLabelInput:       function(e) { this.setData({ formLabel: e.detail.value }) },
  onEquipNowChange:   function(e) { this.setData({ formEquipNow: e.detail.value }) },
  onDeviceTypeChange: function(e) { this.setData({ formDeviceTypeIndex: parseInt(e.detail.value, 10) || 0 }) }
})
