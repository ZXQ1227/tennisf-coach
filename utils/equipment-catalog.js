'use strict'

var COLOR_SWATCHES = [
  { key: 'white',    label: '经典白', primary: '#F5F7F5', accent: '#B2FF33' },
  { key: 'charcoal', label: '夜场黑', primary: '#252B28', accent: '#B2FF33' },
  { key: 'emerald',  label: '祖母绿', primary: '#1E6B4B', accent: '#B2FF33' },
  { key: 'navy',     label: '深海蓝', primary: '#1E3A5F', accent: '#38BDF8' },
  { key: 'cobalt',   label: '电光蓝', primary: '#2563EB', accent: '#E0F2FE' },
  { key: 'lime',     label: '荧光绿', primary: '#A3E635', accent: '#14261C' },
  { key: 'yellow',   label: '竞速黄', primary: '#FACC15', accent: '#1F2421' },
  { key: 'crimson',  label: '烈焰红', primary: '#DC2626', accent: '#1E1E24' },
  { key: 'coral',    label: '陶土橙', primary: '#EA580C', accent: '#FEF3C7' },
  { key: 'slate',    label: '冷岩灰', primary: '#525C57', accent: '#D1FAE5' }
]

var SKIN_TONES = [
  { key: 'fair',        label: '瓷白', hex: '#F6D7C3', shade: '#DDA88A' },
  { key: 'warm_light',  label: '自然白', hex: '#EFC3A4', shade: '#CC916C' },
  { key: 'warm_medium', label: '阳光麦', hex: '#DF9F73', shade: '#B67247' },
  { key: 'tan',         label: '小麦棕', hex: '#C68255', shade: '#965A34' },
  { key: 'deep',        label: '深古铜', hex: '#8E5739', shade: '#633822' }
]

var HAIR_COLORS = [
  { key: 'jet',      label: '炭黑', hex: '#232328' },
  { key: 'espresso', label: '深咖', hex: '#3E2A20' },
  { key: 'chestnut', label: '栗棕', hex: '#6B4229' },
  { key: 'ash',      label: '雾灰', hex: '#647078' }
]

var HAIR_STYLES = {
  male: [
    { key: 'short_sport', label: '清爽短发' },
    { key: 'side_sweep',  label: '侧分纹理' },
    { key: 'crew_cut',    label: '利落寸头' },
    { key: 'wavy_court',  label: '微卷中短' }
  ],
  female: [
    { key: 'long_wave',   label: '微卷长发' },
    { key: 'high_pony',   label: '高马尾' },
    { key: 'sport_bob',   label: '利落短发' },
    { key: 'braid_sport', label: '运动双编' }
  ]
}

var TOP_STYLES = [
  { key: 'polo',     label: '网球 Polo 衫' },
  { key: 'tee',      label: '速干运动 T 恤' },
  { key: 'tank',     label: '无袖运动背心' },
  { key: 'crop_polo',label: '短款网球 Polo' },
  { key: 'jacket',   label: '热身运动外套' }
]

var BOTTOM_STYLES = [
  { key: 'shorts',   label: '网球运动短裤' },
  { key: 'skirt',    label: '网球百褶裙' },
  { key: 'pants',    label: '运动长裤' }
]

var ACCESSORY_TYPES = [
  { key: 'cap',       label: '网球鸭舌帽', slot: 'head',  visual: true },
  { key: 'visor',     label: '空顶遮阳帽', slot: 'head',  visual: true },
  { key: 'headband',  label: '运动发带',   slot: 'head',  visual: true },
  { key: 'wristband', label: '吸汗护腕',   slot: 'wrist', visual: true },
  { key: 'socks',     label: '专业网球袜', slot: 'feet',  visual: true },
  { key: 'other',     label: '其他配件',   slot: 'extra', visual: false }
]

