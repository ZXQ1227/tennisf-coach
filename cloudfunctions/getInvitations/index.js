const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  const db = cloud.database()

  // 确保集合存在（首次调用时自动创建）
  try {
    await db.createCollection('invitations')
  } catch (e) {
    // 集合已存在时会报错，忽略即可
  }

  const res = await db.collection('invitations')
    .where({ toOpenId: OPENID, status: 'pending' })
    .orderBy('createdAt', 'desc')
    .limit(20)
    .get()

  return { invitations: res.data }
}
