'use strict'

var catalog = require('./equipment-catalog')

var VALID_GENDERS = ['male', 'female']
var DEFAULT_STAGE_IMAGES = {
  male: '/images/identity/avatar-male.jpg',
  female: '/images/identity/avatar-female.jpg'
}

function str(val, max) {
  if (typeof val !== 'string') return ''
  return val.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max || 80)
}

function buildDefaultAvatarProfile(player) {
  var gender = 'male'
  if (player && player.avatarProfile && VALID_GENDERS.indexOf(player.avatarProfile.genderPresentation) !== -1) {
    gender = player.avatarProfile.genderPresentation
  }
  return {
    schemaVersion: 1,
    genderPresentation: gender,
    characterId: gender === 'female' ? 'stylized_f_01' : 'stylized_m_01',
    appearance: {
      skinTone: 'warm_medium',
      hairStyle: gender === 'female' ? 'long_wave' : 'short_sport',
      hairColor: '#232328',
      pose: 'front_hero'
    },
    isDefault: true,
    updatedAt: 0
  }
}

function normalizeAvatarProfile(raw, player) {
  var base = buildDefaultAvatarProfile(player)
  if (!raw || typeof raw !== 'object') return base
  var gender = VALID_GENDERS.indexOf(raw.genderPresentation) !== -1 ? raw.genderPresentation : base.genderPresentation
  var validHairs = catalog.HAIR_STYLES[gender] || catalog.HAIR_STYLES.male
  var rawApp = (raw.appearance && typeof raw.appearance === 'object') ? raw.appearance : {}
  var skinValid = catalog.SKIN_TONES.some(function(s) { return s.key === rawApp.skinTone })
  var hairValid = validHairs.some(function(h) { return h.key === rawApp.hairStyle })
  var hairColorValid = typeof rawApp.hairColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawApp.hairColor)

  return {
    schemaVersion: 1,
    genderPresentation: gender,
    characterId: str(raw.characterId, 40) || (gender === 'female' ? 'stylized_f_01' : 'stylized_m_01'),
    appearance: {
      skinTone: skinValid ? rawApp.skinTone : base.appearance.skinTone,
      hairStyle: hairValid ? rawApp.hairStyle : validHairs[0].key,
      hairColor: hairColorValid ? rawApp.hairColor : base.appearance.hairColor,
      pose: rawApp.pose === 'court_ready' ? 'court_ready' : 'front_hero'
    },
    isDefault: false,
    updatedAt: Number(raw.updatedAt) || 0
  }
}

function normalizeGearItem(category, item, index) {
  if (!item || typeof item !== 'object') return null
  var id = str(item.id, 80) || (category + '_legacy_' + index)
  var status = item.status === 'archived' ? 'archived' : 'active'
  var photoFileIds = Array.isArray(item.photoFileIds)
    ? item.photoFileIds.filter(function(u) { return typeof u === 'string' && u.trim() }).slice(0, 3)
    : []

  var base = Object.assign({}, item, {
    id: id,
    brand: str(item.brand, 60),
    model: str(item.model, 80),
    productVariant: str(item.productVariant, 60),
    colorKey: str(item.colorKey, 30),
    colorway: str(item.colorway, 40),
    photoFileIds: photoFileIds,
    source: item.source === 'ai_assisted' ? 'ai_assisted' : 'manual',
    verification: item.verification === 'verified' ? 'verified' : 'user_confirmed',
    status: status
  })

  if (category === 'top') {
    base.styleKey = str(item.styleKey, 30) || 'polo'
    base.size = str(item.size, 20)
  } else if (category === 'bottom') {
    base.styleKey = str(item.styleKey, 30) || 'shorts'
    base.size = str(item.size, 20)
  } else if (category === 'accessory') {
    var accMeta = catalog.getAccessoryMeta(item.subType || 'cap')
    base.subType = accMeta.key
    base.slot = accMeta.slot
  } else if (category === 'shoe') {
    base.size = str(item.size, 20)
    base.isPrimary = !!item.isPrimary
  } else if (category === 'racket') {
    base.gripSize = str(item.gripSize, 20)
    base.dampener = str(item.dampener, 40)
    base.isPrimary = !!item.isPrimary
  }

  base.assetMapping = catalog.resolveAssetMapping(category, base)
  return base
}

function normalizeGear(rawGear) {
  var g = (rawGear && typeof rawGear === 'object') ? rawGear : {}
  var rawApparel = (g.apparel && typeof g.apparel === 'object') ? g.apparel : {}

  var rackets = (Array.isArray(g.rackets) ? g.rackets : [])
    .map(function(x, i) { return normalizeGearItem('racket', x, i) })
    .filter(Boolean)
  var shoes = (Array.isArray(g.shoes) ? g.shoes : [])
    .map(function(x, i) { return normalizeGearItem('shoe', x, i) })
    .filter(Boolean)
  var tops = (Array.isArray(rawApparel.tops) ? rawApparel.tops : [])
    .map(function(x, i) { return normalizeGearItem('top', x, i) })
    .filter(Boolean)
  var bottoms = (Array.isArray(rawApparel.bottoms) ? rawApparel.bottoms : [])
    .map(function(x, i) { return normalizeGearItem('bottom', x, i) })
    .filter(Boolean)
  var accessories = (Array.isArray(g.accessories) ? g.accessories : [])
    .map(function(x, i) { return normalizeGearItem('accessory', x, i) })
    .filter(Boolean)
  var devices = Array.isArray(g.devices) ? g.devices.slice() : []

  return {
    schemaVersion: 2,
    rackets: rackets,
    shoes: shoes,
    apparel: {
      tops: tops,
      bottoms: bottoms
    },
    accessories: accessories,
    devices: devices
  }
}