// 主流真实球拍涂装映射字典（严格只映射轮廓与配色风格，不伪造官方文字 Logo）
var RACKET_CATALOG = [
  {
    assetId: 'racket_blade_v9',
    brandPattern: /wilson/i,
    modelPattern: /blade/i,
    variantPattern: /v9|98|100/i,
    styleKey: 'blade_emerald',
    primaryColor: '#1E6B4B',
    accentColor: '#252B28',
    trimColor: '#B2FF33',
    gripColor: '#F5F7F5',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Blade 祖母绿涂装'
  },
  {
    assetId: 'racket_prostaff',
    brandPattern: /wilson/i,
    modelPattern: /pro\s*staff|rf/i,
    styleKey: 'prostaff_noir',
    primaryColor: '#24272B',
    accentColor: '#991B1B',
    trimColor: '#D4A373',
    gripColor: '#1F2421',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Pro Staff 经典黑金'
  },
  {
    assetId: 'racket_clash',
    brandPattern: /wilson/i,
    modelPattern: /clash/i,
    styleKey: 'clash_crimson',
    primaryColor: '#B91C1C',
    accentColor: '#1F2421',
    trimColor: '#E5E7EB',
    gripColor: '#1F2421',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Clash 炭红涂装'
  },
  {
    assetId: 'racket_pure_aero',
    brandPattern: /babolat/i,
    modelPattern: /aero/i,
    styleKey: 'aero_volt',
    primaryColor: '#EAB308',
    accentColor: '#1F2421',
    trimColor: '#FACC15',
    gripColor: '#1F2421',
    displayImage: '/images/identity/gear-racket-aero.jpg',
    seriesLabel: 'Pure Aero 竞速黄黑'
  },
  {
    assetId: 'racket_pure_drive',
    brandPattern: /babolat/i,
    modelPattern: /drive/i,
    styleKey: 'drive_cobalt',
    primaryColor: '#1D4ED8',
    accentColor: '#0F172A',
    trimColor: '#38BDF8',
    gripColor: '#F5F7F5',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Pure Drive 钴蓝涂装'
  },
  {
    assetId: 'racket_pure_strike',
    brandPattern: /babolat/i,
    modelPattern: /strike/i,
    styleKey: 'strike_white',
    primaryColor: '#F3F4F6',
    accentColor: '#EF4444',
    trimColor: '#1F2937',
    gripColor: '#F5F7F5',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Pure Strike 白橙涂装'
  },
  {
    assetId: 'racket_ezone',
    brandPattern: /yonex/i,
    modelPattern: /ezone/i,
    styleKey: 'ezone_blue',
    primaryColor: '#2563EB',
    accentColor: '#172554',
    trimColor: '#38BDF8',
    gripColor: '#F5F7F5',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'EZONE 宝石蓝涂装'
  },
  {
    assetId: 'racket_vcore',
    brandPattern: /yonex/i,
    modelPattern: /vcore/i,
    styleKey: 'vcore_red',
    primaryColor: '#DC2626',
    accentColor: '#1E293B',
    trimColor: '#38BDF8',
    gripColor: '#1F2421',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'VCORE 烈焰红涂装'
  },
  {
    assetId: 'racket_percept',
    brandPattern: /yonex/i,
    modelPattern: /percept/i,
    styleKey: 'percept_olive',
    primaryColor: '#3F6212',
    accentColor: '#1C1917',
    trimColor: '#EC4899',
    gripColor: '#F5F7F5',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Percept 橄榄绿涂装'
  },
  {
    assetId: 'racket_speed',
    brandPattern: /head/i,
    modelPattern: /speed/i,
    styleKey: 'speed_mono',
    primaryColor: '#F5F7F5',
    accentColor: '#18181B',
    trimColor: '#A1A1AA',
    gripColor: '#18181B',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'Speed 黑白涂装'
  },
  {
    assetId: 'racket_radical',
    brandPattern: /head/i,
    modelPattern: /radical/i,
    styleKey: 'radical_orange',
    primaryColor: '#EA580C',
    accentColor: '#1E293B',
    trimColor: '#FB923C',
    gripColor: '#1F2421',
    displayImage: '/images/identity/gear-racket-aero.jpg',
    seriesLabel: 'Radical 橙灰涂装'
  },
  {
    assetId: 'racket_tfight',
    brandPattern: /tecnifibre/i,
    modelPattern: /t-?fight|tf40/i,
    styleKey: 'tfight_white',
    primaryColor: '#F8FAFC',
    accentColor: '#1E3A8A',
    trimColor: '#DC2626',
    gripColor: '#F8FAFC',
    displayImage: '/images/identity/gear-racket-blade.jpg',
    seriesLabel: 'T-Fight 法式白涂装'
  }
]

