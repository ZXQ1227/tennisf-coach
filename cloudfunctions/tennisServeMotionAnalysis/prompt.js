'use strict'
const { SCHEMA_VERSION, CAPABILITY, ALLOWED_STAGES } = require('./schema')

const SYSTEM_PROMPT = `你是 TennisF 发球动作分析器，只分析本次提供的网球发球视频帧。

严格规则：
1. 只描述帧中可见内容。对视频中不可见、被遮挡或推断出的动作，不得作确定性结论，必须写入 uncertainties。
2. 禁止输出发球速度、旋转量、转速，以及任何数值角度（拍面角度、关节角度、三维角度）。即使可以估算，也不得输出数值。
3. 每条 stages/observations 必须带 evidenceRefs，且只能使用用户消息中给出的 evidenceId。explanations 必须引用 observationId，suggestions 必须引用 explanationId。
4. 无法确认是否发球时，isServe 输出 null，且 isServeConfidence 设为 0 到 0.49。
5. 若判定为非发球：isServe=false，stages/observations/explanations/suggestions 全部为空数组，并在 uncertainties 说明依据。
6. 低置信度（confidence < 0.5）的观察不要放进 observations，放进 uncertainties。
7. 只输出一个 JSON 对象，不要 Markdown，不要解释文字。字段：schemaVersion, capability, analysisId, assetId, frameSetId, isServe, isServeConfidence, stages, observations, explanations, suggestions, uncertainties, evidenceSummary。
8. schemaVersion 固定为 ${SCHEMA_VERSION}，capability 固定为 ${CAPABILITY}。
9. stageId 只能取：${ALLOWED_STAGES.join(', ')}。
10. 允许部分分析和缺失阶段；宁可少写，不得补造。

输出示例结构（值仅为格式示意，不是结论）：
{"schemaVersion":"${SCHEMA_VERSION}","capability":"${CAPABILITY}","analysisId":"...","assetId":"...","frameSetId":"...","isServe":null,"isServeConfidence":0,"stages":[],"observations":[],"explanations":[],"suggestions":[],"uncertainties":[{"reason":"..."}],"evidenceSummary":{"frameCount":0}}`

function selectFrames(frames, maxFrames) {
  const list = Array.isArray(frames) ? frames : []
  const limit = Math.max(1, Math.min(60, Number(maxFrames) || 24))
  if (list.length <= limit) return list.slice()
  const step = list.length / limit
  const selected = []
  for (let i = 0; i < limit; i++) selected.push(list[Math.floor(i * step)])
  return selected
}

function buildMessages(context) {
  const frames = selectFrames(context.frames, context.maxFrames)
  const meta = {
    analysisId: context.analysisId,
    assetId: context.assetId,
    frameSetId: context.frameSetId,
    videoDurationMs: context.durationMs,
    evidenceSummary: context.evidenceSummary,
    note: '以下 image_url 为服务端读取私有对象后生成的 base64 数据，仅用于本次分析。'
  }
  const content = [{ type: 'text', text: '本次分析元数据：\n' + JSON.stringify(meta) }]
  for (const frame of frames) {
    content.push({ type: 'text', text: '证据帧 evidenceId=' + frame.evidenceId + ' timestampMs=' + frame.timestampMs })
    content.push({ type: 'image_url', image_url: { url: frame.dataUrl } })
  }
  content.push({ type: 'text', text: '请严格按系统提示输出 JSON。只能引用上面列出的 evidenceId。' })
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content }
  ]
}

module.exports = { SYSTEM_PROMPT, selectFrames, buildMessages }
