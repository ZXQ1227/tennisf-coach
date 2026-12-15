# 动态档案：实施契约与边界

更新：2026-11-04。本文补充产品方案中需要明确后才能实现的数据语义。当前版本为 `schemaVersion=2 / ruleVersion=evidence-v1`。

## 产品行为

- NTRP 保持用户自评，未选择时保持空值。训练量不自动提升技术等级。
- 档案分别展示近 28 天投入、完成的单/双打、提前结束场次，以及有原始成功/尝试记录的专项观测。未知能力不填 0 分或默认中间分。
- 训练准备页从服务端读取最新档案，说明推荐理由、目标和本次应记录的指标；点击开始前再次校验依据版本。条件修改后重新生成建议。
- 专项质量协议覆盖全部六项能力领域：二发入区（`serve.in.v1`）、正手目标区（`forehand.target.v1`）、反手目标区（`backhand.target.v1`）、接发入区（`return.in.v1`）、网前截击（`volley.target.v1`）与分腿移位回位（`footwork.recovery.v1`，单人有场地可执行）；高压球仍可作为专项训练入口。
- 训练结束先保存整次会话，再进入总结。没有点击计数也保存时长；失败显示错误并保留账号隔离的本机待同步记录，首页有重试入口。
- 训练日历展示新会话；作废后撤回统计与依据，原始记录保留作废状态，不会被历史快照重新带回。
- 完成单场比赛就提交对应结果，不等整个多场球局结束。比赛结束后撤销得分，会撤回完成结果，重新完成后再计入。
- 球报摘要描述记录本身，不从胜率推断关键分能力，也不从时长推断体能。创建者未上场时，不给其增加个人比赛表现。

## 参考标准与能力领域

NTRP 的整体描述用于自评引导，ITN 场上评测的组织方式用于参考专项协议，WTN 的结果和可信度思想用于参考证据边界。当前实现没有官方等级算法或自动认证。

- [USTA NTRP 说明](https://www.usta.com/en/home/coach-organize/tennis-tool-center/run-usta-programs/national/understanding-ntrp-ratings.html)
- [USTA 通用能力描述](https://www.usta.com/content/dam/usta/sections/eastern/pdfs/NTRP%20Characteristics.pdf)
- [ITN 评测教学资源](https://resources.specialolympics.org/sports-essentials/sports-and-coaching/tennis/itn-on-court-assessment-level-4-and-level-5)
- [USTA WTN FAQ](https://customercare.usta.com/hc/en-us/articles/4414716969492-ITF-World-Tennis-Number-FAQs)

六个能力领域：正手、反手、发球、接发、网前、步伐。协议定义和计算集中在 `cloudfunctions/playerData/core.js`，协议标识属于 TennisF 自定义体系，并非官方 ITN 测试编号。

## 记录与指标定义

### 训练

`training_sessions` 是主记录，包含：

```text
sessionId / _openid / revision / digest / status
trainingType / trainingName / occurredAt / durationSec
swingCount（null=未记录，0=确认没有）
drills[{protocolId, attempts, successes, source}]
recommendationId / createdAt / updatedAt
```

每组实际尝试为 1—20 次，成功数为 0—尝试数，每次最多 10 组。这是当前轻量录入的产品限制，不是公开运动能力标准。原始时长为当前小程序前台计时，不代表后台完整运动时长。

同协议按总成功数除以总尝试数汇总，不能直接平均各组百分比。近 28 天有数据时显示观测；超过 14 天没有新测量标为建议复测；至少 3 次、60 个尝试只开放 `trendEligible`，不自动宣布能力提升或统计显著。这些阈值需真实试用校准。

### 比赛

实时 `liveScore.points` 为每个计分保存基础事件；`perfRecords` 保留旧球报兼容。基础事件记录稳定场内分标识、实际发球员、发球方、得分方、可选原因和当事人、盘局分上下文。

完成结果独立保存在 `match_results`，ID 由球局和场次稳定计算。每次修正替换同一场的有效结果，而非累计新增一场。结果保存、比分更新与档案失效任务共用事务。

`completed / interrupted / in_progress / void` 分开：提前手动结束不推定正式胜负；撤销完场分会回到进行中；取消球局会作废已保存结果。

参与者来自实际对阵名单，并且身份在服务器认可的创建者/已加入者范围内；未确认的其他身份不写入个人贡献。接受邀请可补认领其确实在名单中的历史场次，同名不自动合并。

本人发球分胜率的分母是本人实际发球的已记录分，包含失分。只有基础分完整、实际发球员完整且本人发球分的成因全部标注时，才输出按发球分计的双误率。一发成功率没有相应采集字段，保持缺失。一般非受迫失误不自动分到正手或反手。

### 设备与历史

已有 `workouts` 继续保留原始外部来源和幂等键。健康记录接入会失效档案；同 `sessionId` 不增加第二次训练。未关联的设备记录单独统计，不能凭时间相近静默合并。

旧训练只读适配有稳定 `sessionId`、合法时长和时间戳的快照；新记录和作废标识优先。旧技术分不进入观测分母。没有全量逐分事实的旧比赛不伪造事件，当前未执行旧比赛批量迁移，首页明确提示历史范围。

## 更新与一致性

1. 训练保存、比赛结果提交、档案编辑、接受历史邀请、取消球局和设备接入，在源数据事务中写入 `profile_update_jobs` 与用户 `changeSeq`。
2. `playerData` 读取当前有效事实，重算 `player_profiles`，记录 `appliedChangeSeq`、`profileVersion`、规则版本和自报版本。来源在计算期间变化则重试，旧计算不能发布。
3. 同来源版本的任务使用稳定 ID 去重；训练用永久会话记录去重，不再依赖最近几十个 ID 数组。
4. 用户读取会主动刷新过期/失效档案；训练保存后尝试立即刷新。定时触发器每 5 分钟处理待办和过期窗口，失败采用退避，5 次后进入 `failed`，用户主动读取成功后可修复状态。
5. 推荐记录保存依据版本，30 分钟有效；开始前检查最新版本；开始后的计划保留原始依据。结果关联到建议，不能让另一条训练重复消费已完成建议。
6. H5 和训练要点只读取规则版本、时效、来源序号一致的动态摘要。没有新摘要时给出通用建议，不沿用旧事件聚合中的错误分母。

共享信号模块在多个独立云函数中需要随包上传，统一源文件位于 `playerData`。修改后运行 `node tools/sync-profile-signals.js`，检查用 `--check`，不要单独改生成副本。

## 验证与仍需现场确认的事项

运行：

```sh
node tools/verify-profile.js
python3 tools/compile-miniprogram.py
```

服务端测试使用可回滚事务的本地 SDK 替身，覆盖重复/并发、自动重试、来源修正、身份认领、取消和长期去重；页面控制器测试覆盖准备、保存、离线重试、账号隔离、日历与球报。它们不代替真实 CloudBase 权限、事务时限、索引和真机交互验收。

当前实时比分仍使用既有 120000 字节上限。撤销栈不再复制当前分事件和历史场次，但极长或多场且技术标注密集的球局仍需监测体积；下一步可把实时状态与完整逐分日志进一步拆分，不能承诺无限长度。

详细部署顺序、索引与回滚见 [DYNAMIC_PROFILE_RELEASE.md](DYNAMIC_PROFILE_RELEASE.md)。本次不执行线上迁移或发布。