var SHOE_CATALOG = [
  {
    assetId: 'shoe_gr9',
    brandPattern: /asics/i,
    modelPattern: /resolution|gr\s*9|gr\s*8|gr\s*x/i,
    styleKey: 'stability_court',
    primaryColor: '#F5F7F5',
    accentColor: '#1E3A5F',
    trimColor: '#38BDF8',
    displayImage: '/images/identity/gear-outfit-shoes.jpg',
    seriesLabel: 'Gel-Resolution 稳定款'
  },
  {
    assetId: 'shoe_court_ff',
    brandPattern: /asics/i,
    modelPattern: /court\s*ff|solution\s*speed/i,
    styleKey: 'speed_court',
    primaryColor: '#1E3A5F',
    accentColor: '#B2FF33',
    trimColor: '#F5F7F5',
    displayImage: '/images/identity/gear-outfit-shoes.jpg',
    seriesLabel: 'Asics 竞速硬地款'
  },
  {
    assetId: 'shoe_vapor',
    brandPattern: /nike/i,
    modelPattern: /vapor|gp\s*turbo|challenge/i,
    styleKey: 'vapor_pro',
    primaryColor: '#F5F7F5',
    accentColor: '#252B28',
    trimColor: '#B2FF33',
    displayImage: '/images/identity/gear-outfit-shoes.jpg',
    seriesLabel: 'Nike Vapor 轻量款'
  },
  {
    assetId: 'shoe_barricade',
    brandPattern: /adidas/i,
    modelPattern: /barricade|ubersonic|cybersonic/i,
    styleKey: 'barricade_pro',
    primaryColor: '#252B28',
    accentColor: '#F5F7F5',
    trimColor: '#B2FF33',
    displayImage: '/images/identity/gear-outfit-shoes.jpg',
    seriesLabel: 'Adidas 球场稳固款'
  },
  {
    assetId: 'shoe_yonex_ec',
    brandPattern: /yonex/i,
    modelPattern: /eclipsion|sonicage|fusionrev/i,
    styleKey: 'yonex_court',
    primaryColor: '#1D4ED8',
    accentColor: '#F5F7F5',
    trimColor: '#38BDF8',
    displayImage: '/images/identity/gear-outfit-shoes.jpg',
    seriesLabel: 'Yonex 缓震硬地款'
  }
]

var MATCH_LEVEL_META = {
  exact:   { level: 'exact',   label: '经典涂装对应', shortLabel: '精确映射', tone: 'lime' },
  close:   { level: 'close',   label: '外观近似对应', shortLabel: '近似映射', tone: 'teal' },
  generic: { level: 'generic', label: '品类配色映射', shortLabel: '通用配色', tone: 'muted' },
  pending: { level: 'pending', label: '暂未建模展示', shortLabel: '待补充',   tone: 'dim' }
}

function findColorSwatch(colorInput) {
  if (!colorInput) return null
  var raw = String(colorInput).trim().toLowerCase()
  for (var i = 0; i < COLOR_SWATCHES.length; i++) {
    var sw = COLOR_SWATCHES[i]
    if (sw.key === raw || sw.label.toLowerCase() === raw || sw.primary.toLowerCase() === raw) return sw
  }
  if (/白|white|ivory|cream/.test(raw)) return COLOR_SWATCHES[0]
  if (/黑|炭|black|dark/.test(raw)) return COLOR_SWATCHES[1]
  if (/祖母绿|墨绿|深绿|emerald|forest/.test(raw)) return COLOR_SWATCHES[2]
  if (/藏青|深蓝|海蓝|navy/.test(raw)) return COLOR_SWATCHES[3]
  if (/蓝|blue|cobalt|cyan|青/.test(raw)) return COLOR_SWATCHES[4]
  if (/荧光|草绿|绿|lime|green|volt/.test(raw)) return COLOR_SWATCHES[5]
  if (/黄|金|yellow|gold/.test(raw)) return COLOR_SWATCHES[6]
  if (/红|crimson|red|酒红/.test(raw)) return COLOR_SWATCHES[7]
  if (/橙|橘|orange|coral/.test(raw)) return COLOR_SWATCHES[8]
  if (/灰|银|grey|gray|silver|slate/.test(raw)) return COLOR_SWATCHES[9]
  return null
}

function isHexColor(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim())
}

function pickColors(item, fallbackPrimary, fallbackAccent) {
  var sw = findColorSwatch(item && (item.colorKey || item.colorway))
  var primary = isHexColor(item && item.primaryColor) ? item.primaryColor : (sw ? sw.primary : fallbackPrimary)
  var accent = isHexColor(item && item.accentColor) ? item.accentColor : (sw ? sw.accent : fallbackAccent)
  return { primaryColor: primary, accentColor: accent, colorLabel: (item && item.colorway) || (sw ? sw.label : '') }
}

