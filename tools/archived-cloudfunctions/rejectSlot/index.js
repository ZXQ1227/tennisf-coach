const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '无法获取用户身份' }
  const db = cloud.database()
  const { postId, slotIndex, autoRelease } = event

  if (!postId) return { error: '缺少 postId' }

  try {
    const postRes = await db.collection('posts').doc(postId).get()
    const post = postRes.data
    if (!post) return { error: '球局不存在' }
    const slots = post.slots || []

    // ── 身份校验 ──
    if (autoRelease) {
      // 自动释放是系统行为（幂等），但必须在开赛前 6 小时窗口内才允许触发，
      // 防止恶意用户提前清空别人球局的预留坑
      const gameStart = post.gameTimestamp
      const now = Date.now()
      const inWindow = gameStart && gameStart > now && (gameStart - now) < 6 * 3600 * 1000
      if (!inWindow) return { error: '不在自动释放时间窗口内' }
    } else {
      // 指定坑位释放：仅创建者或该坑位被预留者本人
      const isCreator = post._openid === OPENID
      if (!isCreator) {
        let myNickname = null
        try {
          const playerRes = await db.collection('players').doc(OPENID).get()
          myNickname = playerRes.data && playerRes.data.nickname
        } catch (e) {}
        const target = slots.filter(function(s) { return s.slotIndex === slotIndex })[0]
        if (!target || target.status !== 'RESERVED' || !myNickname || target.nickname !== myNickname) {
          return { error: '无权操作' }
        }
      }
    }

    const updatedSlots = slots.map(function(s) {
      const shouldRelease = autoRelease
        ? s.status === 'RESERVED'
        : (s.slotIndex === slotIndex && s.status === 'RESERVED')
      if (shouldRelease) {
        return { slotIndex: s.slotIndex, status: 'OPEN', nickname: null, avatarColor: null }
      }
      return s
    })

    await db.collection('posts').doc(postId).update({ data: { slots: updatedSlots } })
    return { success: true }
  } catch(e) {
    return { error: e.message }
  }
}
