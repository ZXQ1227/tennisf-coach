var FALLBACK_MESSAGE = '档案服务暂时不可用，请稍后重试'
var TECHNICAL_TEXT = /cloud\.|callFunction|errCode|errMsg|FUNCTION_|DATABASE_|RequestId|callId|trace:|https?:\/\/|[\r\n]/i
var BUSINESS_PREFIX = /^(请先|请选择|请输入|请检查|请稍后|缺少训练|训练(?:标识|类型|协议|时间|时长|组数|记录|结果|建议|版本)|击球次数|尝试次数|成功次数|可用时间|档案已更新|记录正在更新|本次建议|账号已变化|无法确认当前登录用户|无法确认本机记录归属)/

/** Translate SDK details to bounded, actionable copy; preserve known business feedback. */
function toUserError(error) {
  if (error && error.userFacing) return error
  var message = typeof error === 'string' ? error : String(error && (error.errMsg || error.message) || '')
  var code = error && (error.errCode || error.code)
  var publicMessage = FALLBACK_MESSAGE
  var publicCode = 'SERVICE_UNAVAILABLE'
  if (Number(code) === -501000 || /FUNCTIONS?_NOT_FOUND|FunctionName parameter could not be found/i.test(message)) {
    publicCode = 'SERVICE_NOT_DEPLOYED'
  } else if (Number(code) === -502005 || /COLLECTION_NOT_EXIST|collection.*not exist|SERVICE_NOT_READY/i.test(message)) {
    publicMessage = '档案服务暂未就绪，请稍后重试'
    publicCode = 'SERVICE_NOT_READY'
  } else if (/timeout|timed out|network|网络|超时|连接失败/i.test(message)) {
    publicMessage = '网络连接不稳定，请检查网络后重试'
    publicCode = 'NETWORK_ERROR'
  } else if (message.length <= 80 && !TECHNICAL_TEXT.test(message) && BUSINESS_PREFIX.test(message)) {
    publicMessage = message
    publicCode = 'BUSINESS_ERROR'
  }
  var result = new Error(publicMessage)
  result.code = publicCode
  result.userFacing = true
  return result
}

module.exports = { toUserError: toUserError }
