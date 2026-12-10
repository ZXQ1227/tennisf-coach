# AI Serve Analyzer · 分阶段实施计划

- 状态：待产品负责人确认（Phase 0 审计已完成）
- 日期：2026-12-10
- 依据：`architecture-audit.md` + `adr/`

---

## 0. 总览与硬约束

**流程约束（不可跳过）**

1. 每阶段完成后：运行测试 → 报告结果/已知问题 → 等待负责人确认 → 才进入下一阶段。
2. 实施在独立分支进行（建议 `feature/ai-serve-analyzer`），通过 PR 合入，不直接改 `main`。
3. `main` 当前有未提交修改：禁止 `git checkout --` / `reset --hard` / 覆盖式操作；分支切换前确认工作树状态。
4. 不得在未验证阶段提前实现全部后续功能。
5. 部署/发布为独立确认项，不在编码阶段自动执行。

**范围边界**

- 只做网球发球动作分析，不增加其他动作类型。
- 不输出未经验证的发球速度/旋转量；不伪造三维关节角度/拍面角度。
- 不对不可见动作作确定性结论；允许部分分析、缺失阶段、低置信度。
- 不自动写入个人画像、训练计划、能力评分；四个 Adapter 默认关闭/空实现。
- 原始视频不公开 URL；不把分析逻辑直接写进聊天 Prompt。
- 置信度以人工标注评估为准，不用模型自报值替代。

**复用优先**：TCB 云函数 + HTTP 网关、token/sessionToken 身份链路、事务/幂等/outbox、云存储 fileID + `getTempUrls`、`callDeepSeek`、`profile-read.js` 证据校验、Node 测试框架、报告类 UI。

---

## 阶段总表

| 阶段 | 主题 | 交付物 | 进入下一阶段的条件 |
|---|---|---|---|
| 0 | 仓库审计 | 本文档集 | 负责人确认审计结果 |
| 1 | 视频资产与上传 | 上传 API、校验、受控存储、权限、删除/重试 | 上传/删除/越权测试通过 |
| 2 | 服务端预处理 | FFmpeg 元信息 + 粗采样/密集抽帧、证据帧 | 抽帧时间戳/证据引用测试通过 |
| 3 | 独立分析能力 | `tennis_serve_motion_analysis`、Schema 校验、降级 | Schema/证据/降级测试通过 |
| 4 | 异步任务与报告 | 任务状态机、部分报告、H5 报告页 | 状态流转/部分完成测试通过 |
| 5 | AI 教练追问 | 报告绑定会话、证据约束对话 | 一致性/防编造测试通过 |
| 6 | 事件与 Adapter | `AnalysisCompleted.v1`、Outbox、四个关闭 Adapter | 幂等/无写入断言通过 |
| 7 | 质量与发布 | 人工标注评估、成本、部署/运维/删除文档 | 质量门禁达标 + 负责人批准发布 |

---

## Phase 0 · 仓库审计（已完成）

- 实际修改文件清单（仅新增）：
  - `docs/ai-serve-analyzer/architecture-audit.md`
  - `docs/ai-serve-analyzer/adr/README.md`
  - `docs/ai-serve-analyzer/adr/0001-server-side-execution.md` ~ `0007-capability-and-quality.md`
  - `docs/ai-serve-analyzer/implementation-plan.md`
- 设计决策：见 ADR-0001~0007（全部 Proposed）。
- 测试命令：无（只读审计）。
- 测试结果：确认项目为小程序 + TCB 云函数 + 静态 H5；服务端基础设施可复用，视频分析能力缺口明确。
- 已知问题：见 `architecture-audit.md` 第 6 节（7 项）。
- 下一阶段前置条件：**负责人确认审计结果与 Server 方案**。

---

## Phase 1 · 视频资产与上传

**目标**：实现视频资产创建、上传 API、格式/大小校验、受控对象存储、权限控制、删除与重试。

**范围**
- 新增集合 `video_assets`：`_id`、`openId`、`fileID`、`storageKey`、`status`、`size`、`duration`、`mime`、`sha256`、`createdAt`、`deletedAt`。
- 新增云函数（建议名）：`createVideoAsset`、`uploadVideoToken`（签发直传凭证或上传 URL）、`deleteVideoAsset`、`getVideoAsset`。
- H5：新增上传入口（`input type=file` + 直传），限制 mp4/mov、≤200MB、≤60s（阈值待确认）。
- 权限：所有 API 用 sessionToken → openId 鉴权；仅本人可读写；删除级联标记。

**设计决策**：ADR-0003（私有存储 + 短时效 URL）、ADR-0004（复用身份链路）。

**测试命令**

```bash
cd /Users/ziqly/tennis-match
node tests/video-asset.test.js
node tools/verify-profile.js   # 回归
```

**测试要点**：格式/大小/时长校验；越权访问 403/404；重复上传幂等；删除后不可读；重试不产生重复资产。

