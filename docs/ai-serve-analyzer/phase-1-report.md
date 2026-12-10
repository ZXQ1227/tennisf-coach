# Phase 1 阶段报告 · 视频资产与上传

- 日期：2026-12-10
- 分支：`feature/ai-serve-analyzer`
- 状态：待负责人确认

## 1. 实际修改文件清单

**新增**
- `cloudfunctions/h5VideoAsset/index.js` —— HTTP 云函数：鉴权、限流、action 分发
- `cloudfunctions/h5VideoAsset/core.js` —— 资产模型、校验、幂等、归属隔离、删除级联
- `cloudfunctions/h5VideoAsset/cos-sign.js` —— COS 请求签名 v5（PUT/DELETE）
- `tests/video-asset.test.js` —— 10 项测试
- `docs/ai-serve-analyzer/phase-1-report.md` —— 本报告

**修改**
- `cloudbaserc.json` —— 注册 `h5VideoAsset`（Nodejs18.15 / 30s）
- `cloudfunctions/initCollections/index.js` —— 新增 `video_assets` 集合
- `coach.html`、`h5/coach.html` —— 首页新增「发球视频分析」上传入口（两副本已同步哈希）

未触碰 `main` 上原有的 34 个未提交修改。

## 2. 设计决策

- 遵循 ADR-0003：原始视频进入私有 COS 路径 `serve-videos/{openId}/{assetId}/{filename}`；数据库只存元信息与路径，不公开 URL。
- 遵循 ADR-0004：复用 `ai_tokens` 的 sessionToken → openId 链路、Origin 白名单 `zxq1227.github.io`、限流（视频 20 次/分）。
- 遵循 ADR-0005 前置：`VideoAsset` 包含 `status`（pending/uploaded/deleted）与幂等键 `clientRequestId`。
- 服务端签发 COS 签名 PUT URL（600 秒），浏览器直传对象存储；删除走服务端签名 DELETE。**下载/查看仍需后续阶段的短时效 URL 接口**。
- 严格校验：mp4/mov、≤200MB、≤60s；文件名清理阻断路径穿越；大小与资产记录不符时拒绝确认。
- 删除级联：对象存储文件先删，资产标记 `deleted`，返回关联集合清单供后续阶段清理；不硬删审计记录。
- 无 COS 配置时 `prepareUpload` 返回 503，**不伪造成功**。

## 3. 测试命令和测试结果

```bash
cd /Users/ziqly/tennis-match
node tests/video-asset.test.js
node tools/verify-profile.js
```

结果：
- `video-asset: 10 tests passed`（格式/大小/时长、路径穿越、幂等、归属隔离、确认上传、删除级联、列表脱敏、签名稳定性、H5 脚本语法与入口）
- `PASS: 10 test scripts; 92 JavaScript files; 79 JSON files.`（回归无退化）

## 4. 已知问题

1. **部署前置未完成**：`COS_BUCKET` / `COS_REGION` / `COS_SECRET_ID` / `COS_SECRET_KEY` 需配置；网关需新增路由 `/video` → `h5VideoAsset`；COS 桶需配置 CORS（允许 `Authorization` 头、`PUT`/`DELETE`）。未配置时上传接口返回 503。
2. COS 签名 v5 由原生 `crypto` 实现，单元测试只验证确定性与结构；**上线前必须用真实 COS 桶做一次 PUT/DELETE 冒烟验证**。
3. 上传后 `fileId` 为拼接值，尚未通过 `getTempFileURL` 验证可解析（报告页在 Phase 4 实现）。
4. H5 仅上传入口，尚无报告页；上传完成提示明确说明分析能力后续接入，不展示任何分析结论。
5. `getTempUrls` 现有上限 20，Phase 2 密集抽帧可能需要分批。
6. H5 上传阈值硬编码 200MB/60s，与云函数 `VIDEO_MAX_BYTES` / `VIDEO_MAX_DURATION_SEC` 需保持一致；部署时确认。

## 5. 下一阶段的前置条件

1. 负责人确认 Phase 1 报告；
2. 配置 COS 环境变量与网关路由，完成真实桶 PUT/DELETE 冒烟；
3. 进入 Phase 2（服务端视频预处理）：FFmpeg 容器、粗采样 + 候选区间密集采样、时间戳与证据帧。

**部署/发布不在本阶段执行。**
