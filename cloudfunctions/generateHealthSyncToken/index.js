const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const HEALTH_SYNC_TOKENS = 'health_sync_tokens'

function isCollectionAlreadyExists(error) {
  const message = error && error.message ? error.message : ''
  return !!error && (
    error.errCode === -502002 ||
    error.code === -502002 ||
    error.errCode === -501001 ||
    error.code === -501001 ||
    /already exists|table exist|ResourceExist|DATABASE_COLLECTION_ALREADY_EXIST|已存在/i.test(message)
  )
}

async function ensureHealthSyncTokensCollection(db) {
  try {
    await db.createCollection(HEALTH_SYNC_TOKENS)
  } catch (error) {
    if (!isCollectionAlreadyExists(error)) throw error
  }
}

exports.main = async function() {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '未登录' }
  const token = crypto.randomBytes(32).toString('hex')
  const expiresAt = Date.now() + 10 * 60 * 1000
  const db = cloud.database()
  try {
    await ensureHealthSyncTokensCollection(db)
    await db.collection(HEALTH_SYNC_TOKENS).add({
      data: {
        token,
        openId: OPENID,
        scope: 'workout',
        expiresAt,
        used: false,
        createdAt: Date.now(),
      },
    })
    return { token, expiresAt, scope: 'workout' }
  } catch (error) {
    console.error('[generateHealthSyncToken] failed:', error.message)
    return { error: '生成同步授权失败' }
  }
}
