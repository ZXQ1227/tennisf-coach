const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

// 公开字段白名单：查询他人档案时只返回这些，避免泄漏 openid/伤病/联系方式等敏感信息
const PUBLIC_FIELDS = {
  nickname: true, avatarUrl: true, level: true, ntrpLevel: true,
  playStyle: true, strengths: true, weaknesses: true, goals: true,
  rallyCount: true, techScores: true, bio: true,
  aiPersonality: true, aiWeaknessSummary: true,
  avatarProfile: true, playerLoadout: true
}

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  const db = cloud.database()
  try {
    // 公开主页：按昵称查询另一个球员的档案（字段白名单过滤）
    if (event && event.nickname) {
      const res = await db.collection('players')
        .where({ nickname: event.nickname })
        .field(PUBLIC_FIELDS)
        .limit(1)
        .get()
      return { player: res.data[0] || null }
    }
    // 默认：返回当前用户自己的档案（完整）
    const res = await db.collection('players').doc(OPENID).get()
    return { player: res.data }
  } catch(e) {
    return { player: null }
  }
}