function getStyleLabel(category, styleKey) {
  var list = category === 'top' ? TOP_STYLES : category === 'bottom' ? BOTTOM_STYLES : category === 'accessory' ? ACCESSORY_TYPES : []
  for (var i = 0; i < list.length; i++) {
    if (list[i].key === styleKey) return list[i].label
  }
  return ''
}

function getAccessoryMeta(subType) {
  for (var i = 0; i < ACCESSORY_TYPES.length; i++) {
    if (ACCESSORY_TYPES[i].key === subType) return ACCESSORY_TYPES[i]
  }
  return ACCESSORY_TYPES[ACCESSORY_TYPES.length - 1]
}

/**
 * 真实装备 -> 数字资产映射（绝不把未知型号虚标为 exact，也不伪造品牌 Logo）
 */
function resolveAssetMapping(category, item) {
  var obj = item || {}
  var brand = String(obj.brand || '').trim()
  var model = String(obj.model || '').trim()
  var variant = String(obj.productVariant || '').trim()
  var text = (brand + ' ' + model + ' ' + variant).trim()

  if (category === 'racket') {
    var matched = null
    for (var i = 0; i < RACKET_CATALOG.length; i++) {
      var entry = RACKET_CATALOG[i]
      if (entry.brandPattern.test(brand) && entry.modelPattern.test(model)) {
        matched = entry
        break
      }
    }
    if (matched) {
      var hasCustomColor = !!(obj.colorKey || obj.primaryColor || obj.colorway)
      var colors = hasCustomColor
        ? pickColors(obj, matched.primaryColor, matched.accentColor)
        : { primaryColor: matched.primaryColor, accentColor: matched.accentColor }
      var exactVariant = !matched.variantPattern || !variant || matched.variantPattern.test(text)
      var level = exactVariant ? 'exact' : 'close'
      var meta = MATCH_LEVEL_META[level]
      return {
        assetId: matched.assetId,
        category: 'racket',
        styleKey: matched.styleKey,
        primaryColor: colors.primaryColor,
        accentColor: colors.accentColor,
        trimColor: matched.trimColor,
        gripColor: matched.gripColor,
        displayImage: matched.displayImage,
        seriesLabel: matched.seriesLabel,
        matchLevel: meta.level,
        matchLabel: meta.label,
        shortMatchLabel: meta.shortLabel,
        matchTone: meta.tone
      }
    }
    // 同品牌未命中系列：close 或 generic（未命中具体型号一律降级 generic，避免虚标）
    var rColors = pickColors(obj, '#1E6B4B', '#252B28')
    var gMeta = MATCH_LEVEL_META.generic
    return {
      assetId: 'racket_generic',
      category: 'racket',
      styleKey: 'generic_racket',
      primaryColor: rColors.primaryColor,
      accentColor: rColors.accentColor,
      trimColor: '#B2FF33',
      gripColor: '#F5F7F5',
      displayImage: '/images/identity/gear-racket-blade.jpg',
      seriesLabel: '通用网球拍轮廓',
      matchLevel: gMeta.level,
      matchLabel: gMeta.label,
      shortMatchLabel: gMeta.shortLabel,
      matchTone: gMeta.tone
    }
  }

  if (category === 'shoe' || category === 'shoes') {
    var shoeMatch = null
    for (var j = 0; j < SHOE_CATALOG.length; j++) {
      var se = SHOE_CATALOG[j]
      if (se.brandPattern.test(brand) && se.modelPattern.test(model)) {
        shoeMatch = se
        break
      }
    }
    if (shoeMatch) {
      var sHasCustom = !!(obj.colorKey || obj.primaryColor || obj.colorway)
      var sColors = sHasCustom
        ? pickColors(obj, shoeMatch.primaryColor, shoeMatch.accentColor)
        : { primaryColor: shoeMatch.primaryColor, accentColor: shoeMatch.accentColor }
      var sMeta = MATCH_LEVEL_META.exact
      return {
        assetId: shoeMatch.assetId,
        category: 'shoes',
        styleKey: shoeMatch.styleKey,
        primaryColor: sColors.primaryColor,
        accentColor: sColors.accentColor,
        trimColor: shoeMatch.trimColor,
        displayImage: shoeMatch.displayImage,
        seriesLabel: shoeMatch.seriesLabel,
        matchLevel: sMeta.level,
        matchLabel: sMeta.label,
        shortMatchLabel: sMeta.shortLabel,
        matchTone: sMeta.tone
      }
    }
    var defShoeColors = pickColors(obj, '#F5F7F5', '#1E3A5F')
    var sgMeta = MATCH_LEVEL_META.generic
    return {
      assetId: 'shoe_generic',
      category: 'shoes',
      styleKey: 'generic_court',
      primaryColor: defShoeColors.primaryColor,
      accentColor: defShoeColors.accentColor,
      trimColor: '#38BDF8',
      displayImage: '/images/identity/gear-outfit-shoes.jpg',
      seriesLabel: '通用硬地网球鞋',
      matchLevel: sgMeta.level,
      matchLabel: sgMeta.label,
      shortMatchLabel: sgMeta.shortLabel,
      matchTone: sgMeta.tone
    }
  }

  if (category === 'top') {
    var topStyle = obj.styleKey || 'polo'
    var tColors = pickColors(obj, '#F5F7F5', '#B2FF33')
    var tLevel = brand && model ? 'close' : 'generic'
    var tMeta = MATCH_LEVEL_META[tLevel]
    return {
      assetId: 'top_' + topStyle,
      category: 'top',
      styleKey: topStyle,
      primaryColor: tColors.primaryColor,
      accentColor: tColors.accentColor,
      displayImage: '/images/identity/gear-outfit-shoes.jpg',
      seriesLabel: getStyleLabel('top', topStyle) || '网球上装',
      matchLevel: tMeta.level,
      matchLabel: tMeta.label,
      shortMatchLabel: tMeta.shortLabel,
      matchTone: tMeta.tone
    }
  }

  if (category === 'bottom') {
    var botStyle = obj.styleKey || 'shorts'
    var bColors = pickColors(obj, '#252B28', '#B2FF33')
    var bLevel = brand && model ? 'close' : 'generic'
    var bMeta = MATCH_LEVEL_META[bLevel]
    return {
      assetId: 'bottom_' + botStyle,
      category: 'bottom',
      styleKey: botStyle,
      primaryColor: bColors.primaryColor,
      accentColor: bColors.accentColor,
      displayImage: '/images/identity/gear-outfit-shoes.jpg',
      seriesLabel: getStyleLabel('bottom', botStyle) || '网球下装',
      matchLevel: bMeta.level,
      matchLabel: bMeta.label,
      shortMatchLabel: bMeta.shortLabel,
      matchTone: bMeta.tone
    }
  }

  if (category === 'accessory') {
    var subType = obj.subType || 'cap'
    var accMeta = getAccessoryMeta(subType)
    var aColors = pickColors(obj, '#F5F7F5', '#B2FF33')
    var aLevel = accMeta.visual ? (brand && model ? 'close' : 'generic') : 'pending'
    var aMatch = MATCH_LEVEL_META[aLevel]
    return {
      assetId: accMeta.visual ? ('acc_' + subType) : 'acc_pending',
      category: 'accessory',
      subType: subType,
      slot: accMeta.slot,
      styleKey: subType,
      primaryColor: aColors.primaryColor,
      accentColor: aColors.accentColor,
      displayImage: '/images/identity/gear-outfit-shoes.jpg',
      seriesLabel: accMeta.label,
      matchLevel: aMatch.level,
      matchLabel: aMatch.label,
      shortMatchLabel: aMatch.shortLabel,
      matchTone: aMatch.tone
    }
  }

  var fallback = MATCH_LEVEL_META.pending
  return {
    assetId: 'pending',
    category: category || 'unknown',
    styleKey: 'pending',
    primaryColor: '#525C57',
    accentColor: '#B2FF33',
    matchLevel: fallback.level,
    matchLabel: fallback.label,
    shortMatchLabel: fallback.shortLabel,
    matchTone: fallback.tone
  }
}

module.exports = {
  COLOR_SWATCHES: COLOR_SWATCHES,
  SKIN_TONES: SKIN_TONES,
  HAIR_COLORS: HAIR_COLORS,
  HAIR_STYLES: HAIR_STYLES,
  TOP_STYLES: TOP_STYLES,
  BOTTOM_STYLES: BOTTOM_STYLES,
  ACCESSORY_TYPES: ACCESSORY_TYPES,
  RACKET_CATALOG: RACKET_CATALOG,
  SHOE_CATALOG: SHOE_CATALOG,
  MATCH_LEVEL_META: MATCH_LEVEL_META,
  findColorSwatch: findColorSwatch,
  getStyleLabel: getStyleLabel,
  getAccessoryMeta: getAccessoryMeta,
  resolveAssetMapping: resolveAssetMapping
}
