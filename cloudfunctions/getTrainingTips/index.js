const cloud = require('wx-server-sdk')
const { readEvidence } = require('./profile-read')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })
const https = require('https')

// 安全：API key 只从环境变量读取，严禁硬编码兜底（硬编码会随代码/git 泄漏被盗刷）
const API_KEY = process.env.DEEPSEEK_API_KEY || ''

function callDeepSeek(messages) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'deepseek-chat',
      messages: messages,
      temperature: 0.7,
      max_tokens: 360
    })
    const options = {
      hostname: 'api.deepseek.com',
      path: '/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + API_KEY,
        'Content-Length': Buffer.byteLength(body)
      }
    }
    const req = https.request(options, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data)
          if (res.statusCode !== 200) {
            reject(new Error((parsed.error && parsed.error.message) || ('HTTP ' + res.statusCode)))
          } else {
            resolve(parsed)
          }
        } catch(e) { reject(e) }
      })
    })
    req.setTimeout(15000, () => { req.destroy(new Error('timeout')) })
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

exports.main = async function(event) {
  event = event || {}
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { tips: [], error: '未登录' }
  const TYPE_LABELS = {
    forehand: '正手', backhand: '反手', serve: '发球',
    volley: '截击', footwork: '步伐', highball: '高压球', return: '接发', free: '综合'
  }
  const trainingType = Object.prototype.hasOwnProperty.call(TYPE_LABELS, event.trainingType)
    ? event.trainingType
    : 'free'
  const trainingName = typeof event.trainingName === 'string'
    ? event.trainingName.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || '训练'
    : '训练'
  let player = {}
  try {
    const playerRes = await cloud.database().collection('players').doc(OPENID)
      .field({ ntrpLevel: true, weaknesses: true }).get()
    player = playerRes.data || {}
  } catch (error) {
    return { tips: [], error: '档案不存在' }
  }
  const ntrpLevel = String(player.ntrpLevel || '未自评').slice(0, 10)
  const weaknesses = Array.isArray(player.weaknesses) ? player.weaknesses.slice(0, 8) : []
  var evidence = null
  try { evidence = await readEvidence(cloud.database(), OPENID) } catch (error) { console.error('[getTrainingTips] evidence unavailable:', error.message) }
  const typeLabel = TYPE_LABELS[trainingType]

  const weaknessStr = weaknesses.length > 0 ? '，主要弱点是' + weaknesses.join('、') : ''

  const prompt = `你是网球教练。用户正在进行「${trainingName}」训练（${typeLabel}），NTRP ${ntrpLevel}${weaknessStr}。

请给出 2-3 条本场训练的关键要点。每条要具体可执行，包含：身体动作要领（如手臂、手腕、重心、脚步）、常见错误提醒。

档案中的最新观测：${evidence ? JSON.stringify(evidence) : "暂无已更新的观测，只能提供通用建议，不得声称观察到用户的动作错误。"}
所有建议都只能依据上述观测，自评不是测量，禁止推算NTRP升级或球速。

要求：
- 每条一行，用中文句号结尾
- 每条 20-40 字
- 不要编号、不要空泛废话
- 针对${typeLabel}技术本身，不是通用鼓励`

  try {
    if (!API_KEY) {
      // 未配置环境变量时优雅降级：返回空 tips，前端走本地兜底文案
      console.error('[getTrainingTips] DEEPSEEK_API_KEY 未配置')
      return { tips: [] }
    }
    const res = await callDeepSeek([
      { role: 'user', content: prompt }
    ])
    const text = (res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || ''
    // 按句号拆成数组，过滤空行
    const tips = text.split(/[。；\n]/).map(function(s) { return s.trim() }).filter(function(s) {
      return s.length > 8 && s.length < 80
    })
    if (tips.length === 0) {
      return { tips: [text.trim()] }
    }
    return { tips: tips.slice(0, 4) }
  } catch(e) {
    console.error('[getTrainingTips] DeepSeek error:', e.message)
    return { tips: [] }
  }
}