**已知问题（预期）**：
- 云存储直传凭证的签发方式需与 TCB 能力对齐，可能需要改用网关中转（待验证）。
- `getTempUrls` 上限 20，帧图批量签发需分批（Phase 2 处理）。

**下一阶段前置条件**：上传/删除/越权测试通过；负责人确认上传阈值与存储策略。

---

## Phase 2 · 服务端视频预处理

**目标**：使用 FFmpeg 提取元信息并抽帧；粗采样 + 候选区间密集采样；保留原始时间戳与证据引用。

**范围**
- 新增 CloudBase Run 容器服务 `serve-frame-extractor`（FFmpeg）；输入 `storageKey` / fileID，输出帧集。
- 新增云函数 `preprocessVideo`：调用容器，落 `frame_sets`、`evidence_frames`。
- 采样策略：粗采样（如 2fps）建立时间轴，候选区间（如抛球/引拍/击球/随挥）密集采样（如 10fps）。
- 每帧记录 `timestampMs`、`frameIndex`、`storageKey`、`evidenceId`。

**设计决策**：ADR-0001（Server 计算层）、ADR-0003（存储引用）。

**测试命令**

```bash
node tests/preprocess.test.js
# 使用 fixtures/ 下短样本视频（需人工准备）
```

**测试要点**：元信息提取正确；时间戳与源视频对齐；粗/密集采样数量符合策略；证据帧可定位；损坏视频/超时降级。

**已知问题（预期）**：
- 需准备样本视频（含发球/非发球）；容器冷启动与超时需实测。
- 候选区间检测规则需结合人工标注迭代。

**下一阶段前置条件**：抽帧时间戳/证据引用测试通过；负责人确认采样策略与容器成本。

---

## Phase 3 · 独立发球分析能力

**目标**：实现 `tennis_serve_motion_analysis`，输出结构化、可追溯、可降级的分析结果。

**范围**
- 新增模块 `cloudfunctions/tennis_serve_motion_analysis/`（或云托管内独立包）：
  - 发球/非发球识别
  - 动作阶段识别（可缺失）
  - 技术观察（带 evidenceRefs + confidence）
  - 问题解释（引用观察）
  - 训练建议（引用解释）
  - 不确定结果降级
- 定义并版本化输出 JSON Schema（如 `serve-analysis.v1.schema.json`）。
- 调用 DeepSeek（复用 `callDeepSeek` 模式），要求 JSON 输出；校验失败重试 1 次后降级为部分报告。
- 严格禁止项写入测试断言（速度/旋转量、精确三维角度、不可见动作确定结论）。

**设计决策**：ADR-0002（结构化输出）、ADR-0007（能力边界与质量门禁）。

**测试命令**

```bash
node tests/serve-analysis.test.js
node tests/analysis-schema.test.js
```

**测试要点**：Schema 校验通过；证据引用均指向真实帧；缺失证据降级为 `uncertainties`；非发球请求被拒绝；禁止字段不存在。

**已知问题（预期）**：
- 模型 JSON 输出稳定性需实测；可能需要 response_format 或后处理。
- 证据引用与文本结论的一致性需要人工抽检。

**下一阶段前置条件**：Schema/证据/降级测试通过；负责人确认报告字段定义。

---

## Phase 4 · 异步任务与结构化报告

**目标**：任务状态持久化、失败重试、部分完成报告、H5 报告页面。

**范围**
- 新增 `analysis_tasks`、`motion_analyses` 集合；状态机见 ADR-0005。
- 新增云函数 `createAnalysisTask`、`getAnalysisStatus`、`getAnalysisReport`、`retryAnalysis`。
- H5：新增报告页（结构化渲染：识别结果、阶段、观察、解释、建议、证据帧缩略图、低置信度标记）。
- 部分完成：未达阶段以「未观察到/分析中」显示，不显示编造结论。

**设计决策**：ADR-0005（状态机 + Outbox）、ADR-0002（报告渲染）。

**测试命令**

```bash
node tests/analysis-task.test.js
node tests/report-page.test.js
node tools/verify-profile.js
```

**测试要点**：状态流转正确；失败重试次数上限；部分报告渲染不崩；缩略图短时效 URL 过期处理；无越权读取。

**已知问题（预期）**：
- H5 路由与网关新路径需同步（现硬编码 `coach.html:516`）。
- 部分完成状态的文案需产品确认。

**下一阶段前置条件**：状态流转/部分完成测试通过；负责人确认报告页设计。

---

## Phase 5 · AI 教练追问

**目标**：分析报告与教练会话绑定；对话以报告与证据为事实依据，不编造，不覆盖原始诊断。

**范围**
- 新增 `coach_conversations`、`coach_messages` 集合；绑定 `analysisId + reportVersion`。
- 扩展 `h5AskCoach`（或新增 `askCoachAboutReport`）：system prompt 注入当前报告 + 证据帧摘要；保留/强化 `:228` 防编造约束。
- 原始 `MotionAnalysis` 只读；对话只追加消息。
- H5 报告页提供「基于本报告追问入口」。

