# AI Serve Analyzer · 部署与配置说明（Phase 1）

- 适用版本：`feature/ai-serve-analyzer`（Phase 0 + Phase 1）
- 环境：TCB env `cloud1-d0g1q4d5p6fc28083`
- 状态：配置步骤待负责人执行；本文不触发部署

---

## 1. 前置条件

1. 已安装并登录腾讯云开发 CLI：`npm i -g @cloudbase/cli`，`tcb login`。
2. 拥有该环境的云函数部署权限与云存储/数据库管理权限。
3. 已准备专用 COS 子账号密钥（见 §3），不要使用主账号密钥。
4. 已有可用的 H5 sessionToken（由小程序 `generateAIToken` 签发后经 `/coach` bootstrap 兑换）。

---

## 2. 云函数部署

```bash
cd /Users/ziqly/tennis-match
tcb fn deploy h5VideoAsset --env cloud1-d0g1q4d5p6fc28083
tcb fn deploy preprocessVideo --env cloud1-d0g1q4d5p6fc28083
tcb fn deploy tennisServeMotionAnalysis --env cloud1-d0g1q4d5p6fc28083
tcb fn deploy initCollections --env cloud1-d0g1q4d5p6fc28083
```

`cloudbaserc.json` 已注册 `h5VideoAsset`（30s）、`preprocessVideo`（60s）、`tennisServeMotionAnalysis`（60s）。部署后在云开发控制台确认函数状态为「正常」。

### 数据库集合

`initCollections` 已加入 `video_assets`、`frame_sets`、`evidence_frames`、`motion_analyses`、`analysis_tasks`。以管理员 OPENID 调用一次：

```bash
tcb fn invoke initCollections --env cloud1-d0g1q4d5p6fc28083
```

建议索引：
- `video_assets`：`openId` + `createdAt`（desc）列表查询；`openId` + `clientRequestId` 幂等去重
- `frame_sets`：`assetId` + `openId` + `strategyVersion` 幂等复用
- `evidence_frames`：`frameSetId` + `timestampMs` 证据定位
- `motion_analyses`：`openId` + `assetId` + `frameSetId` 报告复用
- `analysis_tasks`：`_id = assetId` 一资产一任务；`openId` + `status` 供状态轮询

---

## 2.1 FFmpeg 抽帧容器（CloudBase Run）

镜像目录：`services/frame-extractor/`（Node 18 + apt ffmpeg）。

```bash
cd /Users/ziqly/tennis-match/services/frame-extractor
docker build -t tennisf-frame-extractor:v1 .
# 按云托管控制台指引推送镜像并创建服务，端口 8080
```

容器环境变量：`PORT=8080`、`COS_BUCKET`、`COS_REGION`、`COS_SECRET_ID`、`COS_SECRET_KEY`（与云函数同桶同前缀权限）。容器只接收服务端签发的视频 GET URL + Authorization，不直接读取私有桶凭据以外的资源。

云函数 `preprocessVideo` 环境变量：

| 变量 | 示例 | 说明 |
|---|---|---|
| `FRAME_EXTRACTOR_URL` | `http://<云托管服务>/extract` | 容器服务地址；未配置时 `startPreprocess` 返回 503 |
| `COS_BUCKET/REGION/SECRET_ID/SECRET_KEY` | 同上 | 与上传函数一致 |

云函数 `tennisServeMotionAnalysis` 环境变量（Phase 3）：

| 变量 | 示例 | 说明 |
|---|---|---|
| `ANALYSIS_API_URL` | `https://<兼容 OpenAI 的视觉模型>/chat/completions` | 必须支持 `image_url` 与 JSON 输出；未配置时 `analyze` 返回降级报告 |
| `ANALYSIS_API_KEY` | — | 模型密钥 |
| `ANALYSIS_MODEL` | `gpt-4o` 或等价视觉模型 | 不得使用无视觉能力的纯文本模型 |
| `MAX_ANALYSIS_FRAMES` | `24` | 单次送入模型的证据帧上限（1–60） |
| `COS_BUCKET/REGION/SECRET_ID/SECRET_KEY` | 同上 | 服务端读取证据帧并转 base64，不向模型暴露私有 URL |

模型只见证据帧 base64，不见原始视频 URL；仍需确认第三方模型服务的数据处理合规性。

容器验证（部署后必须做）：

