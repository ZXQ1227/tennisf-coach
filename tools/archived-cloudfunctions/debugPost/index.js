// 一次性调试云函数：按球场名模糊查找球局，返回关键字段用于排查名单/计分数据不一致
const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

function isAdmin(openId) {
  const allowed = (process.env.ADMIN_OPENIDS || '').split(',').map(function(id) { return id.trim() }).filter(Boolean)
  return !!openId && allowed.indexOf(openId) !== -1
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!isAdmin(OPENID)) return { error: 'forbidden' }
  const db = cloud.database()
  const keyword = (event && event.location) || '热浪岛'
  const res = await db.collection('posts')
    .where({ location: db.RegExp({ regexp: keyword }) })
    .limit(5)
    .get()

  return res.data.map(function(p) {
    var ls = p.liveScore || {}
    return {
      _id: p._id,
      _openid: p._openid,
      location: p.location,
      date: p.date,
      time: p.time,
      gameTimestamp: p.gameTimestamp,
      manuallyEnded: p.manuallyEnded,
      endedAt: p.endedAt,
      joiners: p.joiners || [],
      joinerOpenids: p.joinerOpenids || [],
      liveScore: {
        format: ls.format || null,
        teamA: ls.teamA || [],
        teamB: ls.teamB || [],
        roster: ls.roster || []
      },
      slots: p.slots || []
    }
  })
}
