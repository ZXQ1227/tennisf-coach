# ADR-0004：复用 launch token → sessionToken 身份链路，资产按 openId 归属

- 状态：Proposed
- 日期：2026-12-10

## 上下文

现状已有完整身份链路：小程序 `generateAIToken` 签发 5 分钟一次性 launch token（`generateAIToken/index.js:11-29`）→ `h5AskCoach` bootstrap 兑换 1 小时 sessionToken（`:58-84`）→ Bearer 鉴权（`:47-52`）+ Origin 白名单（`:11,299`）+ 10 次/分限流（`:100-127`）。`unionId` 仅记录未校验。

## 决策

1. 新增 API（创建视频资产、创建任务、查询状态、获取报告、对话、删除）**复用同一 sessionToken 鉴权**，不另建登录体系。
2. 所有 `VideoAsset` / `MotionAnalysis` / `CoachConversation` 以 `openId`（由 sessionToken 映射）为所有权键；任何跨用户访问返回 403/404，不泄露资源存在性。
3. launch token 机制扩展：H5 上传入口同样由小程序侧签发，一次性、短时效、绑定 openId。
4. 鉴权、限流、Origin 白名单、错误码沿用 `h5AskCoach` 既有约定，避免策略分叉。

## 后果

- 需要把 `h5AskCoach` 中内联的鉴权逻辑抽取为共享模块（在编码阶段进行，Phase 1 起）。
- sessionToken 仅 1 小时，长视频分析/报告查看可能需要刷新机制（待确认是否复用小程序重新签发）。
- `unionId` 未校验的风险沿用现状，不扩大其权限。
