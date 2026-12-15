const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

const DEFAULT_FREE_CANCEL_HOURS = 6
const MAX_HISTORY_ITEMS = 30

function evaluateCancellation(post, now, weatherExempt) {
  const freeCancelHours = Number.isFinite(Number(post && post.freeCancelHours)) && Number(post.freeCancelHours) >= 0
    ? Number(post.freeCancelHours)
    : DEFAULT_FREE_CANCEL_HOURS
  const gameTs = Number(post && post.gameTimestamp)
  const hoursBefore = Number.isFinite(gameTs) ? Math.round(((gameTs - now) / 3600000) * 10) / 10 : null
  const exempt = Boolean((post && (post.cancelled || post.weatherCancelled)) || weatherExempt)
  // 开赛前 freeCancelHours 小时内退坑（含开赛后 2 小时内补退）记为临阵退坑；天气/球局取消免责
  const isLate = Boolean(!exempt && hoursBefore !== null && hoursBefore >= -2 && hoursBefore < freeCancelHours)
  return { freeCancelHours, hoursBefore, isLate, weatherExempt: exempt }
}

exports.evaluateCancellation = evaluateCancellation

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

    const now = Date.now()
    const cancelEval = evaluateCancellation(post, now, Boolean(event && event.weatherExempt))

    const cancelLog = {
      openid: OPENID,
      nickname: myNickname,
      cancelledAt: now,
      hoursBefore: cancelEval.hoursBefore,
      freeCancelHours: cancelEval.freeCancelHours,
      isLate: cancelEval.isLate,
      weatherExempt: cancelEval.weatherExempt
    }

    // 释放该用户的坑位（CONFIRMED → OPEN）
    var updateData = {
      joined: _.inc(-1),
      joiners: _.pull(myNickname),
      joinerOpenids: _.pull(OPENID),
      // 原子追加并只保留最近 30 条，避免并发退坑时整段覆盖导致日志丢失
      cancelLogs: _.push({ $each: [cancelLog], $slice: -MAX_HISTORY_ITEMS })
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

    // 非阻断写入个人滑动退坑记录（供 90 天守约率汇总，不向他人暴露明细）
    // 原子追加 + 截断；档案不存在时 update 为空操作，不阻断退局主流程
    try {
      await db.collection('players').doc(OPENID).update({
        data: {
          cancelHistory: _.push({
            $each: [{
              postId: event.postId,
              gameTimestamp: Number(post.gameTimestamp) || now,
              cancelledAt: now,
              hoursBefore: cancelEval.hoursBefore,
              freeCancelHours: cancelEval.freeCancelHours,
              isLate: cancelEval.isLate,
              weatherExempt: cancelEval.weatherExempt
            }],
            $slice: -MAX_HISTORY_ITEMS
          })
        }
      })
    } catch (e) {
      // 玩家档案未创建或更新失败不阻断退局主流程
    }

    return {
      success: true,
      isLate: cancelEval.isLate,
      freeCancelHours: cancelEval.freeCancelHours,
      hoursBefore: cancelEval.hoursBefore
    }
  } catch (e) {
    return { error: e.message || '退出失败' }
  }
}
