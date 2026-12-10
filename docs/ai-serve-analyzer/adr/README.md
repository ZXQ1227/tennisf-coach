# ADR 索引 · AI Serve Analyzer

| 编号 | 标题 | 状态 |
|---|---|---|
| [0001](0001-server-side-execution.md) | 视频处理必须在服务端执行（TCB 云函数 + CloudBase Run FFmpeg） | Proposed |
| [0002](0002-analysis-output-contract.md) | AI 输出采用「结构化报告 + 基于报告的对话」双形态（Both） | Proposed |
| [0003](0003-storage-and-access.md) | 私有云存储 + fileID + 短时效临时 URL，禁止公开视频 URL | Proposed |
| [0004](0004-identity-and-auth.md) | 复用 launch token → sessionToken 身份链路，资产按 openId 归属 | Proposed |
| [0005](0005-async-task-and-events.md) | 异步任务状态机 + 事务 Outbox + 幂等消费 | Proposed |
| [0006](0006-adapter-isolation.md) | 四个下游 Adapter 默认关闭，仅通过事件解耦 | Proposed |
| [0007](0007-capability-and-quality.md) | 能力边界与质量门禁：仅发球分析，置信度以人工标注为准 | Proposed |

所有 ADR 状态为 Proposed，待产品负责人确认后转为 Accepted。
