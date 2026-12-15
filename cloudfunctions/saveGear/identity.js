'use strict'

var MAX_ITEMS_PER_CATEGORY = 30
var MAX_PHOTOS = 3
var VALID_GENDERS = ['male', 'female']
var VALID_SKINS = ['fair', 'warm_light', 'warm_medium', 'tan', 'deep']
var VALID_HAIR_BY_GENDER = {
  male: ['short_sport', 'side_sweep', 'crew_cut', 'wavy_court'],
  female: ['long_wave', 'high_pony', 'sport_bob', 'braid_sport']
}
var VALID_TOP_STYLES = ['polo', 'tee', 'tank', 'crop_polo', 'jacket']
var VALID_BOTTOM_STYLES = ['shorts', 'skirt', 'pants']
var VALID_ACC_TYPES = {
  cap: 'head',
  visor: 'head',
  headband: 'head',
  wristband: 'wrist',
  socks: 'feet',
  other: 'extra'
}

function cleanStr(val, max) {
  if (typeof val !== 'string') return ''
  return val.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max || 80)
}

function isHex(val) {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim())
}

function sanitizePhotos(list) {
  if (!Array.isArray(list)) return []
  return list
    .filter(function(x) { return typeof x === 'string' && /^cloud:\/\/cloud1-d0g1q4d5p6fc28083\./.test(x.trim()) })
    .map(function(x) { return x.trim().slice(0, 300) })
    .slice(0, MAX_PHOTOS)
}

function sanitizeAvatarProfile(input, now) {
  if (!input || typeof input !== 'object') throw new Error('角色配置无效')
  var gender = VALID_GENDERS.indexOf(input.genderPresentation) !== -1 ? input.genderPresentation : ''
  if (!gender) throw new Error('请选择有效的角色形象')
  var app = (input.appearance && typeof input.appearance === 'object') ? input.appearance : {}
  var skinTone = VALID_SKINS.indexOf(app.skinTone) !== -1 ? app.skinTone : 'warm_medium'
  var validHairs = VALID_HAIR_BY_GENDER[gender]
  var hairStyle = validHairs.indexOf(app.hairStyle) !== -1 ? app.hairStyle : validHairs[0]
  var hairColor = isHex(app.hairColor) ? app.hairColor.trim() : '#232328'
  var pose = app.pose === 'court_ready' ? 'court_ready' : 'front_hero'
  return {
    schemaVersion: 1,
    genderPresentation: gender,
    characterId: cleanStr(input.characterId, 40) || (gender === 'female' ? 'stylized_f_01' : 'stylized_m_01'),
    appearance: {
      skinTone: skinTone,
      hairStyle: hairStyle,
      hairColor: hairColor,
      pose: pose
    },
    updatedAt: now || Date.now()
  }
}

function ensureGearStructure(raw) {
  var g = (raw && typeof raw === 'object') ? raw : {}
  var ap = (g.apparel && typeof g.apparel === 'object') ? g.apparel : {}
  return {
    schemaVersion: 2,
    rackets: Array.isArray(g.rackets) ? g.rackets.slice(0, MAX_ITEMS_PER_CATEGORY) : [],
    shoes: Array.isArray(g.shoes) ? g.shoes.slice(0, MAX_ITEMS_PER_CATEGORY) : [],
    apparel: {
      tops: Array.isArray(ap.tops) ? ap.tops.slice(0, MAX_ITEMS_PER_CATEGORY) : [],
      bottoms: Array.isArray(ap.bottoms) ? ap.bottoms.slice(0, MAX_ITEMS_PER_CATEGORY) : []
    },
    accessories: Array.isArray(g.accessories) ? g.accessories.slice(0, MAX_ITEMS_PER_CATEGORY) : [],
    devices: Array.isArray(g.devices) ? g.devices.slice(0, MAX_ITEMS_PER_CATEGORY) : []
  }
}

