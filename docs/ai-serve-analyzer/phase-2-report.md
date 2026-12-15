# Phase 2 阶段报告 · 服务端视频预处理

- 日期：2026-12-10
- 分支：`feature/ai-serve-analyzer`
- 状态：待负责人确认；**未部署、未做真实视频抽帧验证**

## 1. 实际修改文件清单

**新增**
- `services/frame-extractor/{Dockerfile,package.json,index.js,plan.js,cos-sign.js}` —— CloudBase Run 容器：FFprobe 元信息、粗采样、基于帧间差（YDIF）的候选区间密集抽帧、帧图私有 COS 上传
- `cloudfunctions/preprocessVideo/{index.js,core.js,cos-sign.js}` —— 编排云函数：鉴权/限流、签名视频 GET URL、调用容器、落库帧集与证据帧、失败降级
- `tests/preprocess.test.js` —— 10 项测试
- `docs/ai-serve-analyzer/phase-2-report.md` —— 本报告

**修改**
- `cloudbaserc.json` —— 注册 `preprocessVideo`（60s）
- `cloudfunctions/initCollections/index.js` —— 新增 `frame_sets`、`evidence_frames`
- `docs/ai-serve-analyzer/DEPLOYMENT.md` —— 补充容器构建/部署与 `FRAME_EXTRACTOR_URL`

## 2. 设计决策

- 遵循 ADR-0001：FFmpeg 在 CloudBase Run 容器执行，云函数只编排，不用浏览器/wasm。
- 采样策略 `coarse2-dense10-v1`：粗采样 2fps 建立时间轴；用 FFmpeg `signalstats.YDIF` 找帧间差峰值作为**运动候选区间**（±0.6s），再以 10fps 密集抽帧。候选区间来自视频证据，不是预设动作剧本。
- 每帧保留 `timestampMs`、`frameIndex`、`source`、`storageKey`、`evidenceId`（资产+时间戳+来源的哈希），可回指时间戳与存储对象；不生成任何动作语义。
- 严格禁止项在落库前拦截：结果 JSON 若含 `serveSpeed/spinRate/jointAngle/racketAngle` 等字段直接拒绝并标记失败（ADR-0007）。
- 失败降级：容器不可用/结果非法时资产标记 `preprocessStatus=failed`，返回 502，**不写入任何伪造帧**。
- 幂等：同一 `assetId + strategyVersion` 已有 `frame_sets` 时直接复用，不重复抽帧。
- 归属隔离：`getFrameSet` 仅返回本人资产；返回体不含任何 URL，只有存储键与时间戳。

## 3. 测试命令和测试结果

```bash
cd /Users/ziqly/tennis-match
node tests/preprocess.test.js       # 10 项
node tests/video-asset.test.js      # Phase 1 回归 10 项
node tools/verify-profile.js        # 全量回归
```

结果：
- `preprocess: 10 tests passed`
- `video-asset: 10 tests passed`
- `PASS: 10 test scripts; 99 JavaScript files; 80 JSON files.`

覆盖：probe 解析不编造、粗采样、YDIF 峰值检测与低运动降级、密集时间戳去重/上限、证据 ID 可复现、路径穿越防御、落库与幂等、归属隔离与 URL 不外泄、失败不落库、禁止字段拦截。

## 4. 已知问题

1. **本机无 ffmpeg/ffprobe**，且容器未部署：所有抽帧测试使用注入的假提取器与纯函数，**尚未对真实视频跑过 FFmpeg**。部署后必须按 `DEPLOYMENT.md` 做真实样本冒烟。
2. 容器下载视频时用服务端签发的 GET URL + Authorization；`downloadVideo` 的重定向仅跟随 3 次，需确认 COS 签名 URL 不跨域重定向。
3. YDIF 阈值（`minYdif=3`）与候选窗口来自经验值，需用人工标注集校准；低运动视频会返回 0 个密集区间，这是允许的降级。
4. 帧图逐张签名 PUT 上传，240 帧上限；密集区间过多时受 `maxFrames` 截断，可能丢失候选区间末段。
5. `evidence_frames` 逐条写入，未做批量优化；大帧集耗时需实测。
6. 尚未实现帧图短时效查看 URL（`getFrameSet` 只返回 storageKey），报告页 Phase 4 再接。
7. 删除视频的级联（Phase 1 `deleteAsset` 返回清单）目前只在视频资产层标记；`frame_sets`/`evidence_frames` 的清理需在 Phase 4 一并补齐。

## 5. 下一阶段的前置条件

1. 负责人确认 Phase 2 报告；
2. 部署容器并配置 `FRAME_EXTRACTOR_URL`，用真实发球/非发球样本验证抽帧时间戳与证据引用；
3. 进入 Phase 3：独立能力 `tennis_serve_motion_analysis`，Schema 校验与不确定降级。

**部署/发布仍不在本阶段执行。**
