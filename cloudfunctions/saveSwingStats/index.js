const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const MAX_SWINGS_PER_SESSION = 10000

function parseCount(value) {
  const count = Number.parseInt(value, 10)
  if (!Number.isFinite(count)) return 0
  return Math.max(0, Math.min(MAX_SWINGS_PER_SESSION, count))
}

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '未登录' }
  const sessionId = String((event && event.sessionId) || '').trim().slice(0, 80)
  if (!sessionId) return { error: '缺少训练 sessionId' }

  const counts = {
    fh: parseCount(event.fh),
    bh: parseCount(event.bh),
    sv: parseCount(event.sv),
    vl: parseCount(event.vl)
  }
  const db = cloud.database()

  try {
    let stats = null
    let duplicate = false
    await db.runTransaction(async function(transaction) {
      const ref = transaction.collection('players').doc(OPENID)
      const res = await ref.get()
      const player = res.data
      if (!player) throw new Error('球员档案不存在')

      const processedIds = Array.isArray(player.swingSessionIds) ? player.swingSessionIds.slice(-49) : []
      if (processedIds.indexOf(sessionId) !== -1) {
        stats = player.swingStats || {}
        duplicate = true
        return
      }

      const previous = player.swingStats || {}
      stats = {
        fhTotal: (previous.fhTotal || 0) + counts.fh,
        bhTotal: (previous.bhTotal || 0) + counts.bh,
        svTotal: (previous.svTotal || 0) + counts.sv,
        vlTotal: (previous.vlTotal || 0) + counts.vl,
        sessions: (previous.sessions || 0) + 1,
        lastSession: {
          fh: counts.fh,
          bh: counts.bh,
          sv: counts.sv,
          vl: counts.vl,
          date: db.serverDate()
        }
      }
      const history = (Array.isArray(player.swingHistory) ? player.swingHistory : []).slice(-89)
      history.push({
        sessionId,
        ts: Date.now(),
        fh: counts.fh,
        bh: counts.bh,
        sv: counts.sv,
        vl: counts.vl,
        source: 'manual'
      })
      processedIds.push(sessionId)

      await ref.update({
        data: {
          swingStats: stats,
          swingHistory: history,
          swingSessionIds: processedIds,
          updatedAt: db.serverDate()
        }
      })
    })
    return { success: true, duplicate, stats: stats || {} }
  } catch (error) {
    return { error: error.message || '保存失败' }
  }
}
