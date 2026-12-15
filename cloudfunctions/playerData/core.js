'use strict'

const DAY_MS = 86400000
const RULE_VERSION = 'evidence-v1'
const RECENT_DAYS = 28
const STALE_DAYS = 14
const TREND_MIN_SESSIONS = 3
const TREND_MIN_ATTEMPTS = 60
const MAX_DRILL_GROUPS = 10
const MAX_SESSION_SECONDS = 12 * 3600
const MAX_SWINGS = 10000
const CAPABILITY_TYPES = ['forehand', 'backhand', 'serve', 'return', 'volley', 'footwork']
const TYPES = ['free', 'forehand', 'backhand', 'serve', 'volley', 'footwork', 'highball', 'return']
const LABELS = { free: '基础训练', forehand: '正手', backhand: '反手', serve: '发球', volley: '截击', footwork: '步伐', highball: '高压球', return: '接发' }
const PROTOCOLS = {
  'serve.in.v1': { type: 'serve', name: '二发入区校准', condition: '同一侧发球区，以二发动作发球；入正确发球区记成功。', attempts: 20 },
  'forehand.target.v1': { type: 'forehand', name: '正手目标区校准', condition: '与球搭子用相同慢速喂球，固定目标为对方单打场后半区；落入目标记成功。', attempts: 20 },
  'backhand.target.v1': { type: 'backhand', name: '反手目标区校准', condition: '与球搭子用相同慢速喂球，固定目标为对方单打场后半区；落入目标记成功。', attempts: 20 },
  'return.in.v1': { type: 'return', name: '接发入区校准', condition: '与球搭子固定慢速发球，将回球稳定送回对方单打场后半区记成功。', attempts: 20 },
  'volley.target.v1': { type: 'volley', name: '网前截击目标', condition: '站于发球线前固定中速喂球，正反手截击落入对方单打深区记成功。', attempts: 20 },
  'footwork.recovery.v1': { type: 'footwork', name: '分腿移位回位校准', condition: '从底线中点分腿垫步启动，向左右单打边线折返触点并稳定回位，流畅不失衡记成功。', attempts: 20 }
}

/** Missing measurements remain null; strings and impossible counts are rejected. */
function integer(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(name + '无效')
  return value
}

function clean(value, max) { return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '' }

/** Validate only observable training facts, never client-supplied ability scores. */
function validateTraining(input, now) {
  if (!input || typeof input !== 'object') throw new Error('缺少训练记录')
  const sessionId = clean(input.sessionId, 80)
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(sessionId)) throw new Error('训练标识无效')
  const trainingType = TYPES.includes(input.trainingType) ? input.trainingType : 'free'
  const durationSec = integer(input.durationSec, 0, MAX_SESSION_SECONDS, '训练时长')
  const swingCount = input.swingCount == null ? null : integer(input.swingCount, 0, MAX_SWINGS, '击球次数')
  if (!durationSec && !swingCount) throw new Error('请先记录时长或击球次数')
  const occurredAt = Number(input.occurredAt)
  if (!Number.isFinite(occurredAt) || occurredAt < Date.UTC(2020, 0, 1) || occurredAt > now + 300000) throw new Error('训练时间无效')
  if (input.drills != null && (!Array.isArray(input.drills) || input.drills.length > MAX_DRILL_GROUPS)) throw new Error('训练组数无效')
  const drills = (input.drills || []).map(function(d) {
    const protocol = d && PROTOCOLS[d.protocolId]
    if (!protocol || protocol.type !== trainingType) throw new Error('训练协议不匹配')
    return {
      protocolId: d.protocolId,
      attempts: integer(d.attempts, 1, protocol.attempts, '尝试次数'),
      successes: integer(d.successes, 0, d.attempts, '成功次数'),
      source: 'manual'
    }
  })
  return { sessionId, trainingType, trainingName: clean(input.trainingName, 60) || LABELS[trainingType], durationSec, swingCount, occurredAt, drills, recommendationId: clean(input.recommendationId, 80), source: 'manual', schemaVersion: 2 }
}

function dayKey(timestamp) { return new Date(timestamp + 8 * 3600000).toISOString().slice(0, 10) }