function sanitizeGearItem(category, input, existingItem, now) {
  if (!input || typeof input !== 'object') throw new Error('装备信息无效')
  var prev = existingItem || {}
  var id = cleanStr(input.id || prev.id, 80) || (category + '_' + (now || Date.now()) + '_' + Math.floor(Math.random() * 1000))
  var brand = cleanStr(input.brand, 60)
  var model = cleanStr(input.model, 80)
  if ((category === 'racket' || category === 'shoe') && (!brand || !model)) {
    throw new Error('请填写品牌和型号')
  }

  var item = {
    id: id,
    brand: brand,
    model: model,
    productVariant: cleanStr(input.productVariant, 60),
    colorKey: cleanStr(input.colorKey, 30),
    colorway: cleanStr(input.colorway, 40),
    primaryColor: isHex(input.primaryColor) ? input.primaryColor.trim() : (isHex(prev.primaryColor) ? prev.primaryColor : ''),
    accentColor: isHex(input.accentColor) ? input.accentColor.trim() : (isHex(prev.accentColor) ? prev.accentColor : ''),
    notes: cleanStr(input.notes, 200),
    photoFileIds: input.photoFileIds !== undefined ? sanitizePhotos(input.photoFileIds) : sanitizePhotos(prev.photoFileIds),
    source: input.source === 'ai_assisted' ? 'ai_assisted' : 'manual',
    verification: input.verification === 'verified' ? 'verified' : 'user_confirmed',
    status: input.status === 'archived' ? 'archived' : 'active',
    updatedAt: now || Date.now(),
    createdAt: prev.createdAt || now || Date.now()
  }

  if (category === 'racket') {
    item.weight = cleanStr(input.weight, 30)
    item.tension = cleanStr(input.tension, 30)
    item.stringType = cleanStr(input.stringType, 20) || 'poly'
    item.strungAt = cleanStr(input.strungAt, 20)
    item.gripSize = cleanStr(input.gripSize, 20)
    item.dampener = cleanStr(input.dampener, 40)
    item.isPrimary = !!input.isPrimary
  } else if (category === 'shoe') {
    item.startedAt = cleanStr(input.startedAt, 20)
    item.size = cleanStr(input.size, 20)
    item.isPrimary = !!input.isPrimary
  } else if (category === 'top') {
    item.styleKey = VALID_TOP_STYLES.indexOf(input.styleKey) !== -1 ? input.styleKey : 'polo'
    item.size = cleanStr(input.size, 20)
  } else if (category === 'bottom') {
    item.styleKey = VALID_BOTTOM_STYLES.indexOf(input.styleKey) !== -1 ? input.styleKey : 'shorts'
    item.size = cleanStr(input.size, 20)
  } else if (category === 'accessory') {
    var subType = Object.prototype.hasOwnProperty.call(VALID_ACC_TYPES, input.subType) ? input.subType : 'cap'
    item.subType = subType
    item.slot = VALID_ACC_TYPES[subType]
  } else {
    throw new Error('不支持的装备类别')
  }

  return item
}

function getCategoryList(gear, category) {
  if (category === 'racket') return gear.rackets
  if (category === 'shoe') return gear.shoes
  if (category === 'top') return gear.apparel.tops
  if (category === 'bottom') return gear.apparel.bottoms
  if (category === 'accessory') return gear.accessories
  throw new Error('不支持的装备类别')
}

function setCategoryList(gear, category, list) {
  if (category === 'racket') gear.rackets = list
  else if (category === 'shoe') gear.shoes = list
  else if (category === 'top') gear.apparel.tops = list
  else if (category === 'bottom') gear.apparel.bottoms = list
  else if (category === 'accessory') gear.accessories = list
}

function findActive(list, id) {
  if (!id || !Array.isArray(list)) return null
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === id && list[i].status !== 'archived') return list[i]
  }
  return null
}

