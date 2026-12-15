# Player Identity 玩家身份系统与首页重构方案

更新：2026-12-10。本文记录 TennisF 微信小程序「Player Identity 玩家身份系统」的产品决策、数据模型、云函数兼容规范、视觉资产协议、影响面与上线运维要求。

---

## 一、核心定位与已确认决策

- **核心理念**：`我的角色 = 我的形象 + 我的真实装备 + 我的网球能力`（不是虚拟装备商城，不是纯数据仪表盘，保留并兼容全部既有网球工具与动态运动档案业务）。
- **渲染路线**：采用 **2.5D 分层/组合可换装角色舞台组件**（`components/player-avatar-stage`），使用统一 **Blender 哑光潮玩/软陶 3D 卡通风格**（5.5~6 头身自然运动比例 + Night Court `#0B1510` 深墨绿暗夜影棚 + `#B2FF33` 荧光绿点缀），组件输入协议 100% 面向未来无缝切换微信原生 `xr-frame` 真 3D 预留。
- **首页布局**：
  1. 顶部栏：品牌 Logo、玩家昵称、`NTRP 自评` 徽章、打法标签、编辑入口；有进行中球局或待处理约球邀请时在顶部浮现强提醒条。
  2. 第一屏（Player Hero）：大型 3D 卡通角色舞台（支持轻滑/点击切换视角，右侧浮窗展示当前 3D 球拍，左侧展示服装与球鞋配色），**首屏底部保留「开始训练 / 立即比赛」双主 CTA 与快捷工具条（补录比分 / 预约球局 / 教练助手）**。
  3. 第二屏（My Gear）：2+3 游戏化装备栏（球拍、球鞋、上装、下装、配件），支持点击单槽弹出快捷换装 Sheet（更换单件不影响其他装备）。
  4. 第三屏（My Skills）：6 项证据驱动技能面板（发球、正手、反手、接发、网前、步伐），含 Canvas 2D 六维实测雷达图、能力条、样本量与 14 天过期提醒、观测详情弹窗及一键直达专项校准；**严守 NTRP 自评与实测分离，未测项不造假**。
  5. 第四屏：完整保留进行中球局、约球邀请、一周打球日历、球搭子与既有弹窗交互。
- **装备录入与隐私策略**：
  - 球拍与球鞋保留完整专业字段与寿命健康追踪（`utils/gear-health.js`：球线掉磅/重穿线、球鞋缓震磨损、网球肘复合预警）。
  - 服装（上装/下装）与配件（鸭舌帽/空顶帽/发带/护腕/球袜/其他）支持**快速选款式 + 配色免填型号**即可穿戴；避震器与吸汗带归入球拍配置暂不单拆穿戴槽。
  - Apple Watch、Garmin 等运动设备保留在 `gear.devices`，属于运动数据设备，不参与角色穿戴。
  - **装备实物照片仅本人可见**（压缩上传至云存储 `gear-photos/{openid}/...`）；公开主页（`pages/pub-profile`）同步展示球友的 3D 卡通角色形象与脱敏后的当前穿戴摘要（品牌、型号、配色、映射等级），严格剔除实物照片、私密备注、穿线健康与运动手表。

---

## 二、数据模型（`players` 集合增量扩展）

### 2.1 `players.avatarProfile`
```js
{
  schemaVersion: 1,
  genderPresentation: 'male' | 'female',
  characterId: 'stylized_m_01' | 'stylized_f_01',
  appearance: {
    skinTone: 'fair' | 'warm_light' | 'warm_medium' | 'tan' | 'deep',
    hairStyle: 'short_sport' | 'side_sweep' | 'crew_cut' | 'wavy_court' | 'long_wave' | 'high_pony' | 'sport_bob' | 'braid_sport',
    hairColor: '#232328',
    pose: 'front_hero' | 'court_ready'
  },
  updatedAt: 1733800000000
}
```
无 `avatarProfile` 的老用户或新用户自动按默认规则生成可展示形象，不阻断首页访问。

### 2.2 `players.gear`（`schemaVersion: 2`）
- 保留：`rackets[]`、`shoes[]`、`devices[]`
- 新增：`apparel: { tops[], bottoms[] }`、`accessories[]`
- 装备通用扩展字段：`id`、`brand`、`model`、`productVariant`、`colorKey`、`colorway`、`primaryColor`、`accentColor`、`photoFileIds[]`（最多 3 张，仅云环境白名单前缀）、`source`、`verification`、`status`（`'active' | 'archived'`）、`assetMapping`

### 2.3 `players.playerLoadout`（与 `isPrimary` 单一真相同步）
```js
{
  racketId: 'r_xxx' | null,
  shoesId: 's_xxx' | null,
  topId: 't_xxx' | null,
  bottomId: 'b_xxx' | null,
  accessoryIds: ['acc_1'], // 同部位（head/wrist/feet）最多穿戴 1 件
  revision: 1,             // 乐观锁版本号
  updatedAt: 1733800000000
}
```
- **单一真相约束**：`saveGear` 在更新 `playerLoadout.racketId` / `shoesId` 时，服务端同步更新 `gear.rackets[].isPrimary` 与 `gear.shoes[].isPrimary`，保证 `utils/gear-health.js` 与 `cloudfunctions/h5AskCoach` 读到的主力拍/主力鞋始终一致。
- **归档清理约束**：归档或删除当前穿戴中的装备时，服务端自动将该槽位顺延到同品类下一件未归档装备或置空，禁止悬空引用；显式穿戴仅允许引用当前用户且 `status !== 'archived'` 的装备。

