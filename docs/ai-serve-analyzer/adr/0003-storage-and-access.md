# ADR-0003：私有云存储 + fileID + 短时效临时 URL，禁止公开视频 URL

- 状态：Proposed
- 日期：2026-12-10

## 上下文

任务书严格禁止「将原始视频暴露为公开 URL」。现状云存储仅存图片 fileID（`avatarUrl`、`gear.photoFileIds`、`moments.imageUrls`），`getTempUrls` 提供白名单前缀 + 数量上限 20 的 `cloud://` → HTTPS 转换（`getTempUrls/index.js:6-19`），生产代码无 `deleteFile`。

## 决策

1. 原始视频与抽帧图像均存入 TCB 云存储私有路径，数据库只保存 `fileID` / 存储键、大小、时长、格式、校验和、时间戳等元信息。
2. 对外只通过云函数签发**短时效** `getTempFileURL`（建议 ≤10 分钟），且按 openId 鉴权后才能获取；原始视频 URL 不进入任何公开页面或 CDN 公开路径。
3. H5 报告页展示证据帧时，通过后端按次签发临时 URL；不直接拼接 `cloud://` 到前端。
4. 删除视频时级联：对象存储文件 → `FrameSet` / `EvidenceFrame` → `MotionAnalysis` → `CoachConversation` / `CoachMessage` → `AnalysisEvent`（保留审计墓碑，不硬删审计记录）。
5. `getTempUrls` 现有上限 20 需评估；密集抽帧分批签发并记录审计。

## 后果

- 需要新增删除云函数与存储清理逻辑（现有无 `deleteFile` 先例）。
- 临时 URL 过期后前端需重新请求；报告页需处理 401/过期。
- 需要配置存储权限规则与生命周期（待负责人确认）。
