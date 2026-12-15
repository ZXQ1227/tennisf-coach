'use strict'

const DAY_MS = 86400000
const RELIABILITY_WINDOW_DAYS = 90
const RULE_VERSION = 'evidence-v1'

const CAPABILITY_LABELS = {
  forehand: '正手',
  backhand: '反手',
  serve: '发球',
  return: '接发',
  volley: '截击',
  footwork: '步伐'
}

const PROTOCOL_NAMES = {
  'serve.in.v1': '二发入区校准',
  'forehand.target.v1': '正手目标区校准',
  'backhand.target.v1': '反手目标区校准',
  'return.in.v1': '接发入区校准',
  'volley.target.v1': '网前截击目标',
  'footwork.recovery.v1': '分腿移位回位校准'
}

/**
 * Convert an internal player_profiles document into a public-safe, honest evidence summary.
 * Never fabricates scores for unobserved capabilities and keeps self-reported NTRP distinct.
 */
function formatPublicEvidence(profile, state, player, now) {
  const ts = typeof now === 'number' ? now : Date.now()
  const selfReportedNtrp = (profile && profile.selfReportedNtrp) || (player && player.ntrpLevel) || null

  if (!profile || profile.ruleVersion !== RULE_VERSION) {
    return {
      ready: false,
      fresh: false,
      hasEvidence: false,
      selfReportedNtrp,
      activity28d: {
        trainingSessions: 0,
        trainingMinutes: 0,
        singles: 0,
        doubles: 0,
        completedMatches: 0,
        activeDays: 0
      },
      capabilities: [],
      competition: {
        matches: 0,
        servePoints: 0,
        serveWon: 0,
        serveWinRatePct: null,
        doubleFaults: 0,
        doubleFaultRatePct: null,
        reasonCoverageComplete: false
      },
      computedAt: null,
      evidenceNote: '暂未产生近 28 天专项校准或认领完赛记录，仅展示自评参考。'
    }
  }

  const activity = profile.activity || {}
  const singles = Number(activity.singles28d) || 0
  const doubles = Number(activity.doubles28d) || 0
  const completedMatches = singles + doubles
  const trainingSessions = Number(activity.trainingSessions28d) || 0
  const trainingMinutes = Number(activity.trainingMinutes28d) || 0
  const activeDays = Number(activity.activeDays28d) || 0

  const capabilities = []
  const rawCaps = profile.capabilities || {}
  Object.keys(CAPABILITY_LABELS).forEach(function(type) {
    const cap = rawCaps[type]
    if (!cap || cap.state !== 'observed' || !Array.isArray(cap.metrics) || cap.metrics.length === 0) return
    const m = cap.metrics[0]
    if (!m || !Number.isFinite(m.denominator) || m.denominator <= 0) return
    const pct = Math.max(0, Math.min(100, Math.round((Number(m.numerator) || 0) / m.denominator * 100)))
    capabilities.push({
      type: type,
      label: CAPABILITY_LABELS[type],
      protocolId: m.protocolId || '',
      protocolName: PROTOCOL_NAMES[m.protocolId] || (CAPABILITY_LABELS[type] + '专项校准'),
      pct: pct,
      numerator: Number(m.numerator) || 0,
      denominator: Number(m.denominator) || 0,
      sessions: Number(m.sessions) || 1,
      freshness: m.freshness === 'stale' ? 'stale' : 'fresh',
      trendEligible: !!m.trendEligible,
      latestAt: m.latestAt || 0
    })
  })
  capabilities.sort(function(a, b) { return (b.latestAt || 0) - (a.latestAt || 0) })

  const comp = profile.competition || {}
  const servePoints = Number(comp.servePoints) || 0
  const serveWon = Number(comp.serveWon) || 0
  const doubleFaults = Number(comp.doubleFaults) || 0
  const serveWinRatePct = servePoints > 0 && Number.isFinite(comp.serveWinRate)
    ? Math.round(comp.serveWinRate * 100)
    : null
  const doubleFaultRatePct = comp.reasonCoverageComplete && servePoints > 0 && Number.isFinite(comp.doubleFaultRate)
    ? Math.round(comp.doubleFaultRate * 100)
    : null

  const fresh = Boolean(
    profile.validUntil > ts &&
    (!state || profile.appliedChangeSeq === state.changeSeq)
  )
  const hasEvidence = completedMatches > 0 || capabilities.length > 0 || trainingSessions > 0

  return {
    ready: true,
    fresh: fresh,
    hasEvidence: hasEvidence,
    selfReportedNtrp: selfReportedNtrp,
    activity28d: {
      trainingSessions: trainingSessions,
      trainingMinutes: trainingMinutes,
      singles: singles,
      doubles: doubles,
      completedMatches: completedMatches,
      activeDays: activeDays
    },
    capabilities: capabilities,
    competition: {
      matches: Number(comp.matches) || completedMatches,
      servePoints: servePoints,
      serveWon: serveWon,
      serveWinRatePct: serveWinRatePct,
      doubleFaults: doubleFaults,
      doubleFaultRatePct: doubleFaultRatePct,
      reasonCoverageComplete: !!comp.reasonCoverageComplete
    },
    computedAt: profile.computedAt || null,
    evidenceNote: profile.evidenceNote || '能力观测仅来自相同协议的尝试与成功记录；训练量不换算为技术等级。'
  }
}

/**
 * Compute 90-day sliding attendance reliability without payment deposits.
 * Weather-cancelled posts are always exempt.
 */
