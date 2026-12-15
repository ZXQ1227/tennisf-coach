# Phase 4 阶段报告 · 异步任务状态机、部分完成报告页、短时效帧 URL、删除级联

- 日期：2026-12-10
- 分支：`feature/ai-serve-analyzer`
- 状态：待负责人确认；**未部署、未对真实视频完成端到端验证**

## 1. 实际修改文件清单

**新增**
- `cloudfunctions/h5VideoAsset/task.js`（并复制到 `preprocessVideo/`、`tennisServeMotionAnalysis/`）—— 任务状态写入助手
- `tests/analysis-task.test.js` —— 8 项测试
- `docs/ai-serve-analyzer/phase-4-report.md` —— 本报告

**修改**
- `cloudfunctions/h5VideoAsset/core.js` —— 创建资产时建任务；确认上传流转 `uploaded`；`deleteAsset` 级联清理全部关联集合
- `cloudfunctions/preprocessVideo/index.js` —— 写入 `preprocessing` / `preprocessed` / `failed`
- `cloudfunctions/tennisServeMotionAnalysis/index.js` —— 新增 `getTask` / `retryTask` / `getFrameUrls`；写入 `analyzing` / `completed` / `partial`
- `cloudfunctions/initCollections/index.js` —— 新增 `analysis_tasks`
- `cloudbaserc.json` —— 无新增函数（复用现有三个）
- `coach.html` / `h5/coach.html` —— 新增 `reportView` 结构化报告页、上传后「查看分析报告」入口、轮询与证据帧缩略图、失败重试（两副本同步）
- `docs/ai-serve-analyzer/DEPLOYMENT.md` —— 任务集合索引、任务/帧 URL 冒烟、回归命令、删除级联现状

## 2. 设计决策

- `analysis_tasks` 一资产一任务（`_id = assetId`）：`created → uploaded → preprocessing → preprocessed → analyzing → completed | partial | failed`。任务写入失败只记日志，不阻断主流程。
- 部分完成报告：`report.status=partial` 时任务为 `partial`，页面显示「部分完成（证据不足）」，不把缺失阶段画成结论。
- `getFrameUrls` 只签发已知证据帧，单次 ≤20 条、600 秒时效；报告页只拿短时效 URL，不接触原始视频或公有链接。
- `retryTask` 仅允许 `failed/partial`：清除旧 `motion_analyses`、重置 `preprocessStatus`，回到 `uploaded` 后由页面重新走预处理与分析。
- 删除级联：COS 对象删除后清理帧集、证据帧、报告、任务，并列出未来会话/事件集合；保留 `video_assets` 删除墓碑用于审计。
- H5 报告页按「概览 → 阶段 → 观察 → 解释 → 建议 → 不确定项 → 证据帧」渲染，所有文本经 `esc()`；证据缩略图来自服务端短时效签名。

## 3. 测试命令和测试结果

```bash
cd /Users/ziqly/tennis-match
node tests/analysis-task.test.js    # 8 项
node tests/video-asset.test.js      # 10 项
node tests/preprocess.test.js       # 10 项
node tests/serve-analysis.test.js   # 9 项
node tools/verify-profile.js
```

结果：
- `analysis-task: 8 tests passed`
- `video-asset: 10`、`preprocess: 10`、`serve-analysis: 9`
- `PASS: 10 test scripts; 109 JavaScript files; 80 JSON files.`

覆盖：任务创建与流转、状态一致性、轮询与归属隔离、帧 URL 上限与时效、重试重置、删除级联、H5 报告页语法与入口。

## 4. 已知问题

1. **未部署、未端到端验证**：页面轮询链路用注入测试覆盖；真实 COS + 容器 + 视觉模型的端到端尚未跑通。
2. H5 轮询上限 80 次 ×1.5s ≈ 2 分钟；超过则提示超时，可点重试。真实长任务需根据实测调整。
3. `getFrameUrls` 每次最多 20 条；证据帧超过 20 时页面只展示前 20 条缩略图（不影响报告文本）。
4. `retryTask` 会清除旧报告，但保留任务墓碑；重复重试需观察是否有僵尸帧集（下一次预处理会以同一 `assetId + strategyVersion` 复用旧帧集，可能跳过新抽帧）。
5. 删除级联对 `coach_conversations`/`coach_messages`/`analysis_events` 只做扫描清理；这些集合在 Phase 5/6 才产生数据。
6. H5 上传入口与报告页只在 `coach.html`（及同步副本），小程序端无入口。
7. 短时效 URL 过期后需重新打开报告；页面只显示「链接已过期」提示。

## 5. 下一阶段的前置条件

1. 负责人确认 Phase 4 报告；
2. 部署并按 `DEPLOYMENT.md` 完成上传→抽帧→分析→报告页的真实样本冒烟；
3. 进入 Phase 5：教练追问绑定报告（不得编造、不得覆盖原始诊断、对话持久化）。

**部署/发布仍不在本阶段执行。**