/** Derive individual serving metrics only from complete per-point identities. */
function matchMetrics(match, playerId) {
  const points = Array.isArray(match.points) ? match.points : []
  const serve = points.filter(p => p.serverOpenid === playerId)
  const annotated = serve.filter(p => !!p.reasonType)
  return {
    scoredPoints: points.length,
    annotatedPoints: points.filter(p => !!p.reasonType).length,
    servePoints: serve.length,
    serveWon: serve.filter(p => p.winnerTeam === p.serverTeam).length,
    doubleFaults: serve.filter(p => p.reasonType === 'doubleFault').length,
    serveReasonsComplete: serve.length > 0 && annotated.length === serve.length,
    complete: match.pointCoverage === 'complete' && points.length > 0 && points.every(p => !!p.serverOpenid)
  }
}

/** Rebuild the bounded projection from current records so corrections and retries cannot add twice. */
function buildProfile(player, sessions, matches, workouts, now) {
  const playerId = player.playerId
  const recent = sessions.filter(s => s.status !== 'void' && s.occurredAt <= now && s.occurredAt >= now - RECENT_DAYS * DAY_MS)
  const recentMatches = matches.filter(m => ['completed', 'interrupted'].includes(m.status) && m.occurredAt <= now && m.occurredAt >= now - RECENT_DAYS * DAY_MS && (m.participantIds || []).includes(playerId))
  const activeMatches = matches.filter(m => m.status === 'completed' && m.occurredAt <= now && m.occurredAt >= now - RECENT_DAYS * DAY_MS && (m.participantIds || []).includes(playerId))
  const capabilities = {}
  CAPABILITY_TYPES.forEach(t => { capabilities[t] = { state: 'unknown', metrics: [] } })
  Object.keys(PROTOCOLS).forEach(function(protocolId) {
    const samples = []
    recent.forEach(s => (s.drills || []).filter(d => d.protocolId === protocolId).forEach(d => samples.push({ s, d })))
    if (!samples.length) return
    const attempts = samples.reduce((n, x) => n + x.d.attempts, 0)
    const successes = samples.reduce((n, x) => n + x.d.successes, 0)
    const evidenceIds = Array.from(new Set(samples.map(x => x.s.sessionId)))
    const latestAt = Math.max(...samples.map(x => x.s.occurredAt))
    const metric = { protocolId, value: successes / attempts, numerator: successes, denominator: attempts, sessions: evidenceIds.length, latestAt, freshness: now - latestAt > STALE_DAYS * DAY_MS ? 'stale' : 'fresh', trendEligible: evidenceIds.length >= TREND_MIN_SESSIONS && attempts >= TREND_MIN_ATTEMPTS, evidenceRefs: evidenceIds }
    capabilities[PROTOCOLS[protocolId].type] = { state: 'observed', metrics: [metric] }
  })
  const served = activeMatches.map(m => matchMetrics(m, playerId)).filter(m => m.complete)
  const servePoints = served.reduce((n, m) => n + m.servePoints, 0)
  const serveWon = served.reduce((n, m) => n + m.serveWon, 0)
  const doubleFaults = served.reduce((n, m) => n + m.doubleFaults, 0)
  const reasonsComplete = servePoints > 0 && served.filter(m => m.servePoints).every(m => m.serveReasonsComplete)
  const dates = Array.from(new Set(recent.map(s => dayKey(s.occurredAt)).concat(recentMatches.map(m => dayKey(m.occurredAt))))).sort()
  const sessionIds = new Set(sessions.filter(s => s.status !== 'void').map(s => s.sessionId))
  const unmatchedWorkouts = workouts.filter(w => w.endedAt >= now - RECENT_DAYS * DAY_MS && w.endedAt <= now && (!w.sessionId || !sessionIds.has(w.sessionId)))
  return {
    schemaVersion: 2, ruleVersion: RULE_VERSION, playerId, computedAt: now, validUntil: (Math.floor((now + 8 * 3600000) / DAY_MS) + 1) * DAY_MS - 8 * 3600000,
    status: 'ready', selfReportedNtrp: player.ntrpLevel || null,
    activity: { trainingSessions28d: recent.length, trainingMinutes28d: Math.round(recent.reduce((n, s) => n + s.durationSec, 0) / 60), swings28d: recent.reduce((n, s) => n + (s.swingCount || 0), 0), interruptedMatches28d: recentMatches.filter(m => m.status === 'interrupted').length, singles28d: activeMatches.filter(m => m.format === 'singles').length, doubles28d: activeMatches.filter(m => m.format === 'doubles').length, activeDays28d: dates.length, unlinkedWorkouts28d: unmatchedWorkouts.length },
    capabilities,
    competition: { servePoints, serveWon, serveWinRate: servePoints ? serveWon / servePoints : null, doubleFaults, doubleFaultRate: reasonsComplete ? doubleFaults / servePoints : null, reasonCoverageComplete: reasonsComplete, matches: activeMatches.length, evidenceRefs: activeMatches.map(m => m.matchId) },
    recentSessions: recent.slice().sort((a, b) => b.occurredAt - a.occurredAt).slice(0, 10).map(s => ({ sessionId: s.sessionId, trainingType: s.trainingType, occurredAt: s.occurredAt, recommendationId: s.recommendationId })),
    evidenceNote: '能力观测仅来自相同协议的尝试与成功记录；训练量不换算为技术等级。'
  }
}