function reconcileLoadoutAndPrimary(gear, rawLoadout, now, bumpRevision) {
  var g = ensureGearStructure(gear)
  var prev = (rawLoadout && typeof rawLoadout === 'object') ? rawLoadout : {}

  var racket = prev.racketId !== undefined
    ? findActive(g.rackets, prev.racketId)
    : (g.rackets.find(function(r) { return r && r.status !== 'archived' && r.isPrimary }) || g.rackets.find(function(r) { return r && r.status !== 'archived' }) || null)

  var shoe = prev.shoesId !== undefined
    ? findActive(g.shoes, prev.shoesId)
    : (g.shoes.find(function(s) { return s && s.status !== 'archived' && s.isPrimary }) || g.shoes.find(function(s) { return s && s.status !== 'archived' }) || null)

  var top = prev.topId !== undefined
    ? findActive(g.apparel.tops, prev.topId)
    : (g.apparel.tops.find(function(t) { return t && t.status !== 'archived' }) || null)

  var bottom = prev.bottomId !== undefined
    ? findActive(g.apparel.bottoms, prev.bottomId)
    : (g.apparel.bottoms.find(function(b) { return b && b.status !== 'archived' }) || null)

  var accessoryIds = []
  var usedSlots = {}
  ;(Array.isArray(prev.accessoryIds) ? prev.accessoryIds : []).forEach(function(aid) {
    var acc = findActive(g.accessories, aid)
    if (!acc) return
    var slot = acc.slot || VALID_ACC_TYPES[acc.subType] || 'extra'
    if (slot !== 'extra' && usedSlots[slot]) return
    usedSlots[slot] = true
    if (accessoryIds.indexOf(acc.id) === -1) accessoryIds.push(acc.id)
  })

  // 同步 isPrimary 到球拍与球鞋，保障 gear-health 与 h5AskCoach 一致
  g.rackets = g.rackets.map(function(r) {
    return Object.assign({}, r, { isPrimary: !!(racket && r.id === racket.id && r.status !== 'archived') })
  })
  g.shoes = g.shoes.map(function(s) {
    return Object.assign({}, s, { isPrimary: !!(shoe && s.id === shoe.id && s.status !== 'archived') })
  })

  var baseRev = Number.isInteger(prev.revision) && prev.revision >= 0 ? prev.revision : 0
  var loadout = {
    racketId: racket ? racket.id : null,
    shoesId: shoe ? shoe.id : null,
    topId: top ? top.id : null,
    bottomId: bottom ? bottom.id : null,
    accessoryIds: accessoryIds,
    revision: bumpRevision ? baseRev + 1 : baseRev,
    updatedAt: now || Date.now()
  }
  return { gear: g, loadout: loadout }
}

/**
 * 校验并应用用户显式提交的新穿戴（必须全部属于当前用户且未归档，带乐观锁校验）
 */
function applyExplicitLoadout(existingGear, existingLoadout, patch, expectedRevision, now) {
  var g = ensureGearStructure(existingGear)
  var cur = reconcileLoadoutAndPrimary(g, existingLoadout, now, false).loadout

  if (expectedRevision !== undefined && expectedRevision !== null && Number(expectedRevision) !== cur.revision) {
    throw new Error('穿戴配置已在其他操作中更新，请刷新后重试')
  }

  var next = Object.assign({}, cur)

  if (Object.prototype.hasOwnProperty.call(patch, 'racketId')) {
    if (patch.racketId === null || patch.racketId === '') next.racketId = null
    else {
      if (!findActive(g.rackets, patch.racketId)) throw new Error('所选球拍不存在或已归档')
      next.racketId = patch.racketId
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'shoesId')) {
    if (patch.shoesId === null || patch.shoesId === '') next.shoesId = null
    else {
      if (!findActive(g.shoes, patch.shoesId)) throw new Error('所选球鞋不存在或已归档')
      next.shoesId = patch.shoesId
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'topId')) {
    if (patch.topId === null || patch.topId === '') next.topId = null
    else {
      if (!findActive(g.apparel.tops, patch.topId)) throw new Error('所选上装不存在或已归档')
      next.topId = patch.topId
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'bottomId')) {
    if (patch.bottomId === null || patch.bottomId === '') next.bottomId = null
    else {
      if (!findActive(g.apparel.bottoms, patch.bottomId)) throw new Error('所选下装不存在或已归档')
      next.bottomId = patch.bottomId
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'accessoryIds')) {
    if (!Array.isArray(patch.accessoryIds)) throw new Error('配件列表无效')
    var checked = []
    var slots = {}
    for (var i = 0; i < patch.accessoryIds.length; i++) {
      var aid = patch.accessoryIds[i]
      var acc = findActive(g.accessories, aid)
      if (!acc) throw new Error('所选配件不存在或已归档')
      var slot = acc.slot || VALID_ACC_TYPES[acc.subType] || 'extra'
      if (slot !== 'extra') {
        // 同部位后者覆盖前者，保持每部位最多1件
        for (var k = checked.length - 1; k >= 0; k--) {
          var prevAcc = findActive(g.accessories, checked[k])
          if (prevAcc && (prevAcc.slot || VALID_ACC_TYPES[prevAcc.subType]) === slot) {
            checked.splice(k, 1)
          }
        }
        slots[slot] = true
      }
      if (checked.indexOf(acc.id) === -1) checked.push(acc.id)
    }
    next.accessoryIds = checked
  }

  return reconcileLoadoutAndPrimary(g, next, now, true)
}