```bash
curl -X POST 'http://<容器>/extract' -H 'Content-Type: application/json' \
  -d '{"assetId":"<32hex>","videoUrl":"<服务端签发的GET URL>","videoAuthorization":"<签名>","keyPrefix":"serve-videos/<openId>/<assetId>","strategy":{"coarseFps":2,"denseFps":10,"peakWindowSec":0.6,"maxPeaks":3,"minYdif":3,"maxFrames":240,"strategyVersion":"coarse2-dense10-v1"}}'
```

预期返回 `ok:true`、`probe.durationSec`、`frames[]`（含 `evidenceId/timestampMs/storageKey`）。**未对真实视频跑通前，不得进入 Phase 3。**

---

## 3. 环境变量（云函数 `h5VideoAsset` / `preprocessVideo`）

在云开发控制台 → 云函数 → `h5VideoAsset` → 配置 → 环境变量中设置：

| 变量 | 示例 | 说明 |
|---|---|---|
| `COS_BUCKET` | `cloud1-d0g1q4d5p6fc28083-1300000000` | COS 桶名（含 AppId） |
| `COS_REGION` | `ap-shanghai` | 桶所在地域 |
| `COS_SECRET_ID` | — | 专用子账号 SecretId |
| `COS_SECRET_KEY` | — | 专用子账号 SecretKey |
| `VIDEO_MAX_BYTES` | `209715200` | 200MB，需与 H5 一致 |
| `VIDEO_MAX_DURATION_SEC` | `60` | 需与 H5 一致 |

最小权限建议：子账号 CAM 策略仅允许 `cos:PutObject`、`cos:DeleteObject`、`cos:HeadObject`，资源限定为
`qcs::cos:ap-shanghai:uid/<AppId>:<bucket>/serve-videos/*`。

未配置 COS 变量时，`prepareUpload` 返回 HTTP 503 且不签发票据（不会伪造成功）。

---

## 4. COS 桶配置

1. **私有读写**：禁止公有读；原始视频不得通过公开 URL 访问。
2. **CORS**（跨源来自 `https://zxq1227.github.io`）：

```json
[
  {
    "Origins": ["https://zxq1227.github.io"],
    "Methods": ["PUT", "DELETE", "GET", "HEAD"],
    "Headers": ["authorization", "content-type", "x-cos-*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

3. **生命周期**（可选）：可对 `serve-videos/` 设置未完成 multipart 清理；删除由应用 `deleteAsset` 主动执行，不依赖桶自动过期。

---

## 5. HTTP 访问服务

现有 `/coach` → `h5AskCoach` 已在控制台配置（地址硬编码于 `coach.html:516`）。新增：

- 路径：`/video` → 目标云函数：`h5VideoAsset`
- 路径：`/preprocess` → 目标云函数：`preprocessVideo`
- 路径：`/analyze` → 目标云函数：`tennisServeMotionAnalysis`
- 方法：POST（OIDC 鉴权关闭，由函数内 Bearer sessionToken 鉴权）
- Origin：仅 `https://zxq1227.github.io`（函数内已校验）

配置后确认公网地址形如：
`https://cloud1-d0g1q4d5p6fc28083-<id>.ap-shanghai.app.tcloudbase.com/video`

若地址后缀与现有 `/coach` 不同，需同步修改 `coach.html` 与 `h5/coach.html` 的 `VIDEO_API` 常量。

---

## 6. 部署后验证清单

### 6.1 函数健康

```bash
curl -i -X POST 'https://<网关>/video' \
  -H 'Origin: https://zxq1227.github.io' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <sessionToken>' \
  -d '{"action":"health"}'
```

预期：`200`，`cosConfigured: true`。无 Origin 返回 403；无 Bearer 返回 401。

### 6.2 真实上传冒烟（必须做）

1. 打开 `https://zxq1227.github.io/tennisf-coach/coach.html`（带 launch token）。
2. 首页「发球视频分析」→ 上传一段 ≤60s 的 mp4。
3. 观察状态依次：创建资产 → 上传视频 → 确认上传 → 完成并给出资产 ID。
4. 在 COS 控制台确认对象位于 `serve-videos/<openId>/<assetId>/`。
5. 调用 `deleteAsset` 后确认 COS 对象被删除、资产从列表消失。

### 6.3 真实抽帧冒烟（Phase 2）