---

## 三、真实装备资产映射规范

由 `utils/equipment-catalog.js` 统一计算，严格禁止虚标型号或伪造品牌 Logo：

| `matchLevel` | 含义 | 触发条件 |
|---|---|---|
| `exact` | 经典涂装对应 | 命中内置主流品牌 + 系列规则（如 Wilson Blade / Babolat Pure Aero / Yonex EZONE / Asics Gel-Resolution 等） |
| `close` | 外观近似对应 | 命中品牌/系列但版本差异，或服装/配件填写了具体品牌型号 |
| `generic` | 品类配色映射 | 未知型号，按品类款式与用户选定主副配色渲染通用精致装备 |
| `pending` | 暂未建模展示 | 暂不支持角色可视化展示的特殊配件（如 `other`） |

当前最小可运行 3D 卡通资产包位于 `images/identity/`（共 5 张，总计 216KB）：
- `avatar-male.jpg` / `avatar-female.jpg`（男/女 3D 卡通角色）
- `gear-racket-blade.jpg` / `gear-racket-aero.jpg`（真实球拍涂装对应款）
- `gear-outfit-shoes.jpg`（真实球鞋与网球套装对应款）

---

## 四、云函数与后端接口变更

| 云函数 | 变更内容 |
|---|---|
| `cloudfunctions/saveGear` | 拆出纯逻辑模块 `identity.js`；保留 `saveBodyCheckin`；新增 `saveAvatar`、`saveLoadout`（事务 + `expectedRevision` 乐观锁 + 归属/未归档校验 + 同步 `isPrimary`）、`upsertGearItem`、`archiveGearItem` / `restoreGearItem` / `deleteGearItem`、`saveDevices`；旧版直接传 `{ gear }` 的调用改为事务内深度合并，保留 `apparel`/`accessories` 及新增字段，防止老客户端覆盖。 |
| `cloudfunctions/playerData` | `core.js` 新增第 6 项协议 `footwork.recovery.v1`（分腿移位回位校准，20 次/组），并允许与 `serve` 一样在单人有场地条件下推荐执行。 |
| `cloudfunctions/getPublicProfile` | `evidence.js` 补齐 `footwork.recovery.v1` 协议名称并新增 `buildPublicGearProjection`；`index.js` 返回 `avatarProfile`、`publicGear`、`playerLoadout`，严格剔除 `photoFileIds`、私密备注、穿线健康、伤病、`bodyCheckins`、`cancelHistory` 与 `devices`。 |
| `cloudfunctions/getPlayer` | 公开字段白名单增量放行 `avatarProfile` 与 `playerLoadout`。 |

---

## 五、代码文件清单

### 新增文件
- `utils/equipment-catalog.js` — 品牌/系列映射字典、配色色板、角色外观配置与四级映射引擎
- `utils/player-identity.js` — 角色默认形象、装备归一化、`playerLoadout`/`isPrimary` 同步与公开脱敏
- `components/player-avatar-stage/*` — 2.5D 可换装角色舞台自定义组件（含静态降级）
- `pages/avatar-editor/*` — 角色形象创建/定制页面
- `cloudfunctions/saveGear/identity.js` — 服务端装备合并、归档清理与穿戴并发校验模块
- `tests/player-identity.test.js` — 覆盖数据兼容、防覆盖、穿戴联动、归档保护、映射等级、公开脱敏、`footwork` 协议与资产校验的自动化测试

### 修改文件
- `app.json`（注册 `pages/avatar-editor/avatar-editor`）
- `pages/profile/*`（首页重构：Hero 角色舞台 + 首屏双主入口 + My Gear 快捷换装 + My Skills 6 维雷达图/详情）
- `pages/gear/*`（装备库重构：6 分类 Tab、服装/配件快选、实物照片上传、穿戴联动、归档与恢复）
- `pages/pub-profile/*`（公开主页：展示球友 3D 卡通角色 + 只读当前穿戴装备卡片）
- `utils/gear-health.js`（过滤已归档装备并兼容 `playerLoadout` 识别主力拍/鞋）
- `cloudfunctions/saveGear/index.js`、`cloudfunctions/playerData/core.js`、`cloudfunctions/getPublicProfile/index.js`、`cloudfunctions/getPublicProfile/evidence.js`、`cloudfunctions/getPlayer/index.js`
- `tools/verify-profile.js`（纳入 `player-identity` 测试脚本）

---

## 六、上线部署与验证命令

### 本地回归验证
```bash
node tools/verify-profile.js
python3 tools/compile-miniprogram.py
```

### 云函数发布清单（云环境 `cloud1-d0g1q4d5p6fc28083`）
需在微信开发者工具确认后依次上传部署：
1. `cloudfunctions/saveGear`（包含新增 `identity.js`）
2. `cloudfunctions/playerData`
3. `cloudfunctions/getPublicProfile`
4. `cloudfunctions/getPlayer`