/**
 * 兼容旧版 saveGear({ gear }) 整对象调用：
 * 保留数据库中既有的 apparel、accessories、schemaVersion，以及旧客户端不认识的新增装备字段，
 * 防止老版本小程序保存覆盖新版本数据。
 */
function mergeLegacyGearPayload(existingGear, existingLoadout, incomingGear, now) {
  var prevGear = ensureGearStructure(existingGear)
  var inc = (incomingGear && typeof incomingGear === 'object') ? incomingGear : {}

  function mergeList(prevList, incList) {
    if (!Array.isArray(incList)) return prevList
    var prevById = {}
    prevList.forEach(function(item) { if (item && item.id) prevById[item.id] = item })
    return incList.slice(0, MAX_ITEMS_PER_CATEGORY).map(function(item) {
      if (!item || typeof item !== 'object') return item
      var old = item.id ? prevById[item.id] : null
      if (!old) return item
      // 保留老客户端未携带的新增字段（如 colorway/photoFileIds/productVariant/status/gripSize/dampener）
      return Object.assign({}, old, item)
    })
  }

  var merged = {
    schemaVersion: 2,
    rackets: mergeList(prevGear.rackets, inc.rackets),
    shoes: mergeList(prevGear.shoes, inc.shoes),
    apparel: {
      tops: inc.apparel && Array.isArray(inc.apparel.tops) ? mergeList(prevGear.apparel.tops, inc.apparel.tops) : prevGear.apparel.tops,
      bottoms: inc.apparel && Array.isArray(inc.apparel.bottoms) ? mergeList(prevGear.apparel.bottoms, inc.apparel.bottoms) : prevGear.apparel.bottoms
    },
    accessories: Array.isArray(inc.accessories) ? mergeList(prevGear.accessories, inc.accessories) : prevGear.accessories,
    devices: Array.isArray(inc.devices) ? inc.devices.slice(0, MAX_ITEMS_PER_CATEGORY) : prevGear.devices
  }

  // 如果旧版页面切换了 isPrimary，同步更新 playerLoadout 对应槽位
  var nextLoadout = Object.assign({}, existingLoadout || {})
  var primaryRacket = merged.rackets.find(function(r) { return r && r.status !== 'archived' && r.isPrimary })
  if (primaryRacket) nextLoadout.racketId = primaryRacket.id
  else if (nextLoadout.racketId && !findActive(merged.rackets, nextLoadout.racketId)) nextLoadout.racketId = null

  var primaryShoe = merged.shoes.find(function(s) { return s && s.status !== 'archived' && s.isPrimary })
  if (primaryShoe) nextLoadout.shoesId = primaryShoe.id
  else if (nextLoadout.shoesId && !findActive(merged.shoes, nextLoadout.shoesId)) nextLoadout.shoesId = null

  return reconcileLoadoutAndPrimary(merged, nextLoadout, now, true)
}

