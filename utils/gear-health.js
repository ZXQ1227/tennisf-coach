'use strict'

var DAY_MS = 86400000

var STRING_TYPES = [
  { value: 'poly',   label: '聚酯硬线',   warnHours: 12, maxHours: 15, maxDays: 60,  highRisk: true,  note: '聚酯线失弹后击球震动明显上升，易诱发网球肘' },
  { value: 'hybrid', label: '子母线',     warnHours: 16, maxHours: 20, maxDays: 75,  highRisk: true,  note: '聚酯部分掉磅后手感变硬，建议及时剪线重穿' },
  { value: 'multi',  label: '仿肠多股线', warnHours: 20, maxHours: 25, maxDays: 90,  highRisk: false, note: '线皮明显起毛或击球发木时建议更换' },
  { value: 'nylon',  label: '尼龙/合成线', warnHours: 20, maxHours: 25, maxDays: 90,  highRisk: false, note: '弹性下降或跑线严重时建议重穿' },
  { value: 'gut',    label: '天然肠线',   warnHours: 24, maxHours: 30, maxDays: 120, highRisk: false, note: '注意防潮保存，起毛严重时更换' }
]

var SHOE_LIMITS = { warnHours: 50, maxHours: 70 }

var BODY_CHECKIN_TAGS = [
  { value: 'good',     label: '状态良好',     icon: '✅', risk: false, armRisk: false },
  { value: 'elbow',    label: '手肘微酸',     icon: '⚡', risk: true,  armRisk: true  },
  { value: 'wrist',    label: '手腕发紧',     icon: '⚡', risk: true,  armRisk: true  },
  { value: 'shoulder', label: '肩部疲劳',     icon: '🟠', risk: true,  armRisk: false },
  { value: 'knee',     label: '膝盖/脚踝酸',  icon: '🟠', risk: true,  armRisk: false }
]

function getStringSpec(type) {
  for (var i = 0; i < STRING_TYPES.length; i++) {
    if (STRING_TYPES[i].value === type) return STRING_TYPES[i]
  }
  return STRING_TYPES[0]
}

function getBodyTagSpec(val) {
  for (var i = 0; i < BODY_CHECKIN_TAGS.length; i++) {
    if (BODY_CHECKIN_TAGS[i].value === val) return BODY_CHECKIN_TAGS[i]
  }
  return null
}

function parseTensionLbs(tensionStr) {
  if (tensionStr == null) return null
  var m = String(tensionStr).match(/(\d+(?:\.\d+)?)/)
  if (!m) return null
  var val = parseFloat(m[1])
  return Number.isFinite(val) && val >= 20 && val <= 80 ? val : null
}

function dateToMs(input) {
  if (typeof input === 'number' && Number.isFinite(input) && input > 0) return input
  if (!input || typeof input !== 'string') return null
  var m = input.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (!m) return null
  var y = parseInt(m[1], 10), mo = parseInt(m[2], 10) - 1, d = parseInt(m[3], 10)
  // Asia/Shanghai start-of-day in UTC ms
  return Date.UTC(y, mo, d, 0, 0, 0) - 8 * 3600000
}

function formatDateYmd(ts) {
  var n = typeof ts === 'number' && Number.isFinite(ts) ? ts : Date.now()
  return new Date(n + 8 * 3600000).toISOString().slice(0, 10)
}

function sumPlayHoursSince(playLogs, sinceMs, now) {
  if (!Number.isFinite(sinceMs)) return 0
  var totalSec = 0
  ;(Array.isArray(playLogs) ? playLogs : []).forEach(function(log) {
    if (!log) return
    var t = Number(log.occurredAt)
    var sec = Number(log.durationSec)
    if (!Number.isFinite(t) || !Number.isFinite(sec) || sec <= 0) return
    if (t >= sinceMs && t <= now + 300000) totalSec += sec
  })
  return Math.round((totalSec / 3600) * 10) / 10
}

