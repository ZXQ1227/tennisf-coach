const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })
const db = cloud.database()
const _ = db.command

exports.main = async (event) => {
  const { token } = event
  if (!token) return { error: 'token required' }

  try {
    // 原子消费：仅当 token 未使用且未过期时 update 才生效，防并发重复使用
    const now = Date.now()
    const consumeRes = await db.collection('ai_tokens').where({
      token: token,
      used: false,
      exp: _.gt(now)
    }).update({ data: { used: true } })

    if (!consumeRes.stats || consumeRes.stats.updated === 0) {
      return { error: 'invalid or expired token' }
    }

    // 消费成功后读取 token 归属
    const res = await db.collection('ai_tokens')
      .where({ token: token })
      .limit(1)
      .get()
    const doc = res.data && res.data[0]
    if (!doc) return { error: 'invalid token' }

    // 只返回前端需要的字段，避免泄漏完整档案（含伤病等敏感信息）
    let player = null
    try {
      const pr = await db.collection('players').doc(doc.openId)
        .field({
          nickname: true, avatarUrl: true, level: true, ntrpLevel: true,
          playStyle: true, strengths: true, weaknesses: true, goals: true,
          rallyCount: true, techScores: true, aiPersonality: true, aiWeaknessSummary: true
        })
        .get()
      player = pr.data
    } catch (e) {}

    return { openId: doc.openId, player }
  } catch (e) {
    return { error: 'server error' }
  }
}
