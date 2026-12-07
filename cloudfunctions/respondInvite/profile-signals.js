'use strict'
// Shared source; tools/sync-profile-signals.js copies this module into independently deployed functions.
const crypto = require('crypto')
function id(value) { return crypto.createHash('sha256').update(value).digest('hex') }

/** Only absence is optional. Infrastructure and permission failures must abort the transaction. */
async function optional(ref) {
  try { return (await ref.get()).data || null } catch (error) {
    if (error.code === 'DOCUMENT_NOT_FOUND' || /document.*(?:not exist|not found)|文档不存在/i.test(error.message || '')) return null
    throw error
  }
}

/** Persist invalidation in the same transaction as facts; duplicate source revisions are no-ops. */
async function markDirty(transaction, playerIds, sourceKey, now) {
  for (const playerId of Array.from(new Set(playerIds.filter(Boolean)))) {
    const jobId = id(playerId + ':' + sourceKey)
    const jobRef = transaction.collection('profile_update_jobs').doc(jobId)
    if (await optional(jobRef)) continue
    const stateRef = transaction.collection('player_profile_state').doc(id(playerId))
    const state = await optional(stateRef) || { changeSeq: 0 }
    const changeSeq = state.changeSeq + 1
    await stateRef.set({ data: { playerId, changeSeq, updatedAt: now } })
    await jobRef.set({ data: { playerId, sourceKey, changeSeq, status: 'pending', createdAt: now, nextAttemptAt: now, attempts: 0 } })
  }
}
module.exports = { id, optional, markDirty }
