const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

// 批量将 cloud:// fileID 转换为临时 HTTPS URL（管理员权限，绕过存储权限限制）
// 安全：要求登录态 + 数量上限 + 仅允许本环境 fileID 前缀，防止被当任意文件分发器
const ENV_PREFIX = 'cloud://cloud1-d0g1q4d5p6fc28083.'
const MAX_BATCH = 20

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { fileList: [], error: '未登录' }

  var fileList = (event && event.fileList) || []
  fileList = fileList.filter(function(id) {
    return id && id.indexOf(ENV_PREFIX) === 0
  }).slice(0, MAX_BATCH)
  if (fileList.length === 0) return { fileList: [] }
  try {
    var res = await cloud.getTempFileURL({ fileList: fileList })
    return { fileList: res.fileList || [] }
  } catch(e) {
    return { fileList: [], error: e.message }
  }
}