function goalType(player) {
  const words = (player.goals || []).concat(player.weaknesses || []).join(' ')
  if (/发球|二发/.test(words)) return 'serve'
  if (/接发/.test(words)) return 'return'
  if (/反手|单反|双反/.test(words)) return 'backhand'
  if (/正手/.test(words)) return 'forehand'
  if (/步伐|移动/.test(words)) return 'footwork'
  if (/截击|网前/.test(words)) return 'volley'
  return 'forehand'
}

/** Select a deterministic plan from latest constraints and evidence, leaving explanations to the UI. */
function recommend(profile, player, options) {
  options = options || {}
  const blocked = (player.injuries || []).length > 0 || options.discomfort === true
  const minutes = options.availableMinutes == null ? 20 : integer(options.availableMinutes, 5, 90, '可用时间')
  let type = TYPES.includes(options.trainingType) && options.trainingType !== 'free' ? options.trainingType : goalType(player)
  const explicit = TYPES.includes(options.trainingType) && options.trainingType !== 'free'
  if (!explicit && profile.competition.doubleFaultRate != null && profile.competition.doubleFaults > 0) type = 'serve'
  if (blocked) return { status: 'restricted', type: 'free', title: '先确认身体状态', mode: 'check_in', reason: '档案或本次反馈中有不适信息，先确认适合的活动，再开始专项训练。', protocol: null, steps: [], requiredOutcome: '本次不生成专项训练负荷', evidenceRefs: [], durationMin: 0 }
  const protocolId = Object.keys(PROTOCOLS).find(id => PROTOCOLS[id].type === type)
  const protocol = protocolId && options.hasPartner !== false ? Object.assign({ id: protocolId }, PROTOCOLS[protocolId]) : null
  // Serving and footwork drills need a court, but no feeding partner.
  const selected = protocolId && (type === 'serve' || type === 'footwork' || options.hasPartner !== false) && options.hasCourt !== false ? Object.assign({ id: protocolId }, PROTOCOLS[protocolId]) : protocol && options.hasCourt !== false ? protocol : null
  const metric = profile.capabilities[type] && profile.capabilities[type].metrics[0]
  const observed = selected && metric && metric.freshness === 'fresh'
  if (options.hasCourt === false) type = 'free'
  const reason = !selected
    ? '当前条件不支持同协议场上测评，本次只记录实际练习时长与可选击球量。'
    : observed
    ? '最近同协议记录 ' + metric.numerator + '/' + metric.denominator + '（' + metric.sessions + '次），继续同条件记录，便于比较。'
    : '根据你选择的训练方向与自报目标，先建立可比较的记录；目前没有足够的近期同协议质量数据。'
  return { status: 'ready', type, title: selected ? selected.name : LABELS[type] + '基础练习', mode: observed ? 'practice' : 'calibration', reason, protocol: selected, durationMin: minutes, steps: selected ? ['按说明固定场地与目标条件', '每组最多20次，按可用时间完成；疲劳或不适时停止', '每组结束填写实际尝试与成功次数'] : ['按自己的熟悉节奏练习', '记录实际训练时长，可选记录击球量', '没有质量采集时不生成成功率'], requiredOutcome: selected ? '每组实际尝试次数与成功次数' : '实际时长，可选击球次数', evidenceRefs: observed ? metric.evidenceRefs : [], profileVersion: profile.profileVersion, ruleVersion: RULE_VERSION }
}

module.exports = { DAY_MS, RULE_VERSION, TYPES, LABELS, PROTOCOLS, validateTraining, buildProfile, recommend, matchMetrics, dayKey }
