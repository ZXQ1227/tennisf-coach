const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const { formatPublicEvidence, computeReliability, buildPublicGearProjection } = require('./evidence')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

function profileKey(openid) {
  return crypto.createHash('sha256').update(String(openid)).digest('hex')
}

exports.main = async function(event) {
  const { OPENID: viewerOpenid } = cloud.getWXContext()
  const db = cloud.database()
  const _  = db.command
  const nickname = (event && event.nickname) || ''

  if (!nickname) return { error: 'nickname required', player: null, stats: null, evidence: null, reliability: null }

  try {
    // 1. 查球员档案（players 集合 _id === openid）
    // 字段白名单：公开主页不返回 openid/伤病/联系方式/身体打卡等敏感字段；
    // cancelHistory 仅在服务端用于汇总近 90 天守约率，返回前剔除原始明细。
    const playerRes = await db.collection('players').where({ nickname }).field({
      nickname: true, avatarUrl: true, level: true, ntrpLevel: true,
      playStyle: true, strengths: true, weaknesses: true, goals: true,
      rallyCount: true, techScores: true, bio: true,
      aiPersonality: true, aiWeaknessSummary: true,
      avatarProfile: true, gear: true, playerLoadout: true,
      cancelHistory: true
    }).limit(1).get()
    const rawPlayer = playerRes.data[0] || null
    const playerOpenid = rawPlayer ? rawPlayer._id : null
    const cancelHistory = (rawPlayer && Array.isArray(rawPlayer.cancelHistory)) ? rawPlayer.cancelHistory : []
    const player = rawPlayer ? Object.assign({}, rawPlayer) : null
    if (player) {
      delete player.cancelHistory
      // 仅输出脱敏后的当前穿戴摘要，剔除实物照片、私密备注、穿线健康与运动手表设备
      const pubGear = buildPublicGearProjection(rawPlayer.gear, rawPlayer.playerLoadout)
      delete player.gear
      player.publicGear = pubGear.gear
      player.playerLoadout = pubGear.playerLoadout
    }

    // 2. 并发查：参与的球局 + 发起的球局 + 动态档案投影（player_profiles / player_profile_state）
    const now = Date.now()
    const since = new Date(now - 90 * 24 * 60 * 60 * 1000)
    let joinedPosts = []
    let createdPosts = []
    let dynamicProfile = null
    let dynamicState = null

    if (playerOpenid) {
      const key = profileKey(playerOpenid)
      const [joinedRes, createdRes, profileRes, stateRes] = await Promise.all([
        db.collection('posts')
          .where({ joinerOpenids: _.elemMatch(_.eq(playerOpenid)), createdAt: _.gte(since) })
          .limit(100)
          .get(),
        db.collection('posts')
          .where({ _openid: playerOpenid, createdAt: _.gte(since) })
          .limit(100)
          .get(),
        db.collection('player_profiles').doc(key).get().catch(function() { return { data: null } }),
        db.collection('player_profile_state').doc(key).get().catch(function() { return { data: null } })
      ])
      joinedPosts = joinedRes.data || []
      createdPosts = createdRes.data || []
      dynamicProfile = (profileRes && profileRes.data) || null
      dynamicState = (stateRes && stateRes.data) || null
    }

    // 合并去重（发起的局不会在 joinerOpenids 里，直接 concat 再 Set 去重）
    const joinedIds = new Set(joinedPosts.map(function(p) { return p._id }))
    const allPosts = joinedPosts.concat(createdPosts.filter(function(p) { return !joinedIds.has(p._id) }))
    const posts = allPosts.filter(function(p) { return !p.cancelled })
    const createdCount = createdPosts.filter(function(p) { return !p.cancelled }).length

    // 3. 累计时长（仅统计未取消球局）
    let totalMinutes = 0
    posts.forEach(function(p) {
      var mins = (p.manuallyEnded && p.endedAt && p.gameTimestamp)
        ? Math.max(0, Math.floor((p.endedAt - p.gameTimestamp) / 60000))
        : (p.estimatedDuration || 120)
      totalMinutes += mins
    })
    const totalHours = Math.floor(totalMinutes / 60)

    // 4. 本月场次
    const nowDate = new Date(now)
    const pad = function(n) { return String(n).padStart(2, '0') }
    const monthStr = nowDate.getFullYear() + '-' + pad(nowDate.getMonth() + 1)
    const monthCount = posts.filter(function(p) { return p.date && p.date.startsWith(monthStr) }).length

    // 5. 常驻球场 Top 2
    const courtCounts = {}
    posts.forEach(function(p) {
      if (p.location) courtCounts[p.location] = (courtCounts[p.location] || 0) + 1
    })
    const frequentCourts = Object.keys(courtCounts)
      .sort(function(a, b) { return courtCounts[b] - courtCounts[a] })
      .slice(0, 2)

    // 6. 与浏览者共同球局数（用云端 OPENID，不依赖前端传参）
    let togetherCount = 0
    if (viewerOpenid && viewerOpenid !== playerOpenid) {
      togetherCount = posts.filter(function(p) {
        return (p.joinerOpenids && p.joinerOpenids.indexOf(viewerOpenid) !== -1)
          || p._openid === viewerOpenid
      }).length
    }

    // 7. 独特球友数（成就计算用）—— openid 去重
    const partners = {}
    posts.forEach(function(p) {
      ;(p.joinerOpenids || []).forEach(function(id) { if (id !== playerOpenid) partners[id] = true })
      if (p._openid && p._openid !== playerOpenid) partners[p._openid] = true
    })

    // 8. 证据驱动实绩摘要 & 90 天守约信用
    const evidence = formatPublicEvidence(dynamicProfile, dynamicState, player, now)
    const reliability = computeReliability(allPosts, cancelHistory, now)

    return {
      player: player,
      stats: {
        total: posts.length,
        created: createdCount,
        monthly: monthCount,
        uniquePartners: Object.keys(partners).length,
        totalHours: totalHours,
        monthCount: monthCount,
        frequentCourts: frequentCourts,
        togetherCount: togetherCount
      },
      evidence: evidence,
      reliability: reliability
    }
  } catch(e) {
    return { error: e.message, player: null, stats: null, evidence: null, reliability: null }
  }
}
