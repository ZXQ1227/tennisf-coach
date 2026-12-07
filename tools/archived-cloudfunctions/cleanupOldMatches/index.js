// 一次性数据清洗：将「创建时间超过 24 小时」的球局直接标记为「已结束」
// _createTime 为云数据库自动写入的创建时间（Date 类型，毫秒精度）
// 与 app.js computeGameStatus 口径一致：manuallyEnded: true → 显示「已结束」并从进行中列表消失
// 幂等：重复运行无副作用，可放心执行多次
const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

const HOUR = 60 * 60 * 1000
const PAGE = 100

function isAdmin(openId) {
  const allowed = (process.env.ADMIN_OPENIDS || '').split(',').map(function(id) { return id.trim() }).filter(Boolean)
  return !!openId && allowed.indexOf(openId) !== -1
}

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  if (!isAdmin(OPENID)) return { error: 'forbidden' }
  const db = cloud.database()
  const _ = db.command
  const now = Date.now()
  const cutoff = now - 24 * HOUR

  var stats = { byCreateTime: 0, noCreateTime: 0 }

  // ── 第一遍：创建时间超 24h → 批量标记结束（update 作用于所有匹配记录）──
  var res = await db.collection('posts')
    .where({
      _createTime: _.lt(new Date(cutoff)),
      manuallyEnded: _.neq(true)
    })
    .update({
      data: { manuallyEnded: true, endedAt: now }
    })
  stats.byCreateTime = res.stats.updated

  // ── 第二遍：无 _createTime 的远古记录（SDK 创建必有该字段，缺失即老导入数据）→ 直接结束 ──
  var skip = 0
  while (true) {
    var page = await db.collection('posts')
      .where({
        _createTime: _.exists(false),
        manuallyEnded: _.neq(true)
      })
      .skip(skip)
      .limit(PAGE)
      .get()
    for (const p of page.data) {
      await db.collection('posts').doc(p._id).update({
        data: { manuallyEnded: true, endedAt: now }
      })
      stats.noCreateTime++
    }
    if (page.data.length < PAGE) break
    skip += PAGE
  }

  return stats
}
