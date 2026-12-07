const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

// ── NTRP 基础分数映射 ──
const NTRP_BASE = {
  '1.5': 20, '2.0': 30, '2.5': 38,
  '3.0': 52, '3.5': 63, '4.0': 75, '4.5': 85, '5.0': 92
}

// ── NTRP 等级顺序 ──
const NTRP_ORDER = ['1.5', '2.0', '2.5', '3.0', '3.5', '4.0', '4.5', '5.0']

// ── NTRP 评分区间 ──
const NTRP_SCORE_RANGE = {
  '1.5': { min: 10, max: 20 },
  '2.0': { min: 20, max: 32 },
  '2.5': { min: 32, max: 45 },
  '3.0': { min: 45, max: 58 },
  '3.5': { min: 58, max: 72 },
  '4.0': { min: 72, max: 85 },
  '4.5': { min: 85, max: 92 },
  '5.0': { min: 92, max: 99 },
}

// ── 技能里程碑文案 ──
const SKILL_MILESTONE = {
  'forehand': { label: '正手稳定性突破', detail: '连续完成正手专项训练，底线击球一致性显著提升' },
  'backhand': { label: '反手击球突破',   detail: '坚持反手多球训练，双反稳定性明显改善' },
  'serve':    { label: '发球速度突破',   detail: '一发速度与落点控制持续优化，发球威胁大幅提升' },
  'volley':   { label: '网前截击突破',   detail: '上网截击练习积累，网前成功率达到新高点' },
  'footwork': { label: '步伐灵活性突破', detail: '横移与定位训练强化，场地覆盖能力明显提升' },
}

/**
 * 计算技术评分（与 profile.js _computeTechScores 逻辑一致）
 */
function computeTechScores(player) {
  if (player.techScores && player.techScores.forehand) {
    return player.techScores
  }

  const base = NTRP_BASE[player.ntrpLevel] || 40
  const s = {
    forehand: base,
    backhand: base,
    serve: base,
    footwork: base,
    volley: base
  }

  const strengthMap = {
    '正手': 'forehand', '反手': 'backhand',
    '发球': 'serve', '截击': 'volley', '步伐': 'footwork'
  }
  ;(player.strengths || []).forEach(function(k) {
    if (strengthMap[k]) s[strengthMap[k]] = Math.min(95, s[strengthMap[k]] + 20)
  })

  const weakMap = {
    '步伐慢': { footwork: -20 }, '发球无力': { serve: -20 },
    '下网': { forehand: -10, backhand: -10 },
    '出界': { forehand: -10, backhand: -10 },
    '不会上旋': { forehand: -15, backhand: -10 },
    '心理紧张': { forehand: -5, backhand: -5, serve: -10 },
    '正手不稳': { forehand: -20 }, '反手偏弱': { backhand: -20 },
    '发球不稳': { serve: -20 }, '二发太短': { serve: -15 },
    '网前不自信': { volley: -25 }, '步伐跟不上': { footwork: -20 },
    '方向控制差': { forehand: -10, backhand: -10 }
  }
  ;(player.weaknesses || []).forEach(function(k) {
    const p = weakMap[k] || {}
    Object.keys(p).forEach(function(ax) { s[ax] = Math.max(10, s[ax] + p[ax]) })
  })

  const serveAdjMap = {
    '还在练习稳定发入': -20, '能稳定发入，缺乏威胁': -5,
    '一发有力量，二发较可靠': 10, '发球是主要得分手段': 25
  }
  const serveAdj = serveAdjMap[player.serveAbility] || 0
  if (serveAdj !== 0) s.serve = Math.max(10, Math.min(95, s.serve + serveAdj))

  return s
}

/**
 * 计算连续训练天数
 */
function computeStreak(allDates, now) {
  if (!allDates || !allDates.length) return 0
  const ONE_DAY = 86400000
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const days = {}
  allDates.forEach(function(d) {
    const dd = new Date(d)
    dd.setHours(0, 0, 0, 0)
    days[dd.getTime()] = true
  })
  const cur = today.getTime()
  if (!days[cur] && !days[cur - ONE_DAY]) return 0
  let streak = 0
  let check = cur
  while (days[check]) { streak++; check -= ONE_DAY }
  return streak
}

/**
 * 计算综合评分（与 profile.js _computeWeightedScore 逻辑一致）
 */
function computeOverallScore(techScores, allDates, swingStats, now) {
  // 技术能力 50%
  const techAvg = (techScores.forehand + techScores.backhand + techScores.serve +
                   techScores.footwork + techScores.volley) / 5

  // 训练活跃度 25%：近 30 天训练次数
  const thirtyAgo = now - 30 * 86400000
  const recent = allDates.filter(function(d) {
    return new Date(d).getTime() > thirtyAgo
  }).length
  const trainingScore = Math.min(100, recent * 5)

  // 挥拍活跃度 15%：累计挥拍
  const swings = swingStats
    ? ((swingStats.fhTotal || 0) + (swingStats.bhTotal || 0) +
       (swingStats.svTotal || 0) + (swingStats.vlTotal || 0))
    : 0
  const swingScore = Math.min(100, swings / 50)

  // 连续训练 10%
  const streak = computeStreak(allDates, now)
  const streakScore = Math.min(100, streak * 10)

  const score = Math.round(techAvg * 0.50 + trainingScore * 0.25 + swingScore * 0.15 + streakScore * 0.10)
  return Math.max(10, Math.min(99, score))
}

