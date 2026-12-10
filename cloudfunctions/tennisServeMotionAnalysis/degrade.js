'use strict'
const { SCHEMA_VERSION, CAPABILITY, validateReport } = require('./schema')

const LOW_CONFIDENCE = 0.5

function clamp(value) {
  return Math.max(0, Math.min(1, Number(value) || 0))
}

function buildReport(raw, context) {
  const report = {
    schemaVersion: SCHEMA_VERSION,
    capability: CAPABILITY,
    analysisId: context.analysisId,
    assetId: context.assetId,
    frameSetId: context.frameSetId,
    isServe: null,
    isServeConfidence: 0,
    stages: [],
    observations: [],
    explanations: [],
    suggestions: [],
    uncertainties: [],
    evidenceSummary: context.evidenceSummary || null,
    status: 'partial',
    createdAt: Date.now()
  }

  const checked = validateReport(raw, context)
  if (!checked.ok) {
    report.uncertainties.push({
      reason: '模型输出未通过 Schema 校验，已丢弃全部动作结论',
      detail: checked.errors.slice(0, 5)
    })
    return report
  }

  const validEvidence = new Set(context.evidenceIds || [])
  const note = function(reason) { report.uncertainties.push({ reason }) }

  if (clamp(raw.isServeConfidence) >= LOW_CONFIDENCE) {
    report.isServe = raw.isServe
    report.isServeConfidence = clamp(raw.isServeConfidence)
  } else {
    note('发球/非发球识别置信度不足，未给出确定性结论')
  }

  if (report.isServe === false) {
    note('识别为非发球视频，未输出发球动作结论')
    return report
  }

  for (const stage of raw.stages || []) {
    const refs = (stage.evidenceRefs || []).filter(function(id) { return validEvidence.has(id) })
    if (refs.length === 0) { note('某阶段缺少有效证据帧，已省略'); continue }
    if (clamp(stage.confidence) < LOW_CONFIDENCE) { note('某阶段置信度不足，已归入不确定项'); continue }
    report.stages.push({
      stageId: stage.stageId,
      timestampMs: stage.timestampMs === null ? null : Number(stage.timestampMs),
      evidenceRefs: refs,
      confidence: clamp(stage.confidence)
    })
  }

  const keptObservations = new Set()
  for (const item of raw.observations || []) {
    const refs = (item.evidenceRefs || []).filter(function(id) { return validEvidence.has(id) })
    if (refs.length === 0) { note('某技术观察缺少有效证据帧，已丢弃'); continue }
    if (clamp(item.confidence) < LOW_CONFIDENCE) { note('某技术观察置信度不足，已归入不确定项'); continue }
    report.observations.push({
      observationId: item.observationId,
      text: String(item.text).trim().slice(0, 300),
      evidenceRefs: refs,
      confidence: clamp(item.confidence)
    })
    keptObservations.add(item.observationId)
  }

  const keptExplanations = new Set()
  for (const item of raw.explanations || []) {
    const refs = (item.observationRefs || []).filter(function(id) { return keptObservations.has(id) })
    if (refs.length === 0) { note('某问题解释缺少有效观察依据，已丢弃'); continue }
    report.explanations.push({
      explanationId: item.explanationId,
      text: String(item.text).trim().slice(0, 300),
      observationRefs: refs,
      confidence: clamp(item.confidence)
    })
    keptExplanations.add(item.explanationId)
  }

  for (const item of raw.suggestions || []) {
    const refs = (item.explanationRefs || []).filter(function(id) { return keptExplanations.has(id) })
    if (refs.length === 0) { note('某训练建议缺少有效解释依据，已丢弃'); continue }
    report.suggestions.push({
      suggestionId: item.suggestionId,
      text: String(item.text).trim().slice(0, 300),
      explanationRefs: refs,
      confidence: clamp(item.confidence)
    })
  }

  if (report.isServe !== null && report.observations.length > 0) report.status = 'completed'
  else note('证据不足，报告以部分完成状态交付')

  return report
}

module.exports = { buildReport, LOW_CONFIDENCE }
