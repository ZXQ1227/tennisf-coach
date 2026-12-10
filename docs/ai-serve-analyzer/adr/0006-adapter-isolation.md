# ADR-0006：四个下游 Adapter 默认关闭，仅通过事件解耦

- 状态：Proposed
- 日期：2026-12-10

## 上下文

任务书要求未来预留「个人档案、训练计划、训练指导、个人能力评估」四个下游 Adapter，但本期不得自动写入这些模块。严格禁止：自动更新个人技术画像、自动生成/修改长期训练计划、自动修改个人能力评分、让 Adapter 本期产生真实业务写入。

现状已有画像相关集合 `player_profiles`、`player_profile_state`、`training_recommendations` 与 outbox（`docs/DYNAMIC_PROFILE.md:65-70`），必须保持隔离。

## 决策

1. 定义四个 Adapter 接口：`ProfileAdapter`、`TrainingPlanAdapter`、`CoachingAdapter`、`AbilityAssessmentAdapter`，统一入参为 `AnalysisCompleted.v1` 事件 + 报告摘要。
2. 本期四个 Adapter 均为**空实现或关闭状态**（配置开关默认 `false`），消费者注册但不产生任何 DB 写入。
3. Adapter 只能通过订阅 `AnalysisEvent` 工作，禁止在分析链路中直接调用画像/计划/评分写入函数。
4. 开启任一 Adapter 需要独立 ADR + 负责人授权 + 新增测试，不在本期范围内。
5. 事件协议采用版本号 `AnalysisCompleted.v1`；破坏性变更需升版。

## 后果

- 需要 Adapter 接口定义、开关配置与「未启用」测试断言。
- 事件消费者需幂等（见 ADR-0005），避免重复处理。
- 未来启用时需评估对个人画像一致性的影响（`docs/DYNAMIC_PROFILE.md` 的 ruleVersion/changeSeq 校验）。
