'use strict'
const crypto = require('crypto')

/** Read only a fresh projection, never recompute abilities from questionnaire scores in a coach prompt. */
async function readEvidence(db, playerId) {
  const key = crypto.createHash('sha256').update(playerId).digest('hex')
  const [profileRow, stateRow] = await Promise.all([
    db.collection('player_profiles').doc(key).get(),
    db.collection('player_profile_state').doc(key).get()
  ])
  const profile = profileRow.data
  const state = stateRow.data
  if (!profile || !state || profile.ruleVersion !== 'evidence-v1' || profile.appliedChangeSeq !== state.changeSeq || profile.validUntil <= Date.now()) return null
  return { profileVersion: profile.profileVersion, asOf: profile.computedAt, activity: profile.activity, capabilities: profile.capabilities, competition: profile.competition, evidenceNote: profile.evidenceNote }
}
module.exports = { readEvidence }
