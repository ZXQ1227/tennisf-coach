const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })
const db = cloud.database()

exports.main = async (event) => {
  const { OPENID, UNIONID } = cloud.getWXContext()
  if (!OPENID) return { error: 'unauthorized' }

  const token = crypto.randomBytes(32).toString('hex')
  const exp = Date.now() + 5 * 60 * 1000  // 5 分钟内必须在 H5 完成一次性兑换
  const initialQuestion = event && typeof event.initialQuestion === 'string'
    ? event.initialQuestion.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 500)
    : ''

  await db.collection('ai_tokens').add({
    data: {
      token,
      openId: OPENID,
      unionId: UNIONID || null,  // 开放平台绑定后才有值
      exp,
      used: false,
      initialQuestion,
      createdAt: Date.now()
    }
  })

  return { token, exp }
}
