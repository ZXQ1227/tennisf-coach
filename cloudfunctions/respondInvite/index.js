const cloud = require('wx-server-sdk')
const { id, optional, markDirty } = require('./profile-signals')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '请先登录' }
  if (!event || !event.inviteId || !['accept', 'ignore'].includes(event.action)) return { error: '参数无效' }
  const db = cloud.database()
  let fromNickname = ''
  try {
    await db.runTransaction(async function(tx) {
      const inviteRef = tx.collection('invitations').doc(event.inviteId)
      const invite = await optional(inviteRef)
      if (!invite || invite.toOpenId !== OPENID) throw new Error('无权操作')
      fromNickname = invite.fromNickname
      if (invite.status === 'accepted' && event.action !== 'accept') return
      await inviteRef.update({ data: { status: event.action === 'accept' ? 'accepted' : 'ignored' } })
      if (event.action !== 'accept' || !invite.postId) return
      const postRef = tx.collection('posts').doc(invite.postId)
      const post = await optional(postRef)
      if (!post || post.cancelled) return
      const ls = post.liveScore
      if (ls) {
        const accept = rows => (rows || []).map(r => r.openid === OPENID ? Object.assign({}, r, { accepted: true }) : r)
        ls.roster = accept(ls.roster)
        ;(ls.matches || []).forEach(m => { m.roster = accept(m.roster) })
      }
      const data = { joinerOpenids: db.command.addToSet(OPENID), joiners: db.command.addToSet(invite.toNickname) }
      if (ls) { data['liveScore.roster'] = ls.roster; data['liveScore.matches'] = ls.matches || [] }
      await postRef.update({ data })
      const onCourt = ls && [ls].concat(ls.matches || []).some(m => (m.roster || []).some(r => r.openid === OPENID))
      if (onCourt) {
        for (const m of [ls].concat(ls.matches || [])) {
          if (!(m.roster || []).some(r => r.openid === OPENID)) continue
          const matchId = id(invite.postId + ':' + (m.no || m.matchNo || 1))
          const resultRef = tx.collection('match_results').doc(matchId)
          const result = await optional(resultRef)
          if (!result || result.participantIds.includes(OPENID)) continue
          await resultRef.update({ data: { participantIds: result.participantIds.concat([OPENID]), revision: result.revision + 1, digest: '' } })
        }
        await markDirty(tx, [OPENID], 'invite:' + event.inviteId, Date.now())
      }
    })
    return { ok: true, fromNickname }
  } catch (error) { return { error: error.message || '邀请处理失败，请重试' } }
}
