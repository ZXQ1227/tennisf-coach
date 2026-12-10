# AI Serve Analyzer · 架构审计（Phase 0）

- 状态：待产品负责人确认
- 日期：2026-12-10
- 范围：只读审计 `/Users/ziqly/tennis-match`，对应远端 `https://github.com/ZXQ1227/tennisf-coach`
- 本地工作树：`main` 分支存在大量未提交修改，本次审计**未修改、未暂存、未提交任何已有文件**，仅新增 `docs/ai-serve-analyzer/` 文档目录。

---

## 1. 结论摘要

**项目不是「只有静态 H5」。** 现状是：

- 微信小程序（appid `wxddbaf99d932656d5`，`project.config.json:17`）+ 腾讯云开发 TCB 云函数（env `cloud1-d0g1q4d5p6fc28083`，`cloudbaserc.json:2`）；
- `coach.html` 是独立的静态 H5，部署在 GitHub Pages，通过 TCB HTTP 访问网关调用云函数 `h5AskCoach`；
- 已有数据库集合、身份令牌机制、AI 对话、事件 outbox、云存储 fileID 引用。

因此**服务端基础设施存在且应复用**，不需要从零搭建 Server。但**视频分析所需的 Server 能力不存在**：无视频上传、无视频存储、无 FFmpeg 运行时、无结构化 AI 输出校验、无对话持久化、无分析报告页。

关键判断：**Server-side 处理必须落在云端，而不是浏览器。** 现有 TCB 云函数是 Node.js 运行时（默认无 FFmpeg），需要在「云托管容器（CloudBase Run）」中提供 FFmpeg，由云函数负责编排/鉴权/持久化。详见 ADR-0001。

第一原则落地：本期必须先建立「可追溯证据 + 人工标注评测」，再决定是否扩展产品能力；不得先做展示效果。

---

## 2. 现状架构

### 2.1 前端

| 载体 | 位置 | 事实 |
|---|---|---|
| 独立 H5 | `coach.html` 与 `h5/coach.html` 为同一文件（952 行，内联 CSS/JS） | 部署于 GitHub Pages `https://zxq1227.github.io/tennisf-coach/coach.html` |
| 小程序 | `pages/` 14 页、`components/player-avatar-stage` | 无 tabBar（`PROJECT.md:40` 记录 0.3.0 已移除）；`app.js` 初始化 `wx.cloud` |
| 页面路由 | `app.json`（39 行） | 14 个页面，深色 window，位置权限，`lazyCodeLoading` |

H5 通信与身份：

- `COACH_API = https://cloud1-d0g1q4d5p6fc28083-1439672136.ap-shanghai.app.tcloudbase.com/coach`（`coach.html:516`），即 TCB HTTP 网关路由 `/coach` → `h5AskCoach`。
- 入口由小程序云函数 `generateAIToken` 签发 5 分钟一次性 launch token（`generateAIToken/index.js:11-29`），H5 `window.onload` 读 `?t=` 并用 `history.replaceState` 清除（`coach.html:752-761`）。
- `bootstrap` 兑换为 1 小时 `sessionToken`（`coach.html:777-780`），后续 `chat` 用 `Authorization: Bearer`（`coach.html:908-916`）。
- 小程序侧入口：`pages/profile/profile.js:905-933`、`pages/training-summary/training-summary.js:106-142` —— 复制 URL 到剪贴板，外部浏览器打开；无 web-view 内嵌。
- `h5AskCoach` 校验 Origin 白名单 `zxq1227.github.io`（`:11,299`）和 10 次/分钟限流（`:100-127`）。

可复用 UI：

- `coach.html` 三视图切换 `showView`（`:696-704`）：`homeView`(266) / `chatView`(453) / `lessonsView`(477)；视频卡片列表 `renderVList`(582-616)；推荐卡 `renderLessonStrip`(674-694)；播放弹层 `openPlayer`(736-746，B站 iframe)。
- 报告类页面：`pages/game-report/`（胜负、MVP、失分归因）、`pages/training-summary/`、`pages/training-records/`（月历/日球报）。
- 图表：Canvas 2D 雷达图 `pages/pub-profile/pub-profile.js:222`、`pages/profile/profile.js:411`。

