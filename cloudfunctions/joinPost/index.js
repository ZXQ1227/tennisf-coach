const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

const COLORS = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B']

function avatarColor(name) {
  return COLORS[name.charCodeAt(name.length - 1) % COLORS.length]
}

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '请先登录' }
  const db = cloud.database()
  const postId = event && event.postId
  if (!postId) return { error: '缺少 postId' }

  let nickname = ''
  try {
    const playerRes = await db.collection('players').doc(OPENID).field({ nickname: true }).get()
    nickname = String((playerRes.data && playerRes.data.nickname) || '').trim()
  } catch (error) {
    return { error: '请先完善球员档案' }
  }
  if (!nickname) return { error: '请先完善球员档案' }

  try {
    let result = { success: false }
    await db.runTransaction(async function(transaction) {
      const ref = transaction.collection('posts').doc(postId)
      const postRes = await ref.get()
      const post = postRes.data
      if (!post) throw new Error('球局不存在')
      if (post.cancelled) throw new Error('球局已取消')
      if (post.manuallyEnded) throw new Error('球局已结束')

      const openids = Array.isArray(post.joinerOpenids) ? post.joinerOpenids.slice() : []
      const joiners = Array.isArray(post.joiners) ? post.joiners.slice() : []
      if (openids.indexOf(OPENID) !== -1) {
        result = { success: true, duplicate: true }
        return
      }

      openids.push(OPENID)
      joiners.push(nickname)
      const updateData = {
        joined: openids.length,
        joiners,
        joinerOpenids: openids
      }

      if (Array.isArray(post.slots)) {
        let targetIdx = post.slots.findIndex(function(slot) {
          return slot.status === 'RESERVED' && slot.nickname === nickname
        })
        if (targetIdx === -1) {
          targetIdx = post.slots.findIndex(function(slot) { return slot.status === 'OPEN' })
        }
        if (targetIdx !== -1) {
          updateData.slots = post.slots.map(function(slot, index) {
            if (index !== targetIdx) return slot
            return {
              slotIndex: slot.slotIndex,
              status: 'CONFIRMED',
              nickname,
              avatarColor: avatarColor(nickname)
            }
          })
        }
      }

      await ref.update({ data: updateData })
      result = { success: true }
    })
    return result
  } catch (error) {
    return { error: error.message || '加入失败' }
  }
}