**设计决策**：ADR-0002（Both 输出）、ADR-0004（身份）、ADR-0007（一致性评估）。

**测试命令**

```bash
node tests/coach-report-chat.test.js
node tests/no-fabrication.test.js
```

**测试要点**：会话绑定正确；追问 prompt 含报告/证据；模型被要求不编造时输出「证据不足」；原始报告未被修改；跨用户会话不可访问。

**已知问题（预期）**：
- token 成本随报告增大；需限制注入的报告摘要长度。
- 对话历史持久化后需注意数据删除级联。

**下一阶段前置条件**：一致性/防编造测试通过；负责人确认追问交互。

---

## Phase 6 · 事件协议与 Adapter

**目标**：定义 `AnalysisCompleted.v1`、事务 Outbox、幂等消费协议与四个 Adapter 接口（默认关闭）。

**范围**
- `analysis_events` 集合：eventId 唯一、type、payload、status、attempts、nextAttemptAt、occurredAt。
- 完成分析时同事务写 outbox；消费者幂等去重 + 指数退避（复用 `playerData` 模式）。
- 定义四个 Adapter 接口文件（空实现 + 开关默认 false）：`ProfileAdapter`、`TrainingPlanAdapter`、`CoachingAdapter`、`AbilityAssessmentAdapter`。
- 禁止任何 Adapter 本期产生真实业务写入（测试断言）。

**设计决策**：ADR-0005（Outbox/幂等）、ADR-0006（Adapter 隔离）。

**测试命令**

```bash
node tests/analysis-events.test.js
node tests/adapters-disabled.test.js
```

**测试要点**：事件在事务内写入；重复投递不重复处理；重试退避与上限；四个 Adapter 关闭时零 DB 写入；事件版本化。

**已知问题（预期）**：
- timer 频率与 outbox 扫描成本需评估。
- 未来启用 Adapter 需独立 ADR（不在本期）。

**下一阶段前置条件**：幂等/无写入断言通过；负责人确认事件 Schema。

---

## Phase 7 · 质量与发布验证

**目标**：人工标注集、质量评估、成本评估、部署/配置/运维/删除说明、发布确认。

**范围**
- 建立人工标注集与评估脚本：`tests/quality/`（样本视频 + 标注 JSON）。
- 评估指标：
  - 发球识别准确率
  - 阶段识别准确率
  - 技术观察认可率
  - 低置信度错误断言率
  - 追问一致性
  - 单次分析成本（FFmpeg + AI token + 存储）
- 部署文档：`docs/ai-serve-analyzer/DEPLOYMENT.md`（云函数 + 容器 + 网关路由 + 环境变量 + 限流）。
- 运维文档：监控、日志、重试、失败告警、成本上限。
- 用户数据删除说明：级联删除视频、帧、报告、会话、事件墓碑。
- 发布：独立确认后执行，**不自动发布**。

**测试命令**

```bash
node tools/verify-profile.js
node tests/quality/evaluate.js
```

**测试要点**：全量回归通过；质量门禁达标（阈值待负责人确认）；成本在预算内；删除链路完整。

**已知问题（预期）**：
- 标注集需人工准备，样本量与门槛待确认。
- 质量未达标时不得扩展产品能力（ADR-0007）。

**下一阶段前置条件**：质量门禁达标 + 负责人批准发布 → 才可部署/发布。

---

## 附录 A · 核心 API 语义（落点到云函数）

| 语义 | 建议实现 | 鉴权 |
|---|---|---|
| 创建视频资产 | `createVideoAsset` | sessionToken |
| 创建分析任务 | `createAnalysisTask` | sessionToken + 资产归属 |
| 查询任务状态 | `getAnalysisStatus` | sessionToken + 任务归属 |
| 获取分析报告 | `getAnalysisReport` | sessionToken + 报告归属 |
| 获取/发送教练对话 | `getCoachConversation` / `askCoachAboutReport` | sessionToken + 会话归属 |
| 删除视频及关联数据 | `deleteVideoAsset` | sessionToken + 资产归属 |

实际路由须适配现有 TCB HTTP 网关（`coach.html:516` 的 `/coach` 模式），不得重复创建基础设施。

## 附录 B · 数据模型 → 集合映射

`VideoAsset`→`video_assets`；`FrameSet`→`frame_sets`；`EvidenceFrame`→`evidence_frames`；`MotionAnalysis`→`motion_analyses`；`AnalysisEvent`→`analysis_events`；`CoachConversation`→`coach_conversations`；`CoachMessage`→`coach_messages`。均不写入画像/计划/评分既有集合。

## 附录 C · 阶段交付模板（每阶段必须提供）

1. 实际修改文件清单
2. 设计决策（引用 ADR）
3. 测试命令和测试结果
4. 已知问题
5. 下一阶段的前置条件