缺口：**无视频选择/上传控件、无结构化分析报告页、H5 无上传 UI、无 tabBar 挂载点**。

### 2.2 后端（云函数）

`cloudbaserc.json:4-30` 列出 24 个云函数。与本项目相关的：

| 函数 | 职责 | 位置 |
|---|---|---|
| `h5AskCoach` | H5 AI 教练对话（HTTP 网关） | `cloudfunctions/h5AskCoach/index.js` |
| `generateAIToken` | 一次性 launch token | `cloudfunctions/generateAIToken/index.js` |
| `getPlayer` / `playerData` / `savePlayer` | 玩家数据、动态档案 outbox | `cloudfunctions/*` |
| `getTrainingTips` | 另一路 DeepSeek 训练建议 | `cloudfunctions/getTrainingTips/index.js:9-46` |
| `getTempUrls` | `cloud://` fileID → 临时 HTTPS URL（≤20，白名单前缀） | `cloudfunctions/getTempUrls/index.js:6-19` |
| `initCollections` | 建集合 + 管理员白名单 | `cloudfunctions/initCollections/index.js:13` |
| `ingestWorkout` | 写 `workout_events`（无消费者） | `cloudfunctions/ingestWorkout/index.js:231-240` |
| `playerData` | 5 分钟 timer + `profile_update_jobs` outbox | `cloudbaserc.json:28-29` |

缺口：**无 upload/媒体/视频/抽帧/分析云函数**；`tools/archived-cloudfunctions/` 下 `askCoach` 等为未部署存档。

### 2.3 数据库

集合（`initCollections/index.js:13`，`playerData/index.js:12`）：
`players`(_id=openId)、`invitations`、`health_sync_tokens`、`workouts`、`workout_events`、`memories`、`training_sessions`、`match_results`、`player_profiles`、`player_profile_state`、`profile_update_jobs`、`training_recommendations`；代码另用 `ai_tokens`、`rateLimits`、`posts`、`pointEvents`、`moments`。

已有约定（可直接复用）：

- 时间戳：`Date.now()` 毫秒 + `db.serverDate()`（`saveGear/index.js:62`）；展示 UTC+8（`h5AskCoach:191`）。
- 事务：`h5AskCoach:106`、`playerData:67/104`、`saveGear:94`。
- 幂等：`digest + revision`（`playerData:102-118`）、`changeSeq`（`:67-86`）、token `used + exp`（`h5AskCoach:58-64`）、`workoutId` 去重（`ingestWorkout:220-228`）。
- Outbox 先例：`profile_update_jobs`（status pending/applied/failed、attempts、nextAttemptAt 指数退避、上限 5，`playerData/index.js:168-189`）。

缺口：无视频资产、帧集、分析报告、教练会话、分析事件的集合与 Schema。

### 2.4 文件存储

- 现有上传均为图片：`wx.chooseMedia(mediaType:['image'])` → `wx.cloud.uploadFile`，fileID 存于 `avatarUrl`、`gear.photoFileIds`、`moments.imageUrls`（`pages/login/login.js:68,102`、`pages/setup/setup.js:223`、`pages/gear/gear.js:615-640`、`pages/tennis-mode/tennis-mode.js:1751-1774`）。
- `getTempUrls` 校验 `cloud://cloud1-d0g1q4d5p6fc28083.` 前缀 + 数量上限 20（`getTempUrls/index.js:6-16`）。
- 生产代码无 `deleteFile`。
- 缺口：**无视频存储、无私有文件访问控制、无删除链路、无抽帧结果存储**。

### 2.5 AI 教练对话

