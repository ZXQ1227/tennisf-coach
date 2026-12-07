# TennisF Apple Watch 最小同步桥接

这是 Phase 1 的独立 iOS companion target。Apple Watch 的训练记录先进入 iPhone 的 Apple Health，再由该 target 读取并上报 TennisF。

工程文件为 `TennisFHealthBridge.xcodeproj`，可直接用 Xcode 打开。

## Xcode 配置

1. 在 Xcode 打开 `TennisFHealthBridge.xcodeproj`，选择 `TennisFHealthBridge` scheme。
2. 在 target 的 Signing & Capabilities 添加 `HealthKit`，选择你的 Apple Developer Team，并使用 Bundle ID `com.tennisf.healthbridge.ziqly2026`。如果该 ID 仍被占用，在末尾再加一段你自己的唯一后缀。
3. 从 TennisF 小程序“我的装备 → 授权健康数据同步”生成 10 分钟授权码，粘贴到 companion app。
4. 点击“授权 Apple Health”，再点击“同步最近一次网球训练”。

模拟器只能验证构建，不能提供真实 HealthKit 训练记录；需要真机 iPhone + Apple Watch 才能完成端到端验证。

### Personal Team 真机测试

免费 Personal Team 也可以做个人真机测试，但 Xcode 必须先看到设备才能生成临时 provisioning profile：

1. 用 USB 连接 iPhone，解锁并在手机上选择“信任此电脑”。
2. iPhone 开启“设置 → 隐私与安全性 → 开发者模式”，按提示重启。
3. 在 Xcode 的 `Window → Devices and Simulators` 中确认设备已配对。
4. 选择该 iPhone 作为运行目标，Signing 中选择你的 `Personal Team`，保持 `Automatically manage signing`。

Personal Team 的签名通常只有短期有效期，且部分受限 entitlement（包括 HealthKit）可能要求 Apple Developer Program 会员；如果 Xcode 后续提示 provisioning profile 不支持 HealthKit，需要使用已加入开发者计划的 Team。

服务端请求为 `POST https://cloud1-d0g1q4d5p6fc28083.service.tcloudbase.com/workouts`，body 为 `{ syncToken, workout }`。服务端会校验授权码、训练时间、心率范围和 `externalId` 幂等键。

微信小程序不能直接读取 HealthKit；正式产品应将本桥接逻辑编入 TennisF 原生 iOS App，并通过安全深链传递 `syncToken`。