function computeRacketHealth(racket, playLogs, now) {
  var ts = typeof now === 'number' ? now : Date.now()
  var spec = getStringSpec(racket && racket.stringType ? racket.stringType : 'poly')
  var strungMs = dateToMs(racket && racket.strungAt)
  var tensionLbs = parseTensionLbs(racket && racket.tension)

  if (!strungMs) {
    return {
      stringType: racket && racket.stringType ? spec.value : '',
      stringLabel: racket && racket.stringType ? spec.label : '未设线材',
      strungDate: '',
      usedHours: 0,
      daysSinceStrung: 0,
      maxHours: spec.maxHours,
      maxDays: spec.maxDays,
      wearPct: 0,
      status: 'unset',
      tensionLbs: tensionLbs,
      highTension: tensionLbs !== null && tensionLbs >= 55,
      hint: '设置穿线日期与线材后，自动追踪掉磅与网球肘风险'
    }
  }

  var daysSinceStrung = Math.max(0, Math.floor((ts - strungMs) / DAY_MS))
  // 仅主力拍自动累加历史打球时长，避免多拍重复计次
  var usedHours = racket.isPrimary ? sumPlayHoursSince(playLogs, strungMs, ts) : 0
  var hourRatio = usedHours / spec.maxHours
  var dayRatio = daysSinceStrung / spec.maxDays
  var ratio = Math.max(hourRatio, dayRatio)
  var wearPct = Math.max(0, Math.min(100, Math.round(ratio * 100)))

  var status = 'ok'
  if (usedHours >= spec.maxHours || daysSinceStrung >= spec.maxDays) status = 'overdue'
  else if (usedHours >= spec.warnHours || daysSinceStrung >= Math.round(spec.maxDays * 0.75)) status = 'warn'

  var hint = ''
  if (status === 'overdue') {
    hint = '建议剪线重穿：' + spec.note
  } else if (status === 'warn') {
    hint = '接近更换窗口，留意球线弹性与震手感'
  } else if (racket.isPrimary) {
    hint = '状态良好 · 距建议换线约余 ' + Math.max(0, Math.round((spec.maxHours - usedHours) * 10) / 10) + ' 小时'
  } else {
    hint = '已穿 ' + daysSinceStrung + ' 天（设为「主力」可自动计入打球时长）'
  }

  return {
    stringType: spec.value,
    stringLabel: spec.label,
    strungDate: formatDateYmd(strungMs),
    usedHours: usedHours,
    daysSinceStrung: daysSinceStrung,
    maxHours: spec.maxHours,
    maxDays: spec.maxDays,
    wearPct: wearPct,
    status: status,
    tensionLbs: tensionLbs,
    highTension: tensionLbs !== null && tensionLbs >= 55,
    hint: hint
  }
}

function computeShoeHealth(shoe, playLogs, now) {
  var ts = typeof now === 'number' ? now : Date.now()
  var startedMs = dateToMs(shoe && shoe.startedAt)
  if (!startedMs) {
    return {
      startedDate: '',
      usedHours: 0,
      maxHours: SHOE_LIMITS.maxHours,
      wearPct: 0,
      status: 'unset',
      hint: '设置启用日期后，自动追踪鞋底耐磨与缓震衰减'
    }
  }
  var usedHours = shoe.isPrimary ? sumPlayHoursSince(playLogs, startedMs, ts) : 0
  var wearPct = Math.max(0, Math.min(100, Math.round((usedHours / SHOE_LIMITS.maxHours) * 100)))
  var status = 'ok'
  if (usedHours >= SHOE_LIMITS.maxHours) status = 'overdue'
  else if (usedHours >= SHOE_LIMITS.warnHours) status = 'warn'

  var hint = ''
  if (status === 'overdue') hint = '累计已超 ' + SHOE_LIMITS.maxHours + ' 小时，建议检查前掌纹路与侧向防崴脚支撑'
  else if (status === 'warn') hint = '接近鞋底缓震衰减期，留意鞋外侧防侧翻磨损'
  else if (shoe.isPrimary) hint = '状态良好 · 累计已打 ' + usedHours + ' / ' + SHOE_LIMITS.maxHours + ' 小时'
  else hint = '启用自 ' + formatDateYmd(startedMs) + '（设为主力后自动累加时长）'

  return {
    startedDate: formatDateYmd(startedMs),
    usedHours: usedHours,
    maxHours: SHOE_LIMITS.maxHours,
    wearPct: wearPct,
    status: status,
    hint: hint
  }
}

