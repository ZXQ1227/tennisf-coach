const cloud = require('wx-server-sdk')
const { optional, markDirty } = require('./profile-signals')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  const db = cloud.database()
  if (!OPENID) return { error: '请先登录' }

  // Build update payload from only the fields that were provided
  const data = { updatedAt: db.serverDate() }
  const fields = [
    'nickname', 'avatarUrl', 'level', 'homeBase', 'preferMatch', 'preferCourt',
    'playStyle', 'bio', 'ntrpLevel', 'rallyCount', 'serveAbility',
    'strengths', 'weaknesses', 'goals', 'fitnessLevel', 'injuries'
  ]
  fields.forEach(function(k) {
    if (event[k] !== undefined) data[k] = event[k]
  })

  if (data.ntrpLevel && !['1.5','2.0','2.5','3.0','3.5','4.0','4.5','5.0'].includes(data.ntrpLevel)) return { error: '请选择有效的自评水平' }
  for (const key of fields) {
    if (data[key] === undefined) continue
    if (['strengths','weaknesses','goals','injuries'].includes(key)) {
      if (!Array.isArray(data[key]) || data[key].length > 10 || data[key].some(value => typeof value !== 'string' || value.length > 60)) return { error: '档案选项无效' }
    } else if (typeof data[key] !== 'string' || data[key].length > (key === 'avatarUrl' ? 2000 : 500)) return { error: '档案字段无效' }
  }
  try {
    let legacy = null
    if (!await optional(db.collection('players').doc(OPENID))) {
      const rows = await db.collection('players').where({ _openid: OPENID }).limit(1).get()
      legacy = rows.data[0] || null
    }
    let isNew = false
    await db.runTransaction(async function(tx) {
      const ref = tx.collection('players').doc(OPENID)
      const existing = await optional(ref)
      isNew = !existing
      const base = existing || legacy || {}
      const revision = (base.selfReportRevision || 0) + 1
      const changes = Object.assign({}, data, { selfReportRevision: revision, ntrpSource: 'self_reported' })
      if (existing) await ref.update({ data: changes })
      else {
        const preserved = Object.assign({}, base)
        delete preserved._id
        await ref.set({ data: Object.assign({ strengths: [], weaknesses: [], goals: [], injuries: [], ntrpLevel: '' }, preserved, changes) })
      }
      await markDirty(tx, [OPENID], 'self-report:' + revision, Date.now())
    })
    return { success: true, isNew }
  } catch (error) {
    return { error: error.message || '档案保存失败，请重试' }
  }
}