function findActiveById(list, id) {
  if (!id || !Array.isArray(list)) return null
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === id && list[i].status !== 'archived') return list[i]
  }
  return null
}

function findActivePrimaryOrFirst(list) {
  if (!Array.isArray(list)) return null
  var active = list.filter(function(x) { return x && x.status !== 'archived' })
  if (!active.length) return null
  var primary = active.find(function(x) { return x.isPrimary })
  return primary || active[0]
}

/**
 * 归一化 playerLoadout，确保：
 * 1. 只引用用户自身未归档（active）装备；
 * 2. 老用户首次读取时从 isPrimary 无损推导初始穿戴；
 * 3. accessories 按穿戴部位去重（如帽子/空顶帽/发带同属 head 槽位，最多佩戴1件）。
 */
function normalizeLoadout(rawLoadout, normalizedGear) {
  var gear = normalizedGear || normalizeGear(null)
  var hasRaw = !!(rawLoadout && typeof rawLoadout === 'object')
  var raw = hasRaw ? rawLoadout : {}

  var racket = hasRaw && raw.racketId !== undefined
    ? findActiveById(gear.rackets, raw.racketId)
    : findActivePrimaryOrFirst(gear.rackets)

  var shoe = hasRaw && raw.shoesId !== undefined
    ? findActiveById(gear.shoes, raw.shoesId)
    : findActivePrimaryOrFirst(gear.shoes)

  var top = hasRaw && raw.topId !== undefined
    ? findActiveById(gear.apparel.tops, raw.topId)
    : (gear.apparel.tops.find(function(x) { return x.status !== 'archived' }) || null)

  var bottom = hasRaw && raw.bottomId !== undefined
    ? findActiveById(gear.apparel.bottoms, raw.bottomId)
    : (gear.apparel.bottoms.find(function(x) { return x.status !== 'archived' }) || null)

  var accessoryIds = []
  var usedSlots = {}
  var candidateIds = Array.isArray(raw.accessoryIds) ? raw.accessoryIds : []
  candidateIds.forEach(function(aid) {
    var acc = findActiveById(gear.accessories, aid)
    if (!acc) return
    var slot = acc.slot || catalog.getAccessoryMeta(acc.subType).slot
    if (slot !== 'extra' && usedSlots[slot]) return
    usedSlots[slot] = true
    if (accessoryIds.indexOf(acc.id) === -1) accessoryIds.push(acc.id)
  })

  return {
    racketId: racket ? racket.id : null,
    shoesId: shoe ? shoe.id : null,
    topId: top ? top.id : null,
    bottomId: bottom ? bottom.id : null,
    accessoryIds: accessoryIds,
    revision: Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0,
    updatedAt: Number(raw.updatedAt) || 0
  }
}

/**
 * 保持 playerLoadout 与 gear.rackets[].isPrimary / gear.shoes[].isPrimary 单一真相同步，
 * 保障 utils/gear-health.js 与 h5AskCoach 无需任何特殊分支即可准确统计主力拍/鞋时长。
 */
function syncPrimaryFlags(gear, loadout) {
  var g = normalizeGear(gear)
  var l = normalizeLoadout(loadout, g)
  g.rackets = g.rackets.map(function(r) {
    return Object.assign({}, r, { isPrimary: !!(l.racketId && r.id === l.racketId && r.status !== 'archived') })
  })
  g.shoes = g.shoes.map(function(s) {
    return Object.assign({}, s, { isPrimary: !!(l.shoesId && s.id === l.shoesId && s.status !== 'archived') })
  })
  return { gear: g, loadout: l }
}

function formatGearTitle(category, item) {
  if (!item) return ''
  var name = [item.brand, item.model].filter(Boolean).join(' ').trim()
  if (name) return name
  if (category === 'top') return catalog.getStyleLabel('top', item.styleKey) || '网球上装'
  if (category === 'bottom') return catalog.getStyleLabel('bottom', item.styleKey) || '网球下装'
  if (category === 'accessory') return catalog.getAccessoryMeta(item.subType).label
  return category === 'racket' ? '网球拍' : '网球鞋'
}

function formatGearSubtitle(category, item) {
  if (!item) return ''
  var parts = []
  if (item.productVariant) parts.push(item.productVariant)
  if (item.colorway) parts.push(item.colorway)
  if (category === 'racket') {
    if (item.weight) parts.push(item.weight)
    if (item.tension) parts.push(item.tension)
  } else if (category === 'shoe' || category === 'top' || category === 'bottom') {
    if (item.size) parts.push(item.size)
  }
  return parts.join(' · ')
}

