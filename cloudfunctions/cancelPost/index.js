const cloud = require('wx-server-sdk')
const { id, optional, markDirty } = require('./profile-signals')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID || !event || !event.postId) return { error: '请登录并选择球局' }
  const db = cloud.database()
  const isWeather = event.reason === 'weather'
  try {
    await db.runTransaction(async function(tx) {
      const ref = tx.collection('posts').doc(event.postId)
      const post = await optional(ref)
      if (!post || post._openid !== OPENID) throw new Error('无权取消球局')
      if (post.cancelled) return
      const updatePayload = { cancelled: true }
      if (isWeather) {
        updatePayload.cancelReason = 'weather'
        updatePayload.weatherCancelled = true
      }
      await ref.update({ data: updatePayload })
      const ls = post.liveScore || {}
      for (const match of [ls].concat(ls.matches || [])) {
        const resultRef = tx.collection('match_results').doc(id(event.postId + ':' + (match.no || match.matchNo || 1)))
        const result = await optional(resultRef)
        if (!result) continue
        await resultRef.update({ data: { status: 'void', revision: result.revision + 1 } })
        await markDirty(tx, result.participantIds, 'cancel:' + result.matchId + ':' + result.revision, Date.now())
      }
    })
    return { success: true, weatherCancelled: isWeather }
  } catch (error) { return { error: error.message || '取消失败，请重试' } }
}
