var toUserError = require('./service-error').toUserError

/** Keep transport details out of product screens, including identity checks during retries. */
async function callFunction(name, data) {
  try { return await wx.cloud.callFunction({ name: name, data: data || {} }) }
  catch (error) { throw toUserError(error) }
}

/** Call the profile API and reject business errors as well as transport errors. */
async function request(action, data) {
  var response = await callFunction('playerData', Object.assign({ action: action }, data || {}))
  var result = response && response.result
  if (!result || result.error || !result.success) throw toUserError(result && result.error || '档案服务暂不可用，请重试')
  return result
}

/** Resolve identity before reading pending records so account switches cannot submit another user's draft. */
async function ownerKey() {
  var response = await callFunction('getOpenId')
  var owner = response && response.result && response.result.openid
  if (!owner) throw new Error('无法确认当前登录用户')
  return 'trainingPending_' + owner
}

async function saveTraining(session, ownerId) {
  var owner = ownerId || wx.getStorageSync('myOpenId')
  if (!owner) throw new Error('无法确认本机记录归属，请联网后重试')
  var key = 'trainingPending_' + owner
  var pending = wx.getStorageSync(key) || {}
  pending[session.sessionId] = session
  wx.setStorageSync(key, pending)
  if (await ownerKey() !== key) throw new Error('账号已变化，请返回原账号同步训练')
  var result = await request('saveTraining', { session: session })
  pending = wx.getStorageSync(key) || {}
  delete pending[session.sessionId]
  wx.setStorageSync(key, pending)
  getApp().globalData.activityStale = true
  return result
}

async function retryPending(verifiedOwnerId) {
  // A fresh profile may prove there is no work. Uploads still verify the live identity below.
  if (verifiedOwnerId && !Object.keys(wx.getStorageSync('trainingPending_' + verifiedOwnerId) || {}).length) return 0
  var key = await ownerKey()
  var pending = wx.getStorageSync(key) || {}
  var ids = Object.keys(pending)
  for (var i = 0; i < ids.length; i++) await saveTraining(pending[ids[i]], key.slice('trainingPending_'.length))
  return ids.length
}

module.exports = { request: request, saveTraining: saveTraining, retryPending: retryPending }
