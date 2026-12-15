# ADR-0005：异步任务状态机 + 事务 Outbox + 幂等消费

- 状态：Proposed
- 日期：2026-12-10

## 上下文

视频上传→预检→抽帧→AI 分析是长任务，不能同步等待。现状已有可复用先例：`profile_update_jobs` 作为 outbox（status pending/applied/failed、attempts、nextAttemptAt 指数退避、上限 5，`playerData/index.js:168-189`）与 `playerData` 5 分钟 timer（`cloudbaserc.json:28-29`）；`ingestWorkout` 写 `workout_events` 但无消费者（`ingestWorkout/index.js:231-240`）。

## 决策

1. 新增 `AnalysisTask` 状态机：`created → uploaded → preprocessing → analyzing → partial → completed | failed`；每次跃迁持久化时间戳与原因。
2. `MotionAnalysis` 允许**部分完成报告**：未完成阶段以 `uncertainties` / 缺失状态标记，不编造结论。
3. 完成时在同事务内写 `AnalysisEvent` outbox：`type = AnalysisCompleted.v1`，含 `eventId`（幂等键）、`analysisId`、`assetId`、`openId`、`schemaVersion`、`occurredAt`。
4. 消费者必须幂等：以 `eventId` 去重；失败按指数退避重试，`attempts` 上限 5，超出进 `failed` 并告警。
5. 定时任务复用 `playerData` timer 模式或新增独立 timer，按环境配置。

## 后果

- 需要新增 `analysis_tasks`、`analysis_events` 集合与索引（eventId 唯一）。
- 需要任务超时/重试/取消策略与测试。
- 部分完成报告要求 H5 页面能渲染「缺失/低置信度」状态。