function computeGearHealthReport(gear, playLogs, bodyCheckins, now, playerLoadout) {
  var ts = typeof now === 'number' ? now : Date.now()
  var g = gear || {}
  var loadout = (playerLoadout && typeof playerLoadout === 'object') ? playerLoadout : null
  var rackets = (Array.isArray(g.rackets) ? g.rackets : [])
    .filter(function(r) { return r && r.status !== 'archived' })
    .map(function(r) {
      var effective = loadout && loadout.racketId !== undefined
        ? Object.assign({}, r, { isPrimary: r.id === loadout.racketId })
        : r
      return Object.assign({}, effective, { health: computeRacketHealth(effective, playLogs, ts) })
    })
  var shoes = (Array.isArray(g.shoes) ? g.shoes : [])
    .filter(function(s) { return s && s.status !== 'archived' })
    .map(function(s) {
      var effective = loadout && loadout.shoesId !== undefined
        ? Object.assign({}, s, { isPrimary: s.id === loadout.shoesId })
        : s
      return Object.assign({}, effective, { health: computeShoeHealth(effective, playLogs, ts) })
    })

  var recentCutoff = ts - 14 * DAY_MS
  var recentDiscomforts = (Array.isArray(bodyCheckins) ? bodyCheckins : []).filter(function(c) {
    if (!c || !c.tag || c.tag === 'good') return false
    var t = Number(c.recordedAt)
    return Number.isFinite(t) && t >= recentCutoff && t <= ts + 300000
  })
  var hasArmDiscomfort = recentDiscomforts.some(function(c) {
    return c.tag === 'elbow' || c.tag === 'wrist'
  })

  var primaryRacket = rackets.find(function(r) { return r.isPrimary }) || rackets[0] || null
  var alerts = []

  rackets.forEach(function(r) {
    if (r.health.status === 'overdue') {
      alerts.push({
        level: 'overdue',
        title: (r.brand || '') + ' ' + (r.model || '') + ' 球线已达更换周期',
        detail: r.health.hint
      })
    } else if (r.health.status === 'warn') {
      alerts.push({
        level: 'warn',
        title: (r.brand || '') + ' ' + (r.model || '') + ' 球线接近掉磅窗口',
        detail: r.health.hint
      })
    }
  })

  shoes.forEach(function(s) {
    if (s.health.status === 'overdue') {
      alerts.push({
        level: 'overdue',
        title: (s.brand || '') + ' ' + (s.model || '') + ' 鞋底缓震接近上限',
        detail: s.health.hint
      })
    }
  })

  var injuryAlert = null
  if (hasArmDiscomfort) {
    var spec = primaryRacket && primaryRacket.health && primaryRacket.health.stringType
      ? getStringSpec(primaryRacket.health.stringType)
      : null
    var riskyString = Boolean(
      primaryRacket &&
      spec && spec.highRisk &&
      (primaryRacket.health.status === 'overdue' || primaryRacket.health.status === 'warn' || primaryRacket.health.highTension)
    )
    if (riskyString) {
      injuryAlert = {
        level: 'high',
        title: '网球肘 / 手腕高风险预警',
        detail: '近 14 天你记录了手肘或手腕不适，且主力拍使用' + spec.label +
          (primaryRacket.health.highTension ? '（≥55磅高磅）' : '且球线临近或超出换线周期') +
          '。建议暂停强发力挥拍，优先降磅 2–4 磅或改用仿肠多股软线，不适持续请咨询康复科医生。'
      }
    } else {
      injuryAlert = {
        level: 'warn',
        title: '近期手臂不适提醒',
        detail: '近 14 天你记录了手肘或手腕酸紧。建议减少单次高强度挥拍量，留意球线弹性并充分热身拉伸；若疼痛持续请停止发力并咨询专业人士。'
      }
    }
  }

  return {
    rackets: rackets,
    shoes: shoes,
    alerts: alerts,
    injuryAlert: injuryAlert,
    primaryRacket: primaryRacket,
    recentDiscomforts: recentDiscomforts
  }
}

module.exports = {
  STRING_TYPES: STRING_TYPES,
  SHOE_LIMITS: SHOE_LIMITS,
  BODY_CHECKIN_TAGS: BODY_CHECKIN_TAGS,
  getStringSpec: getStringSpec,
  getBodyTagSpec: getBodyTagSpec,
  parseTensionLbs: parseTensionLbs,
  dateToMs: dateToMs,
  formatDateYmd: formatDateYmd,
  computeRacketHealth: computeRacketHealth,
  computeShoeHealth: computeShoeHealth,
  computeGearHealthReport: computeGearHealthReport
}
