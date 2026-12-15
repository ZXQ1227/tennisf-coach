'use strict'
// serve-analysis.v1 的结构化报告 Schema 与离线校验（无第三方依赖）。
// 校验失败不补结论：调用方必须降级为部分报告。

const SCHEMA_VERSION = 'serve-analysis.v1'
const CAPABILITY = 'tennis_serve_motion_analysis'
const ALLOWED_STAGES = ['prepare', 'toss', 'backswing', 'contact', 'followThrough', 'unknown']
const FORBIDDEN_FIELD = /(speed|spin|rpm|kmh|km_h|mph|jointangle|racketangle|angle)/i

function isNumber(value) { return typeof value === 'number' && Number.isFinite(value) }
function inRange(value, min, max) { return isNumber(value) && value >= min && value <= max }
function isId(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) }

function forbiddenText(text) {
  const value = String(text || '')
  return /(km\/h|mph|rpm|\d+(?:\.\d+)?\s*(?:°|度))\s*\d*/i.test(value)
    || /\b\d{2,3}\s*(?:km\/h|mph)\b/i.test(value)
    || /\b\d{3,5}\s*rpm\b/i.test(value)
}

function validateReport(report, context) {
  const errors = []
  if (!report || typeof report !== 'object' || Array.isArray(report)) return { ok: false, errors: ['报告不是对象'] }
  if (report.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion 不匹配')
  if (report.capability !== CAPABILITY) errors.push('capability 不匹配')
  if (report.assetId !== context.assetId || report.frameSetId !== context.frameSetId) errors.push('资产/帧集关联不一致')

  if (report.isServe !== null && report.isServe !== true && report.isServe !== false) errors.push('isServe 必须是布尔或 null')
  if (!inRange(report.isServeConfidence, 0, 1)) errors.push('isServeConfidence 超出 [0,1]')

  const validEvidence = new Set(context.evidenceIds || [])
  const checkRefs = (refs, path) => {
    if (!Array.isArray(refs) || refs.length === 0) { errors.push(path + ' 缺少证据引用'); return false }
    if (refs.some(function(id) { return !validEvidence.has(id) })) { errors.push(path + ' 引用了不存在的证据帧'); return false }
    return true
  }

  if (!Array.isArray(report.stages)) errors.push('stages 不是数组')
  else report.stages.forEach(function(stage, i) {
    const path = 'stages[' + i + ']'
    if (!ALLOWED_STAGES.includes(stage.stageId)) errors.push(path + ' stageId 非法')
    if (!inRange(stage.confidence, 0, 1)) errors.push(path + ' confidence 超出 [0,1]')
    if (stage.timestampMs !== null && !inRange(stage.timestampMs, 0, context.durationMs + 1000)) errors.push(path + ' timestampMs 超出视频时长')
    checkRefs(stage.evidenceRefs, path)
  })

  const observationIds = new Set()
  if (!Array.isArray(report.observations)) errors.push('observations 不是数组')
  else report.observations.forEach(function(item, i) {
    const path = 'observations[' + i + ']'
    if (!isId(item.observationId)) errors.push(path + ' observationId 非法')
    if (observationIds.has(item.observationId)) errors.push(path + ' observationId 重复')
    observationIds.add(item.observationId)
    if (typeof item.text !== 'string' || item.text.trim().length < 2) errors.push(path + ' text 为空')
    if (forbiddenText(item.text)) errors.push(path + ' 含速度/旋转/角度数值结论')
    if (!inRange(item.confidence, 0, 1)) errors.push(path + ' confidence 超出 [0,1]')
    checkRefs(item.evidenceRefs, path)
  })

  const explanationIds = new Set()
  if (!Array.isArray(report.explanations)) errors.push('explanations 不是数组')
  else report.explanations.forEach(function(item, i) {
    const path = 'explanations[' + i + ']'
    if (!isId(item.explanationId)) errors.push(path + ' explanationId 非法')
    if (explanationIds.has(item.explanationId)) errors.push(path + ' explanationId 重复')
    explanationIds.add(item.explanationId)
    if (typeof item.text !== 'string' || item.text.trim().length < 2) errors.push(path + ' text 为空')
    if (forbiddenText(item.text)) errors.push(path + ' 含速度/旋转/角度数值结论')
    if (!inRange(item.confidence, 0, 1)) errors.push(path + ' confidence 超出 [0,1]')
    if (!Array.isArray(item.observationRefs) || item.observationRefs.length === 0 || item.observationRefs.some(function(id) { return !observationIds.has(id) })) errors.push(path + ' 引用了不存在的 observation')
  })

  if (!Array.isArray(report.suggestions)) errors.push('suggestions 不是数组')
  else report.suggestions.forEach(function(item, i) {
    const path = 'suggestions[' + i + ']'
    if (!isId(item.suggestionId)) errors.push(path + ' suggestionId 非法')
    if (typeof item.text !== 'string' || item.text.trim().length < 2) errors.push(path + ' text 为空')
    if (forbiddenText(item.text)) errors.push(path + ' 含速度/旋转/角度数值结论')
    if (!inRange(item.confidence, 0, 1)) errors.push(path + ' confidence 超出 [0,1]')
    if (!Array.isArray(item.explanationRefs) || item.explanationRefs.length === 0 || item.explanationRefs.some(function(id) { return !explanationIds.has(id) })) errors.push(path + ' 引用了不存在的 explanation')
  })

  if (!Array.isArray(report.uncertainties)) errors.push('uncertainties 不是数组')
  else report.uncertainties.forEach(function(item, i) {
    if (!item || typeof item.reason !== 'string' || item.reason.trim().length < 2) errors.push('uncertainties[' + i + '] reason 为空')
  })

  // 只拦截字段名；叙述中的中文词不误伤，文本数值结论由 forbiddenText 检查。
  const forbiddenKeys = []
  ;(function walk(obj) {
    if (!obj || typeof obj !== 'object') return
    Object.keys(obj).forEach(function(key) {
      if (FORBIDDEN_FIELD.test(key)) forbiddenKeys.push(key)
      walk(obj[key])
    })
  })(report)
  if (forbiddenKeys.length) errors.push('含禁止字段：' + forbiddenKeys.slice(0, 3).join(','))

  return { ok: errors.length === 0, errors }
}

module.exports = { SCHEMA_VERSION, CAPABILITY, ALLOWED_STAGES, validateReport, forbiddenText }