- `h5AskCoach:249-294` 用原生 `https` 直连 `api.deepseek.com/chat/completions`，model `deepseek-chat`，temperature 0.5，max_tokens 600，超时 25s，**无重试**；key 取 `process.env.DEEPSEEK_API_KEY`。
- `buildSystemPrompt`（`:198-236`）注入：球员档案 JSON、动态档案摘要 `pointSummary`（含样本数/协议/缺失状态）、装备与近 14 天身体打卡。
- `readEvidence`（`profile-read.js:5-16`）按 openId 哈希读 `player_profiles` + `player_profile_state`，校验 `ruleVersion === 'evidence-v1'`、`appliedChangeSeq === changeSeq`、`validUntil > now`，否则返回 null。
- 已有防编造约束：`:228`「不伪造传感器、视频或比赛数据；证据不足时明确说明需要观察或记录什么」；`:214`「只引用有数据来源的指标……不诊断具体动作错误」。
- 缺口：**无结构化输出/Schema 校验、对话历史仅存 H5 内存**（`coach.html:518/905/929`），不落库；无「报告绑定会话」概念。

### 2.6 身份与鉴权

- 小程序：`cloud.getWXContext().OPENID`（`generateAIToken:8`）。
- H5：launch token（5 分钟一次性）→ sessionToken（1 小时，doc key `session_` + sha256，`h5AskCoach:58-84`）→ Bearer（`:47-52`）。
- unionId 仅记录（`generateAIToken:21`），未校验。
- 缺口：H5 会话与「视频资产/报告」尚无所有权绑定；需要把 `sessionToken → openId` 复用到新 API。

### 2.7 部署与运维

- `cloudbaserc.json:2-3`：envId + functionRoot；超时多为 20s，`h5AskCoach` 60s，`playerData` 60s + timer，`ingestWorkout` Event。
- HTTP 访问服务不在版本库配置中，网关地址硬编码在 `coach.html:516`。
- `docs/SERVICE_RECOVERY.md` 记录过 `FUNCTION_NOT_FOUND` 故障与恢复。
- 缺口：无 FFmpeg 运行时、无对象存储生命周期/删除策略、无部署脚本化的新路由。

### 2.8 测试约定

- 10 个 `tests/*.test.js` + `tests/helpers/fake-cloud.js`；无根 `package.json`、无小程序测试框架。
- Node 内置 `assert` + 自研 `test()`（`tests/p0-features.test.js:15-20`）；运行 `node tests/xxx.test.js`。
- 聚合入口 `tools/verify-profile.js:6-17` 顺序跑 10 个脚本并做 `--check` / JSON 解析。
- 可复用：`vm.createContext` + `createRequire` 加载页面、`global.wx` 模拟（`tests/records-report.test.js:11-30`）、fake db（`fake-cloud.js:24-61`）、离线重试与证据不足断言。

---

## 3. 可复用基础设施清单（优先复用，不重复建设）

1. **TCB 云函数运行时 + HTTP 网关**：`h5AskCoach` 的鉴权、限流、Origin 白名单、HTTP reply 格式（`{statusCode, headers, body}`，`:34-36`）。
2. **一次性 token → sessionToken 身份链路**：`generateAIToken` + `ai_tokens` 集合 + `session_` 文档。
3. **数据库事务与幂等模式**：`digest/revision`、`changeSeq`、`used/exp`、指数退避 outbox。
4. **事件 outbox 雏形**：`profile_update_jobs` 的状态机 + 5 分钟 timer（`playerData`）。
5. **云存储 fileID + `getTempUrls`**：私有对象 + 受控临时 URL（白名单前缀、批量上限）。
6. **AI 调用封装**：`callDeepSeek`（原生 https、超时、无编造 prompt 约束）。
7. **证据读取抽象**：`profile-read.js` 的「证据有效性校验」（ruleVersion/appliedChangeSeq/validUntil）。
8. **测试框架**：Node `assert` + fake-cloud + 顺序验证脚本。
9. **报告类 UI**：`game-report`、`training-summary` 的卡片/进度条样式；Canvas 雷达图。

---

## 4. Server 处理方案（必须明确，不能伪装成浏览器方案）

现有 H5 在 GitHub Pages 上是**静态站点**，浏览器端不适合也不允许承载视频抽帧与 AI 分析。方案如下：