function decorateSlotItem(category, item) {
  if (!item) return null
  var mapping = item.assetMapping || catalog.resolveAssetMapping(category, item)
  return Object.assign({}, item, {
    displayTitle: formatGearTitle(category, item),
    displaySubtitle: formatGearSubtitle(category, item),
    assetMapping: mapping
  })
}

function resolvePlayerIdentity(player) {
  var p = player || {}
  var avatarProfile = normalizeAvatarProfile(p.avatarProfile, p)
  var synced = syncPrimaryFlags(p.gear, p.playerLoadout)
  var gear = synced.gear
  var loadout = synced.loadout

  var racket = decorateSlotItem('racket', findActiveById(gear.rackets, loadout.racketId))
  var shoes = decorateSlotItem('shoe', findActiveById(gear.shoes, loadout.shoesId))
  var top = decorateSlotItem('top', findActiveById(gear.apparel.tops, loadout.topId))
  var bottom = decorateSlotItem('bottom', findActiveById(gear.apparel.bottoms, loadout.bottomId))
  var accessories = loadout.accessoryIds
    .map(function(id) { return decorateSlotItem('accessory', findActiveById(gear.accessories, id)) })
    .filter(Boolean)

  var headAccessory = accessories.find(function(a) { return a.slot === 'head' }) || null
  var wristAccessory = accessories.find(function(a) { return a.slot === 'wrist' }) || null
  var feetAccessory = accessories.find(function(a) { return a.slot === 'feet' }) || null

  return {
    avatarProfile: avatarProfile,
    stageImage: DEFAULT_STAGE_IMAGES[avatarProfile.genderPresentation] || DEFAULT_STAGE_IMAGES.male,
    gear: gear,
    loadout: loadout,
    equipped: {
      racket: racket,
      shoes: shoes,
      top: top,
      bottom: bottom,
      accessories: accessories,
      headAccessory: headAccessory,
      wristAccessory: wristAccessory,
      feetAccessory: feetAccessory
    }
  }
}

function stripPrivateGearForPublic(category, item) {
  if (!item) return null
  var m = item.assetMapping || catalog.resolveAssetMapping(category, item)
  return {
    id: item.id,
    brand: item.brand || '',
    model: item.model || '',
    productVariant: item.productVariant || '',
    colorway: item.colorway || '',
    styleKey: item.styleKey || '',
    subType: item.subType || '',
    slot: item.slot || '',
    displayTitle: formatGearTitle(category, item),
    displaySubtitle: [item.productVariant, item.colorway].filter(Boolean).join(' · '),
    assetMapping: {
      assetId: m.assetId,
      category: m.category,
      styleKey: m.styleKey,
      primaryColor: m.primaryColor,
      accentColor: m.accentColor,
      trimColor: m.trimColor || '',
      displayImage: m.displayImage || '',
      seriesLabel: m.seriesLabel || '',
      matchLevel: m.matchLevel,
      matchLabel: m.matchLabel,
      shortMatchLabel: m.shortMatchLabel,
      matchTone: m.matchTone
    }
  }
}

/**
 * 公开主页安全脱敏结构：仅展示角色形象与当前穿戴的文字/涂装信息；
 * 严格不包含实物照片（photoFileIds）、私密备注（notes）、球线健康/伤病或运动手表设备。
 */
function buildPublicIdentity(player) {
  var resolved = resolvePlayerIdentity(player)
  var eq = resolved.equipped
  var publicEquipped = {
    racket: stripPrivateGearForPublic('racket', eq.racket),
    shoes: stripPrivateGearForPublic('shoe', eq.shoes),
    top: stripPrivateGearForPublic('top', eq.top),
    bottom: stripPrivateGearForPublic('bottom', eq.bottom),
    accessories: (eq.accessories || []).map(function(a) { return stripPrivateGearForPublic('accessory', a) }).filter(Boolean)
  }
  var hasAnyGear = !!(publicEquipped.racket || publicEquipped.shoes || publicEquipped.top || publicEquipped.bottom || publicEquipped.accessories.length)
  return {
    avatarProfile: resolved.avatarProfile,
    stageImage: resolved.stageImage,
    equipped: publicEquipped,
    hasAnyGear: hasAnyGear
  }
}

module.exports = {
  DEFAULT_STAGE_IMAGES: DEFAULT_STAGE_IMAGES,
  buildDefaultAvatarProfile: buildDefaultAvatarProfile,
  normalizeAvatarProfile: normalizeAvatarProfile,
  normalizeGearItem: normalizeGearItem,
  normalizeGear: normalizeGear,
  normalizeLoadout: normalizeLoadout,
  syncPrimaryFlags: syncPrimaryFlags,
  formatGearTitle: formatGearTitle,
  formatGearSubtitle: formatGearSubtitle,
  resolvePlayerIdentity: resolvePlayerIdentity,
  buildPublicIdentity: buildPublicIdentity
}
