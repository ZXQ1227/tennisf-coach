'use strict'
const { id, optional, markDirty } = require('./profile-signals')
const REASONS = ['ace', 'serveWinner', 'doubleFault', 'returnError', 'unforcedError', 'netWinner', 'smashWinner']

/** Only verified, actually listed players receive personal contributions. */
function participants(match, post) {
  const allowed = new Set([post._openid].concat(post.joinerOpenids || []))
  return Array.from(new Set((match.roster || []).filter(r => r && r.openid && allowed.has(r.openid)).map(r => r.openid)))
}

/** Preserve legacy coverage as unknown; never reconstruct points from the final score. */
function resultFor(match, post, no, ended) {
  const roster = match.roster || []
  const aLen = (match.teamA || []).length
  const teamIds = team => roster.slice(team === 'A' ? 0 : aLen, team === 'A' ? aLen : roster.length).map(r => r.openid).filter(Boolean)
  const allIds = roster.map(r => r.openid).filter(Boolean)
  if (new Set(allIds).size !== allIds.length) throw new Error('同一球员不能占据多个对阵位置')
  const points = (match.points || []).map(function(p) {
    if (!p || !['A', 'B'].includes(p.serverTeam) || !['A', 'B'].includes(p.winnerTeam)) throw new Error('分事件队伍无效')
    if (p.serverOpenid && !teamIds(p.serverTeam).includes(p.serverOpenid)) throw new Error('发球员与队伍不一致')
    if (p.reasonType && !REASONS.includes(p.reasonType)) throw new Error('分事件类型无效')
    if (p.actorOpenid && !allIds.includes(p.actorOpenid)) throw new Error('分事件球员无效')
    if (p.reasonType === 'doubleFault' && (p.winnerTeam === p.serverTeam || p.actorOpenid !== p.serverOpenid)) throw new Error('双误记录与发球员不一致')
    return p
  })
  const completed = match.status !== 'interrupted' && (match.status === 'completed' || !!match.winner)
  return {
    matchId: id(post._id + ':' + no), postId: post._id, matchNo: no,
    participantIds: participants(match, post),
    teamA: match.teamA || [], teamB: match.teamB || [],
    teamAPlayerIds: teamIds('A'), teamBPlayerIds: teamIds('B'),
    durationSec: match.startedAt && (match.matchEndedAt || match.endedAt) ? Math.max(0, Math.floor(((match.matchEndedAt || match.endedAt) - match.startedAt) / 1000)) : null,
    format: match.format || (aLen === 2 ? 'doubles' : 'singles'),
    ruleMode: match.ruleMode || 'legacy',
    occurredAt: match.matchEndedAt || match.endedAt || post.endedAt || match.startedAt || post.gameTimestamp || 0,
    status: post.cancelled ? 'void' : !ended ? 'in_progress' : completed ? 'completed' : 'interrupted',
    winner: match.winner || null, sets: match.sets || [], points,
    pointCoverage: match.pointCoverage === 'complete' ? 'complete' : 'legacy',
    schemaVersion: 2
  }
}

/** Save each finished match and its affected-user invalidations atomically with the scoreboard. */
async function syncMatches(tx, post, liveScore, finalize) {
  const finished = (liveScore.matches || []).map(m => ({ value: m, no: m.no || 1, ended: true }))
  const prior = post.liveScore || {}
  const reopening = prior.matchOver && (prior.matchNo || 1) === (liveScore.matchNo || 1)
  if (finalize || liveScore.matchOver || reopening) finished.push({ value: liveScore, no: liveScore.matchNo || 1, ended: !!(finalize || liveScore.matchOver) })
  const affected = new Set(post.profileParticipantIds || [])
  for (const item of finished) {
    const row = resultFor(item.value, post, item.no, item.ended)
    const ref = tx.collection('match_results').doc(row.matchId)
    const previous = await optional(ref)
    const digest = id(JSON.stringify(row))
    if (previous && previous.digest === digest) continue
    row.revision = previous ? previous.revision + 1 : 1
    row.digest = digest
    row.participantIds.forEach(p => affected.add(p))
    const ids = row.participantIds.concat(previous ? previous.participantIds : [])
    await ref.set({ data: row })
    await markDirty(tx, ids, 'match:' + row.matchId + ':' + row.revision, Date.now())
  }
  return Array.from(affected)
}

module.exports = { syncMatches, resultFor, participants }
