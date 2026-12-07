# 动态档案验证记录

日期：2026-11-04。执行目录为包含原工作区快照及本次增量改动的临时副本；源目录 `/Users/ziqly/tennis-match` 的原始文件在同步前已逐项核对，没有快照之后的新变化。

## 执行结果

命令：`node tools/verify-profile.js`，退出码 `0`。

| 检查 | 实际输出 |
|---|---|
| 原计分规则 | `通过 43 项，全部通过` |
| 原比分体积回归 | `通过 7 项，全部通过` |
| 原综合回归 | `regression: ok` |
| 新档案与推荐纯规则 | `profile-core: 18 passed` |
| 新服务端与事务行为 | `profile-service: 20 passed` |
| 训练页面与离线重试 | `training-pages: 7 passed` |
| 日历、球报与稳定身份 | `records-report: 5 passed` |
| 云函数共享模块 | `profile shared modules: 7 function packages verified` |
| 语法与配置 | `PASS: 7 test scripts; 74 JavaScript files; 77 JSON files.` |

具名测试合计 `43+7+18+20+7+5=100` 项。综合回归脚本另有多项断言，没有用其断言数量扩大这一统计。事务失败、旧版本冲突等测试会主动注入错误，并检查回滚与错误反馈；输出中的对应错误日志不表示测试失败。

命令：`python3 tools/compile-miniprogram.py`，退出码 `0`。使用本机微信开发者工具自带原生编译器，包含外部 WXS 依赖与全局样式。

```text
PASS: wcc, 14 input files
PASS: wcsc, 14 input files
PASS: 13 registered pages compiled; no upload performed.
```

## 检查边界

服务端测试使用模拟 SDK 和可回滚事务，覆盖事务重试、序号竞态、幂等、修订、作废、认领、取消和退避。页面控制器测试验证用户操作与云函数调用，没有接入生产数据库和真实模型。

原生编译通过不等于体验版或真机验收。CloudBase 集合权限、索引、真实事务时限、定时器、双设备同步和真机隐私交互需按 [上线说明](DYNAMIC_PROFILE_RELEASE.md) 在测试环境继续验证。

本次未安装额外依赖，未执行云函数部署、小程序上传、历史批量迁移、Git 提交或远端推送。
