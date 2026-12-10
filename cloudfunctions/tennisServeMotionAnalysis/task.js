'use strict'
// 分析任务以 assetId 为 _id，一资产一任务。所有更新失败只记日志，不阻断主流程。
const STATUS = ['created', 'uploaded', 'preprocessing', 'preprocessed', 'analyzing', 'completed', 'partial', 'failed']

async function touch(db, assetId, patch) {
  try {
    await db.collection('analysis_tasks').doc(String(assetId)).update({
      data: Object.assign({ updatedAt: Date.now() }, patch || {})
    })
  } catch (error) {
    console.error('[analysisTask] update failed:', error && error.message)
  }
}

async function fail(db, assetId, error) {
  await touch(db, assetId, {
    status: 'failed',
    error: String(error && error.message || error).slice(0, 300),
    failedAt: Date.now()
  })
}

module.exports = { STATUS, touch, fail }