function upsertGearItemState(existingGear, existingLoadout, category, rawItem, equipNow, now) {
  var g = ensureGearStructure(existingGear)
  var list = getCategoryList(g, category).slice()
  var idx = rawItem && rawItem.id ? list.findIndex(function(x) { return x && x.id === rawItem.id }) : -1
  if (idx === -1 && list.length >= MAX_ITEMS_PER_CATEGORY) {
    throw new Error('该分类装备数量已达上限')
  }
  var clean = sanitizeGearItem(category, rawItem, idx >= 0 ? list[idx] : null, now)
  if (idx >= 0) list[idx] = clean
  else list.push(clean)
  setCategoryList(g, category, list)

  var base = reconcileLoadoutAndPrimary(g, existingLoadout, now, false)
  var nextLoadout = Object.assign({}, base.loadout)
  var shouldEquip = !!equipNow || ((category === 'racket' || category === 'shoe') && clean.isPrimary)
  // 若该槽位当前为空且新增的是有效装备，自动穿戴提升体验
  if (!shouldEquip && clean.status !== 'archived') {
    if (category === 'racket' && !nextLoadout.racketId) shouldEquip = true
    else if (category === 'shoe' && !nextLoadout.shoesId) shouldEquip = true
    else if (category === 'top' && !nextLoadout.topId) shouldEquip = true
    else if (category === 'bottom' && !nextLoadout.bottomId) shouldEquip = true
  }

  if (shouldEquip && clean.status !== 'archived') {
    if (category === 'racket') nextLoadout.racketId = clean.id
    else if (category === 'shoe') nextLoadout.shoesId = clean.id
    else if (category === 'top') nextLoadout.topId = clean.id
    else if (category === 'bottom') nextLoadout.bottomId = clean.id
    else if (category === 'accessory') {
      var patchRes = applyExplicitLoadout(g, nextLoadout, {
        accessoryIds: (nextLoadout.accessoryIds || []).concat([clean.id])
      }, nextLoadout.revision, now)
      return { gear: patchRes.gear, loadout: patchRes.loadout, item: clean }
    }
  } else if ((category === 'racket' && nextLoadout.racketId === clean.id && !clean.isPrimary && equipNow === false) || clean.status === 'archived') {
    if (category === 'racket' && nextLoadout.racketId === clean.id) nextLoadout.racketId = null
    if (category === 'shoe' && nextLoadout.shoesId === clean.id) nextLoadout.shoesId = null
    if (category === 'top' && nextLoadout.topId === clean.id) nextLoadout.topId = null
    if (category === 'bottom' && nextLoadout.bottomId === clean.id) nextLoadout.bottomId = null
    if (category === 'accessory') {
      nextLoadout.accessoryIds = (nextLoadout.accessoryIds || []).filter(function(id) { return id !== clean.id })
    }
  }

  var synced = reconcileLoadoutAndPrimary(g, nextLoadout, now, true)
  return { gear: synced.gear, loadout: synced.loadout, item: clean }
}

function mutateGearStatusOrDelete(existingGear, existingLoadout, category, itemId, mode, now) {
  var g = ensureGearStructure(existingGear)
  var list = getCategoryList(g, category).slice()
  var idx = list.findIndex(function(x) { return x && x.id === itemId })
  if (idx === -1) throw new Error('装备不存在')

  if (mode === 'archive') {
    list[idx] = Object.assign({}, list[idx], { status: 'archived', isPrimary: false, updatedAt: now || Date.now() })
  } else if (mode === 'restore') {
    list[idx] = Object.assign({}, list[idx], { status: 'active', updatedAt: now || Date.now() })
  } else if (mode === 'delete') {
    list.splice(idx, 1)
  } else {
    throw new Error('不支持的操作')
  }
  setCategoryList(g, category, list)

  var cur = Object.assign({}, existingLoadout || {})
  // 归档或删除当前穿戴中的装备时，自动清理并优先顺延到同品类下一件有效装备（球拍/球鞋/服装）
  var fallback = list.find(function(x) { return x && x.status !== 'archived' }) || null
  if (mode === 'archive' || mode === 'delete') {
    if (category === 'racket' && cur.racketId === itemId) cur.racketId = fallback ? fallback.id : null
    if (category === 'shoe' && cur.shoesId === itemId) cur.shoesId = fallback ? fallback.id : null
    if (category === 'top' && cur.topId === itemId) cur.topId = fallback ? fallback.id : null
    if (category === 'bottom' && cur.bottomId === itemId) cur.bottomId = fallback ? fallback.id : null
    if (category === 'accessory') {
      cur.accessoryIds = (cur.accessoryIds || []).filter(function(id) { return id !== itemId })
    }
  }
  return reconcileLoadoutAndPrimary(g, cur, now, true)
}

module.exports = {
  sanitizeAvatarProfile: sanitizeAvatarProfile,
  ensureGearStructure: ensureGearStructure,
  sanitizeGearItem: sanitizeGearItem,
  reconcileLoadoutAndPrimary: reconcileLoadoutAndPrimary,
  applyExplicitLoadout: applyExplicitLoadout,
  mergeLegacyGearPayload: mergeLegacyGearPayload,
  upsertGearItemState: upsertGearItemState,
  mutateGearStatusOrDelete: mutateGearStatusOrDelete
}
