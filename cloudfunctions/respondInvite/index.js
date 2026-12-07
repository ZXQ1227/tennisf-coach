const cloud = require('wx-server-sdk')
const { id, optional, markDirty } = require('./profile-signals')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '请先登录' }
  if (!event || !['accept', 'ignore', 'claimRoster'].includes(event.action)) return { error: '参数无效' }
  const db = cloud.database()
  if (event.action === 'claimRoster') {
    const postId = typeof event.postId === 'string' ? event.postId.trim() : ''
    const slotIndex = event.slotIndex
    if (!postId || !Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 3) return { error: '参数无效' }
    let claimedName = ''
    try {
      await db.runTransaction(async function(tx) {
        const postRef = tx.collection('posts').doc(postId)
        const post = await optional(postRef)
        if (!post || post.cancelled) throw new Error('球局不存在或已取消')
        const ls = post.liveScore
        if (!ls || !Array.isArray(ls.roster) || !ls.roster[slotIndex]) throw new Error('未找到可认领的球员席位')
        if (ls.roster.some(r => r && r.openid === OPENID)) throw new Error('你已在本场球员名单中')
        const target = ls.roster[slotIndex]
        if (target.openid) throw new Error('该席位已有归属，无法重复认领')
        claimedName = target.name || '球友'
        const nextRoster = ls.roster.map((r, i) => i === slotIndex ? Object.assign({}, r, { openid: OPENID, accepted: true }) : r)
        const nextMatches = (ls.matches || []).map(m => {
          const mr = m.roster || []
          if (mr.some(r => r && r.openid === OPENID)) return m
          const hit = mr.findIndex(r => r && !r.openid && r.name === claimedName)
          if (hit < 0) return m
          return Object.assign({}, m, { roster: mr.map((r, i) => i === hit ? Object.assign({}, r, { openid: OPENID, accepted: true }) : r) })
        })
        await postRef.update({
          data: {
            joinerOpenids: db.command.addToSet(OPENID),
            joiners: db.command.addToSet(claimedName),
            'liveScore.roster': nextRoster,
            'liveScore.matches': nextMatches
          }
        })
        const allMatches = [Object.assign({}, ls, { roster: nextRoster })].concat(nextMatches)
        for (const m of allMatches) {
          const mr = m.roster || []
          const myIdx = mr.findIndex(r => r && r.openid === OPENID)
          if (myIdx < 0) continue
          const matchId = id(postId + ':' + (m.no || m.matchNo || 1))
          const resultRef = tx.collection('match_results').doc(matchId)
          const result = await optional(resultRef)
          if (!result || (result.participantIds || []).includes(OPENID)) continue
          const aLen = (m.teamA || []).length
          const isTeamA = myIdx < aLen
          const teamField = isTeamA ? 'teamAPlayerIds' : 'teamBPlayerIds'
          const curTeamIds = Array.isArray(result[teamField]) ? result[teamField] : []
          const patch = {
            participantIds: (result.participantIds || []).concat([OPENID]),
            revision: (result.revision || 1) + 1,
            digest: ''
          }
          if (!curTeamIds.includes(OPENID)) patch[teamField] = curTeamIds.concat([OPENID])
          await resultRef.update({ data: patch })
        }
        await markDirty(tx, [OPENID], 'claim:' + postId + ':' + slotIndex, Date.now())
      })
      return { ok: true, claimedName }
    } catch (error) {
      return { error: error.message || '认领失败，请重试' }
    }
  }
  if (!event.inviteId) return { error: '参数无效' }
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