/**
 * 检测 NTRP 等级跨越里程碑
 */
function checkNTRPMilestone(prevOverallScore, newOverallScore, ntrpLevel, now) {
  const idx = NTRP_ORDER.indexOf(ntrpLevel)
  if (idx < 0 || idx >= NTRP_ORDER.length - 1) return null

  const nextLevel = NTRP_ORDER[idx + 1]
  const nextRange = NTRP_SCORE_RANGE[nextLevel]
  if (!nextRange) return null

  // 新分数首次进入下一级区间
  if (prevOverallScore < nextRange.min && newOverallScore >= nextRange.min) {
    return {
      date: new Date(now).toISOString().slice(0, 10),
      timestamp: now,
      type: 'ntrp_upgrade',
      label: '达到 NTRP ' + nextLevel + ' 水平',
      detail: '综合评分突破 ' + nextRange.min + ' 分，已具备 ' + nextLevel + ' 等级能力',
      overallScore: newOverallScore,
    }
  }
  return null
}

/**
 * 检测技术突破里程碑（某项技术连续3次快照提升）
 */
function checkTechBreakthrough(newSnapshots, now) {
  if (newSnapshots.length < 4) return null

  const skills = ['forehand', 'backhand', 'serve', 'footwork', 'volley']
  const last4 = newSnapshots.slice(-4)

  for (let si = 0; si < skills.length; si++) {
    const key = skills[si]
    const s0 = last4[0].techScores && last4[0].techScores[key]
    const s1 = last4[1].techScores && last4[1].techScores[key]
    const s2 = last4[2].techScores && last4[2].techScores[key]
    const s3 = last4[3].techScores && last4[3].techScores[key]

    if (s0 !== undefined && s1 !== undefined && s2 !== undefined && s3 !== undefined &&
        s3 > s2 && s2 > s1 && s1 > s0) {
      const info = SKILL_MILESTONE[key]
      return {
        date: new Date(now).toISOString().slice(0, 10),
        timestamp: now,
        type: 'tech_breakthrough',
        label: info.label,
        detail: info.detail,
        skillKey: key,
        overallScore: last4[3].overallScore,
        snapshotIndex: newSnapshots.length - 1,
      }
    }
  }
  return null
}