```bash
curl -i -X POST 'https://<网关>/preprocess' \
  -H 'Origin: https://zxq1227.github.io' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <sessionToken>' \
  -d '{"action":"startPreprocess","assetId":"<上一步资产ID>"}'
```

预期：`200`，`frames[]` 每项含 `evidenceId/timestampMs/storageKey`，时间戳不超过视频时长；COS `serve-videos/<openId>/<assetId>/frames/` 下有对应 jpg。再调用一次应返回 `reused:true`。失败时资产 `preprocessStatus=failed`，不得有帧记录。

### 6.4 分析冒烟（Phase 3）

```bash
curl -i -X POST 'https://<网关>/analyze' \
  -H 'Origin: https://zxq1227.github.io' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <sessionToken>' \
  -d '{"action":"analyze","assetId":"<资产ID>"}'
```

预期：`200`，`report.schemaVersion=serve-analysis.v1`、`capability=tennis_serve_motion_analysis`，每条 observation 的 `evidenceRefs` 均指向已落库证据帧；模型返回速度/旋转/角度数值或无效证据时必须变为 `status=partial` 且 `observations=[]`。模型未配置时返回部分报告并标注调用失败，**不得有编造结论**。

### 6.5 任务与报告页冒烟（Phase 4）

```bash
# 轮询任务状态（H5 报告页内部调用）
curl -X POST 'https://<网关>/analyze' -H 'Origin: https://zxq1227.github.io' \
  -H 'Authorization: Bearer <sessionToken>' -H 'Content-Type: application/json' \
  -d '{"action":"getTask","assetId":"<资产ID>"}'

# 证据帧短时效 URL（≤20 条，600 秒）
curl -X POST 'https://<网关>/analyze' -H 'Origin: https://zxq1227.github.io' \
  -H 'Authorization: Bearer <sessionToken>' -H 'Content-Type: application/json' \
  -d '{"action":"getFrameUrls","assetId":"<资产ID>","evidenceIds":["<evidenceId>"]}'
```

预期：`getTask` 返回 `status`（created→uploaded→preprocessing→preprocessed→analyzing→completed/partial/failed）与 `reportStatus`；`getFrameUrls` 返回带 `expiresAt` 的 HTTPS URL。失败任务可调用 `retryTask` 重置。H5 首页上传成功后点「查看分析报告」应能轮询并渲染结构化报告（含证据帧缩略图）；页面只显示短时效 URL，不暴露原始视频。

### 6.6 回归

```bash
node tests/video-asset.test.js
node tests/preprocess.test.js
node tests/serve-analysis.test.js
node tests/analysis-task.test.js
node tools/verify-profile.js
```

---

## 7. 运维与监控

- 日志：`[h5VideoAsset]` / `[preprocessVideo]` / `[tennisServeMotionAnalysis]` 前缀的 `console.error`，在云函数日志中检索。
- 限流：上传 20 次/分、预处理 10 次/分、分析 5 次/分/openId，超限返回 429。
- 失败处理：上传失败前端显示原因并可重试；`clientRequestId` 保证重试不产生重复资产。
- 成本监控：COS 存储与请求量、云函数调用次数、后续阶段的 AI token 消耗。
- 回滚：云函数控制台回滚上一版本；H5 回滚 `coach.html` / `h5/coach.html` 至前一版本。删除集合字段不影响旧版本读取（旧版本忽略新集合）。

---

## 8. 用户数据删除说明

用户发起删除时调用 `deleteAsset`：

1. 服务端按 openId 校验资产归属；
2. 用 COS 签名 DELETE 删除对象；
3. 数据库 `video_assets` 标记 `status=deleted`、`deletedAt`，清空 `fileId`；
4. 返回需级联清理的关联集合清单：`frame_sets`、`evidence_frames`、`motion_analyses`、`coach_conversations`、`coach_messages`、`analysis_events`。

**当前状态**：Phase 4 已实现级联：`deleteAsset` 删除 COS 对象后，清理 `frame_sets`、`evidence_frames`、`motion_analyses`、`analysis_tasks`（并列出 `coach_conversations`、`coach_messages`、`analysis_events` 待 Phase 5/6 产生数据后一并清理）。原始视频文件不做软删除，存储层删除后不可恢复；`video_assets` 保留 `status=deleted` 墓碑用于审计。

---

## 9. 发布确认

本文件仅为配置说明。实际部署、网关变更与 H5 发布需负责人单独确认后执行。
