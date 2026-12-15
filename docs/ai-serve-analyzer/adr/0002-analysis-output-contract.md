# ADR-0002：AI 输出采用「结构化报告 + 基于报告的对话」双形态（Both）

- 状态：Proposed
- 日期：2026-12-10

## 上下文

产品决策要求 AI 输出 Both：生成结构化诊断报告，并允许用户基于本次报告继续与 AI 教练对话。

现状 `h5AskCoach` 只返回自由文本（`callDeepSeek` 解析 `choices[0].message.content`，`:281-286`），无结构化输出、无 Schema 校验、无报告概念；对话历史仅存 H5 内存（`coach.html:518/905/929`）。

## 决策

1. 新增独立能力 `tennis_serve_motion_analysis`，其产出为**结构化报告**（JSON），字段至少包含：
   - `schemaVersion`
   - `isServe`（发球/非发球识别）
   - `stages`（动作阶段识别，可部分缺失）
   - `observations`（技术观察，每条带 evidenceRefs、confidence）
   - `explanations`（问题解释，引用 observations）
   - `suggestions`（训练建议，引用 explanations）
   - `uncertainties`（不确定/缺失项）
2. 报告落库 `MotionAnalysis`，通过 Schema 校验（失败则降级，不允许输出未校验结论）。
3. 教练追问复用 `h5AskCoach` 的调用链路，但 `CoachConversation` 必须绑定 `analysisId + reportVersion`；system prompt 注入**当前报告与证据帧摘要**，并保留现有防编造约束（`h5AskCoach:228`）。
4. 对话不得静默覆盖原始诊断：原始 `MotionAnalysis` 为只读事实来源，对话只追加 `CoachMessage`。

## 备选方案

- 只输出文本报告：拒绝，不满足 Both 决策，且不可追溯。
- 把分析逻辑直接写进聊天 Prompt：严格禁止（任务书明令），拒绝。

## 后果

- 需要定义并版本化报告 JSON Schema，以及 Schema 校验测试。
- H5 需要新增结构化报告页；对话页需要显示「基于报告」上下文。
- 每次追问需读取报告与证据帧，增加 DB 读取与 token 成本。
