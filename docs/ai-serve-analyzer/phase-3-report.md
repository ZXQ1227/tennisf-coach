# Phase 3 阶段报告 · 独立发球分析能力 + Schema 校验

- 日期：2026-12-10
- 分支：`feature/ai-serve-analyzer`
- 状态：待负责人确认；**未配置视觉模型、未部署、未对真实视频产出结论**

## 1. 实际修改文件清单

**新增**
- `cloudfunctions/tennisServeMotionAnalysis/{index.js,schema.js,degrade.js,prompt.js,cos-sign.js}` —— 独立分析能力 `tennis_serve_motion_analysis`
- `tests/serve-analysis.test.js` —— 9 项测试
- `docs/ai-serve-analyzer/phase-3-report.md` —— 本报告

**修改**
- `cloudbaserc.json` —— 注册 `tennisServeMotionAnalysis`（60s）
- `cloudfunctions/initCollections/index.js` —— 新增 `motion_analyses`
- `docs/ai-serve-analyzer/DEPLOYMENT.md` —— 分析模型环境变量、`/analyze` 路由、分析冒烟与回归命令

## 2. 设计决策

- 能力独立封装为 `tennis_serve_motion_analysis`，不写进聊天 Prompt（ADR-0007）。
- 输出固定 `serve-analysis.v1` Schema：识别（isServe + 置信度）、阶段、技术观察、问题解释、训练建议、不确定项、证据摘要、状态。
- 证据链强约束：每条观察/阶段必须引用**本次帧集真实存在的 evidenceId**；解释必须引用观察；建议必须引用解释。引用失效则整份报告判为 Schema 不通过并降级。
- 严格禁止项：速度/旋转/角度数值结论在文本与字段名两层拦截；命中即整份报告降级为无结论部分报告。
- 允许降级：低置信度（<0.5）条目移入 `uncertainties`；非发球视频清空全部动作结论；无证据帧时返回 502 拒绝生成；模型调用失败时只落“调用失败”的不确定项。
- 模型只见服务端读取证据帧后生成的 base64 图，不见原始视频 URL；最多 24 帧（可配）。
- 报告以 `analysisId` 落库 `motion_analyses`，绑定 `assetId + frameSetId + schemaVersion + openId`，重复分析复用缓存。
- 遵循 ADR-0002：本报告是只读事实来源，后续教练追问不得覆盖它。

## 3. 测试命令和测试结果

```bash
cd /Users/ziqly/tennis-match
node tests/serve-analysis.test.js   # 9 项
node tests/video-asset.test.js      # 10 项
node tests/preprocess.test.js       # 10 项
node tools/verify-profile.js        # 全量回归
```

结果：
- `serve-analysis: 9 tests passed`
- `video-asset: 10 tests passed`、`preprocess: 10 tests passed`
- `PASS: 10 test scripts; 105 JavaScript files; 80 JSON files.`

覆盖：Schema 接受/拒绝、无效证据与数值结论拦截、Schema 失败降级、低置信移入不确定、非发球清空结论、引用链收敛、提示词与帧选择、落库与幂等、归属隔离、模型非法输出降级、无帧拒绝。

## 4. 已知问题

1. **未配置视觉模型**：没有 `ANALYSIS_API_URL/KEY/MODEL` 时，`analyze` 只落“模型调用失败”的部分报告。测试使用注入的假模型，**未对真实视频产出过任何结论**。
2. DeepSeek `deepseek-chat` 无视觉能力；必须换成支持 `image_url` 的兼容端点（见 `DEPLOYMENT.md`），否则会稳定降级。
3. 24 帧 base64 送入模型，token/流量成本需实测；大帧可能被服务端跳过并记入不确定项。
4. Schema 校验失败时整份报告丢弃（严格策略），不逐条清洗；可能牺牲部分可用结论，换取「不编造」。
5. `stages` 的阶段语义（准备/抛球/引拍/击球/随挥）由模型给出，尚无人工标注校准，置信度不代表真实准确率（ADR-0007）。
6. 报告页（Phase 4）尚未渲染；教练追问（Phase 5）尚未绑定报告。
7. 删除视频仍未级联删除 `motion_analyses`，Phase 4 补齐。

## 5. 下一阶段的前置条件

1. 负责人确认 Phase 3 报告；
2. 配置视觉模型端点与 `/analyze` 路由，用真实发球/非发球样本验证 Schema 通过率与证据引用正确性；
3. 进入 Phase 4：异步任务状态机、部分完成报告、H5 结构化报告页，并补齐删除级联。

**部署/发布仍不在本阶段执行。**
