const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { workouts: [], error: '未登录' }
  const limit = Math.max(1, Math.min(100, Number(event && event.limit) || 50))
  try {
    const res = await cloud.database().collection('workouts')
      .where({ _openid: OPENID })
      .orderBy('startedAt', 'desc')
      .limit(limit)
      .field({
        _id: true, source: true, externalId: true, startedAt: true, endedAt: true,
        durationSec: true, sessionId: true, metrics: true, device: true, dataQuality: true, createdAt: true
      })
      .get()
    return { workouts: res.data || [] }
  } catch (error) {
    console.error('[getWorkoutHistory] failed:', error.message)
    return { workouts: [], error: '训练记录读取失败' }
  }
}
