const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '无法获取用户身份' }
  const db = cloud.database()
  const _ = db.command

  try {
    // 先查询帖子，验证用户确实已加入
    const postRes = await db.collection('posts').doc(event.postId).get()
    const post = postRes.data

    if (!post) {
      return { error: '球局不存在' }
    }

    // 安全：nickname 不可信（客户端可伪造），必须通过 OPENID 定位本人昵称
    // joiners 与 joinerOpenids 在 joinPost 中同步 push，下标一致
    const openidIdx = (post.joinerOpenids || []).indexOf(OPENID)
    let myNickname = null

    if (openidIdx !== -1) {
      myNickname = (post.joiners || [])[openidIdx] || null
    } else {
      // 旧数据无 openid 记录：查 players 集合中本人真实昵称做交叉校验
      try {
        const playerRes = await db.collection('players').doc(OPENID).get()
        const realName = playerRes.data && playerRes.data.nickname
        if (realName && realName === event.nickname && (post.joiners || []).indexOf(realName) !== -1) {
          myNickname = realName
        }
      } catch (e) {}
    }

    if (!myNickname) {
      return { error: '你未加入该球局，无法退出' }
    }

    // 释放该用户的坑位（CONFIRMED → OPEN）
    var updateData = {
      joined: _.inc(-1),
      joiners: _.pull(myNickname),
      joinerOpenids: _.pull(OPENID)
    }

    var slots = post.slots
    if (slots) {
      var updatedSlots = slots.map(function(s) {
        if (s.status === 'CONFIRMED' && s.nickname === myNickname) {
          return { slotIndex: s.slotIndex, status: 'OPEN', nickname: null, avatarColor: null }
        }
        return s
      })
      updateData.slots = updatedSlots
    }

    await db.collection('posts').doc(event.postId).update({
      data: updateData
    })
    return { success: true }
  } catch (e) {
    return { error: e.message || '退出失败' }
  }
}