function sanitizeSessionData(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const result = {}
  const stringFields = ['trainingName', 'trainingType', 'elapsedText']
  stringFields.forEach(function(key) {
    if (typeof value[key] === 'string') result[key] = value[key].replace(/[\u0000-\u001f]/g, '').slice(0, 80)
  })
  const numberFields = ['elapsed', 'swingCount', 'hitRate', 'calories', 'avgHeartRate', 'maxHeartRate']
  numberFields.forEach(function(key) {
    if (value[key] === null) { result[key] = null; return }
    if (Number.isFinite(value[key])) result[key] = Math.max(0, Math.min(100000, value[key]))
  })
  if (value.dataSource && typeof value.dataSource === 'object' && !Array.isArray(value.dataSource)) {
    result.dataSource = {}
    Object.keys(value.dataSource).slice(0, 8).forEach(function(key) {
      if (typeof value.dataSource[key] === 'string') result.dataSource[key.slice(0, 30)] = value.dataSource[key].slice(0, 30)
    })
  }
  return result
}

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '未登录' }

  const sessionScore = Number.isFinite(event.sessionScore)
    ? Math.max(0, Math.min(100, event.sessionScore))
    : 0
  const sessionData = sanitizeSessionData(event.sessionData)
  const sessionId = String((event.sessionId || sessionData.sessionId || '')).trim().slice(0, 80)
  if (!sessionId) return { error: '缺少训练 sessionId' }

  try {
    // 1. 读取当前 player 文档
    let player = {}
    try {
      const res = await db.collection('players').doc(OPENID).get()
      player = res.data || {}
    } catch (e) {
      // 玩家档案不存在，不保存快照
      return { error: 'player not found' }
    }

    const now = Date.now()
    const todayStr = new Date(now).toISOString().slice(0, 10)

    // 2. 查询用户的所有球局日期（用于计算训练活跃度和连续天数）
    let allDates = []
    try {
      const createdRes = await db.collection('posts')
        .where({ _openid: OPENID })
        .field({ date: true })
        .limit(200)
        .get()
      const createdDates = (createdRes.data || []).map(function(p) { return p.date }).filter(Boolean)

      const joinedRes = await db.collection('posts')
        .where({ joinerOpenids: OPENID })
        .field({ date: true })
        .limit(200)
        .get()
      const joinedDates = (joinedRes.data || []).map(function(p) { return p.date }).filter(Boolean)

      // 合并去重
      const dateSet = {}
      createdDates.forEach(function(d) { dateSet[d] = true })
      joinedDates.forEach(function(d) { dateSet[d] = true })
      // 本次训练已经完成，计入当天活跃度和连续训练天数。
      dateSet[todayStr] = true
      allDates = Object.keys(dateSet)
    } catch (e) {
      console.error('[saveScoreSnapshot] query posts failed:', e)
      // 降级：查询失败时使用空数组
      allDates = [todayStr]
    }

    // 若手表数据先于训练总结到达，按 sessionId 关联到本次快照。
    try {
      const workoutRes = await db.collection('workouts').where({ _openid: OPENID, sessionId }).limit(1).get()
      const workout = workoutRes.data && workoutRes.data[0]
      if (workout) {
        const metrics = workout.metrics || {}
        const heartRate = metrics.heartRate || {}
        sessionData.elapsed = workout.durationSec
        sessionData.calories = metrics.caloriesKcal
        sessionData.distanceMeters = metrics.distanceMeters
        sessionData.avgHeartRate = heartRate.avg
        sessionData.maxHeartRate = heartRate.max
        sessionData.dataSource = Object.assign({}, sessionData.dataSource || {}, {
          heartRate: heartRate.avg !== null && heartRate.avg !== undefined ? workout.source : 'missing',
          calories: metrics.caloriesKcal !== null && metrics.caloriesKcal !== undefined ? workout.source : 'missing',
          distance: metrics.distanceMeters !== null && metrics.distanceMeters !== undefined ? workout.source : 'missing',
        })
      }
    } catch (e) {
      console.error('[saveScoreSnapshot] query workout failed:', e.message)
    }

    // 3. 在事务中检查并追加，确保同一训练 session 只记一次；评分基于事务内最新挥拍统计。
    let transactionResult = null
    await db.runTransaction(async function(transaction) {
      const playerRef = transaction.collection('players').doc(OPENID)
      const latestRes = await playerRef.get()
      const latestPlayer = latestRes.data || {}
      const processedIds = Array.isArray(latestPlayer.scoreSnapshotSessionIds)
        ? latestPlayer.scoreSnapshotSessionIds
        : []
      if (processedIds.indexOf(sessionId) !== -1) {
        transactionResult = { duplicate: true, snapshotsCount: (latestPlayer.scoreSnapshots || []).length }
        return
      }

      const prevSnapshots = latestPlayer.scoreSnapshots || []
      const prevMilestones = latestPlayer.scoreMilestones || []
      const techScores = computeTechScores(latestPlayer)
      const overallScore = computeOverallScore(techScores, allDates, latestPlayer.swingStats || {}, now)
      const snapshot = {
        sessionId: sessionId,
        date: todayStr,
        timestamp: now,
        overallScore: overallScore,
        techScores: techScores,
        ntrpLevel: latestPlayer.ntrpLevel || '2.5',
        sessionScore: sessionScore,
        sessionData: sessionData,
      }

      let newSnapshots = prevSnapshots.concat([snapshot])

      if (newSnapshots.length > 52) newSnapshots = newSnapshots.slice(-52)

      const newMilestones = prevMilestones.slice()

    // NTRP 等级跨越
      const prevOverallScore = prevSnapshots.length > 0 ? prevSnapshots[prevSnapshots.length - 1].overallScore : 0
      const ntrpMilestone = checkNTRPMilestone(prevOverallScore, overallScore, latestPlayer.ntrpLevel, now)
      if (ntrpMilestone && !newMilestones.some(function(m) {
        return m.type === 'ntrp_upgrade' && m.label === ntrpMilestone.label
      })) newMilestones.push(ntrpMilestone)

    // 技术突破
      const techMilestone = checkTechBreakthrough(newSnapshots, now)
      if (techMilestone && !newMilestones.some(function(m) {
        return m.type === 'tech_breakthrough' && m.skillKey === techMilestone.skillKey
      })) newMilestones.push(techMilestone)

    // 保留最近 20 条里程碑
      const trimmedMilestones = newMilestones.slice(-20)
      const nextIds = processedIds.concat([sessionId]).slice(-100)

      await playerRef.update({ data: {
        scoreSnapshots: newSnapshots,
        scoreMilestones: trimmedMilestones,
        scoreSnapshotSessionIds: nextIds,
        updatedAt: db.serverDate()
      } })
      transactionResult = {
        duplicate: false,
        snapshot,
        snapshotsCount: newSnapshots.length,
        newMilestones: newMilestones.length > prevMilestones.length
          ? newMilestones.slice(prevMilestones.length)
          : []
      }
    })

    return Object.assign({ success: true }, transactionResult || { duplicate: false })
  } catch (e) {
    console.error('[saveScoreSnapshot] error:', e)
    return { error: e.message }
  }
}