function computeReliability(posts, cancelHistory, now) {
  const ts = typeof now === 'number' ? now : Date.now()
  const cutoff = ts - RELIABILITY_WINDOW_DAYS * DAY_MS

  const attended = (Array.isArray(posts) ? posts : []).filter(function(p) {
    if (!p || p.cancelled) return false
    const gameTs = Number(p.gameTimestamp)
    if (p.manuallyEnded) {
      const endTs = Number(p.endedAt) || gameTs || ts
      return endTs >= cutoff
    }
    return Number.isFinite(gameTs) && gameTs >= cutoff && gameTs <= ts
  })
  const attendedCount = attended.length

  const seenLatePosts = new Set()
  let lateCancelCount = 0
  ;(Array.isArray(cancelHistory) ? cancelHistory : []).forEach(function(item) {
    if (!item || !item.isLate || item.weatherExempt) return
    const cancelledAt = Number(item.cancelledAt)
    if (!Number.isFinite(cancelledAt) || cancelledAt < cutoff || cancelledAt > ts + 300000) return
    const key = item.postId || String(cancelledAt)
    if (seenLatePosts.has(key)) return
    seenLatePosts.add(key)
    lateCancelCount++
  })

  const totalCommitted = attendedCount + lateCancelCount
  const ratePct = totalCommitted > 0 ? Math.round((attendedCount / totalCommitted) * 100) : null

  let level = 'high'
  let badgeText = '新球友 · 暂无临阵退坑记录'
  let shortBadge = ''

  if (totalCommitted > 0) {
    shortBadge = '守约 ' + ratePct + '%'
    if (lateCancelCount === 0) {
      level = 'high'
      badgeText = '近90天守约 100%（0 临阵退坑）'
    } else if (ratePct >= 85) {
      level = 'mid'
      badgeText = '近90天守约 ' + ratePct + '%（临阵退坑 ' + lateCancelCount + ' 次）'
    } else {
      level = 'low'
      badgeText = '近90天守约 ' + ratePct + '%（临阵退坑 ' + lateCancelCount + ' 次）'
    }
  }

  return {
    windowDays: RELIABILITY_WINDOW_DAYS,
    attendedCount: attendedCount,
    lateCancelCount: lateCancelCount,
    totalCommitted: totalCommitted,
    ratePct: ratePct,
    level: level,
    badgeText: badgeText,
    shortBadge: shortBadge
  }
}

function pickPublicGearItem(item) {
  if (!item || typeof item !== 'object' || item.status === 'archived') return null
  return {
    id: item.id || '',
    brand: item.brand || '',
    model: item.model || '',
    productVariant: item.productVariant || '',
    colorKey: item.colorKey || '',
    colorway: item.colorway || '',
    primaryColor: item.primaryColor || '',
    accentColor: item.accentColor || '',
    styleKey: item.styleKey || '',
    subType: item.subType || '',
    slot: item.slot || ''
  }
}

/**
 * Extract only currently equipped gear metadata for public display.
 * Strips private photoFileIds, notes, string health, devices, and unequipped inventory.
 */
function buildPublicGearProjection(rawGear, rawLoadout) {
  const g = (rawGear && typeof rawGear === 'object') ? rawGear : {}
  const ap = (g.apparel && typeof g.apparel === 'object') ? g.apparel : {}
  const rackets = Array.isArray(g.rackets) ? g.rackets.filter(x => x && x.status !== 'archived') : []
  const shoes = Array.isArray(g.shoes) ? g.shoes.filter(x => x && x.status !== 'archived') : []
  const tops = Array.isArray(ap.tops) ? ap.tops.filter(x => x && x.status !== 'archived') : []
  const bottoms = Array.isArray(ap.bottoms) ? ap.bottoms.filter(x => x && x.status !== 'archived') : []
  const accessories = Array.isArray(g.accessories) ? g.accessories.filter(x => x && x.status !== 'archived') : []
  const l = (rawLoadout && typeof rawLoadout === 'object') ? rawLoadout : null

  const findById = (list, id) => id ? (list.find(x => x.id === id) || null) : null
  const racket = l && l.racketId !== undefined
    ? findById(rackets, l.racketId)
    : (rackets.find(x => x.isPrimary) || rackets[0] || null)
  const shoe = l && l.shoesId !== undefined
    ? findById(shoes, l.shoesId)
    : (shoes.find(x => x.isPrimary) || shoes[0] || null)
  const top = l && l.topId !== undefined ? findById(tops, l.topId) : (tops[0] || null)
  const bottom = l && l.bottomId !== undefined ? findById(bottoms, l.bottomId) : (bottoms[0] || null)
  const accIds = l && Array.isArray(l.accessoryIds) ? l.accessoryIds : []
  const equippedAcc = accIds.map(id => findById(accessories, id)).filter(Boolean)

  return {
    gear: {
      schemaVersion: 2,
      rackets: racket ? [Object.assign(pickPublicGearItem(racket), { isPrimary: true })] : [],
      shoes: shoe ? [Object.assign(pickPublicGearItem(shoe), { isPrimary: true })] : [],
      apparel: {
        tops: top ? [pickPublicGearItem(top)] : [],
        bottoms: bottom ? [pickPublicGearItem(bottom)] : []
      },
      accessories: equippedAcc.map(pickPublicGearItem).filter(Boolean),
      devices: []
    },
    playerLoadout: {
      racketId: racket ? racket.id : null,
      shoesId: shoe ? shoe.id : null,
      topId: top ? top.id : null,
      bottomId: bottom ? bottom.id : null,
      accessoryIds: equippedAcc.map(a => a.id)
    }
  }
}

module.exports = {
  CAPABILITY_LABELS,
  PROTOCOL_NAMES,
  formatPublicEvidence,
  computeReliability,
  buildPublicGearProjection
}