- **编排层**：复用 TCB 云函数（Node.js 18/16），新增 VideoAsset / AnalysisTask / Report / Coach 会话相关函数，负责鉴权、参数校验、DB 持久化、调用下游。
- **计算层**：新增 **CloudBase 云托管容器（CloudBase Run）** 服务，镜像内置 FFmpeg，负责视频预检、元信息提取、粗采样 + 候选区间密集抽帧，输出帧集与时间戳证据。云函数通过内网/签名调用该服务。
  - 理由：TCB 普通云函数默认无 FFmpeg 二进制、执行时长与包体受限；视频处理属于长任务，需独立运行时。详见 ADR-0001。
- **存储层**：TCB 云存储私有 bucket，数据库只存 fileID / 存储键与元信息；对外通过短时效 `getTempFileURL` 暴露帧图，**不公开原始视频 URL**。详见 ADR-0003。
- **异步层**：`AnalysisTask` 状态机 + `AnalysisEvent` outbox + timer/事件触发；报告支持部分完成。详见 ADR-0005。
- **AI 层**：独立能力模块 `tennis_serve_motion_analysis`，输出结构化 JSON，经 Schema 校验后落库； coaches 追问以报告与证据帧为事实依据。详见 ADR-0002 / ADR-0007。

---

## 5. 数据模型落点建议（本期新增集合，不写入既有画像集合）

| 模型 | 建议集合 | 说明 |
|---|---|---|
| `VideoAsset` | `video_assets` | openId、fileID、状态、大小/时长/格式、创建时间、删除标记 |
| `FrameSet` | `frame_sets` | assetId、采样策略、帧列表引用、版本 |
| `EvidenceFrame` | `evidence_frames` | frameId、时间戳、证据引用、关联 observation |
| `MotionAnalysis` | `motion_analyses` | taskId、assetId、schemaVersion、结构化报告、置信度、降级状态 |
| `AnalysisEvent` | `analysis_events` | outbox：type `AnalysisCompleted.v1`、payload、status、attempts |
| `CoachConversation` | `coach_conversations` | 绑定 analysisId / reportVersion、owner |
| `CoachMessage` | `coach_messages` | conversationId、role、content、证据引用、时间 |

铁律：本期**不写** `player_profiles`、`player_profile_state`、`training_recommendations`、`workouts` 等画像/计划/评分集合；四个 Adapter 默认关闭或空实现。

---

## 6. 风险与已知问题

1. `main` 有大量未提交修改 —— 实施必须在独立分支进行，禁止 `git checkout --` / `reset --hard` / 覆盖。
2. FFmpeg 运行时是新增依赖，需要镜像与部署验证；本期不得在浏览器用 ffmpeg.wasm 冒充 Server 方案。
3. `DEEPSEEK_API_KEY` 通过环境变量，需确认云托管容器可读取或统一注入。
4. HTTP 网关地址硬编码在 `coach.html:516`，新增路由需同步维护，建议集中配置（后续阶段处理）。
5. `getTempUrls` 上限 20，密集抽帧可能产生更多帧，需分页或提高上限（带审计）。
6. 模型自报置信度不可作为真实准确率，必须建立人工标注集（ADR-0007）。
7. 原始视频不得公开 URL；删除需级联清理资产、帧、报告、会话与对象存储文件。

---

## 7. 待产品负责人确认的问题

1. 是否确认采用「TCB 云函数编排 + CloudBase Run（FFmpeg 容器）计算 + TCB 云存储」的 Server 方案？
2. 视频大小/时长上限、允许格式（建议 mp4/mov，≤200MB，≤60s）是否确认？
3. FFmpeg 容器与 DeepSeek 调用的成本预算与限流阈值？
4. 人工标注集由谁提供、样本量与验收门槛？
5. H5 上传入口挂在哪里（独立页 / 首页新增入口）？小程序是否也需要入口？
6. 是否允许在云存储上新增生命周期规则与删除策略？

---

## 8. Phase 0 验收状态

- [x] 完成只读审计，未修改既有文件
- [x] 输出 `architecture-audit.md`
- [x] 输出 `adr/` 决策记录
- [x] 输出 `implementation-plan.md`
- [ ] 产品负责人确认审计结果（阻塞进入 Phase 1）
