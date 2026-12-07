// 一次性删除函数（方案B）：按球场名定位球局并整条删除
// 两段式安全设计：
//   1. 不带 confirm 运行 → 干跑，返回将删除的球局清单（含成员名单），不删任何数据
//   2. 带 {"confirm": true} 运行 → 真实删除，返回删除结果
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
  const doDelete = !!(event && event.confirm)

  const res = await db.collection('posts')
    .where({ location: db.RegExp({ regexp: keyword }) })
    .limit(20)
    .get()

  const summary = res.data.map(function(p) {
    return {
      _id: p._id,
      location: p.location,
      date: p.date,
      time: p.time,
      members: p.joiners || [],
      memberCount: (p.joinerOpenids || []).length,
      hasLiveScore: !!p.liveScore,
      manuallyEnded: !!p.manuallyEnded,
      creatorOpenid: p._openid || ''
    }
  })

  if (!doDelete) {
    return { dryRun: true, count: summary.length, posts: summary }
  }

  var deleted = 0
  var failed = []
  for (const p of res.data) {
    try {
      await db.collection('posts').doc(p._id).remove()
      deleted++
    } catch (e) {
      failed.push(p._id)
      console.error('delete failed', p._id, e)
    }
  }
  return { dryRun: false, deleted: deleted, failed: failed, posts: summary }
}
