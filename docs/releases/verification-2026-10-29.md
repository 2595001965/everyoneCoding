# 2026-10-29 非 Apple 验收与发布记录

范围 **windows-web-android-v1/1.0.0**，产品源码版本 **0.1.0**。无Git元数据，保留原成果与历史失败。当前 **未发布**，releaseReady=false；无正式下载/服务地址。

107检查：91 passed、0 failed、16 not_run；196纳入验收子项中148通过、48未闭合；81个Apple子项暂停，不计当前阻塞。61组UI仍有效通过。

## 已完成与边界

- 工程全测659/659通过，0失败/跳过/取消。原上一轮653/654因原生PostgreSQL初始化失败保持失败；T011专项6/6及最终全轮已通过。
- 修复真实Debug验收器生命周期、同ID恢复、Provider/Model复用和全局重新扫描；实际Electron关闭/重开/凭据清理专项通过且模型请求0。最新真实模型页面/后端/全局/失败记忆/未知ChangeSet恢复及Android原生修复、原脚本回归和APK全部通过。旧unknown请求与原模型契约失败未重放或改写。
- Android接口五项及语义改名/跨资料恢复的最新原生复验通过，原模型源码和原生验证脚本保持，不能替代生产签名。
- Windows使用原隔离安装和测试资料完成实际选择器/取消、0.1.0→0.1.1交接/父进程正常退出/自动重启、正常关闭、兼容0.1.0回退。三份私有备份与原项目/记忆/快照/用户文件核验通过。
- 原生卸载exit0后用户数据库/源码/标记保留；安装器对有残留资料的目录真实拒绝exit20。保留残留目录到同测试父目录的私有位置，恢复原安装路径并核验1112载荷文件，未删除残留。
- 只读独占锁定当前包ffmpeg.dll后实际安装器在extract-payload阶段失败exit19；保留失败安装目录，用可信兼容0.1.0安装器手动恢复，再实际正常启动/关闭。此为**手动回退**，没有声称自动二进制回滚、干净机或物理故障通过。当前安装0.1.0、未运行，默认产品profile未触碰。

## 当前有效收据

- engineering.lint：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T11-52-53-214Z-engineering.lint/receipt.json)
- engineering.typecheck：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T13-19-39-596Z-engineering.typecheck/receipt.json)
- engineering.build：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-27T13-20-39-259Z-engineering.build/receipt.json)
- engineering.test：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T13-19-45-189Z-engineering.test/receipt.json)
- engineering.clean：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T11-53-11-358Z-engineering.clean/receipt.json)
- scope.policy：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T11-53-10-525Z-scope.policy/receipt.json)
- debug.model：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T23-22-22-372Z-debug.model/receipt.json)
- android.native：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T13-14-11-468Z-android.native/receipt.json)
- api.android：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T23-20-57-814Z-api.android/receipt.json)
- refactor.android：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T23-45-31-948Z-refactor.android/receipt.json)
- windows.installed：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T23-47-06-876Z-windows.installed/receipt.json)
- windows.reliability：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T12-59-47-226Z-windows.reliability/receipt.json)
- windows.desktop：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T12-59-50-501Z-windows.desktop/receipt.json)
- windows.performance：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T13-00-13-362Z-windows.performance/receipt.json)
- operations.local：passed；[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-28T13-00-58-290Z-operations.local/receipt.json)

## 尚未闭合

- auth.mail：not_run；SMTP TLS/发件身份配置、真实测试收件身份、可访问邮件门户
- auth.google：not_run；Google 应用与精确 HTTPS redirect、安全凭据、用户完成授权
- auth.github：not_run；GitHub 应用与精确 HTTPS redirect、安全凭据、用户完成授权
- auth.wechat：not_run；微信网站应用和备案回调域、安全凭据、用户扫码
- git.remote：not_run；明确授权的 Git 测试仓库与系统凭据辅助器、模型配置
- billing.reconciliation：not_run；授权供应商请求/用量对账入口及测试金额范围
- windows.clean：not_run；对应原生安装环境与当前包验收记录
- windows.signing：not_run；现有签名材料或私有签名服务及权限
- windows.fault：not_run；对应原生安装环境与当前包验收记录
- operations.production：not_run；已有授权部署主机、域名/TLS、服务账户、独立数据库与密钥配置
- operations.recovery：not_run；授权灾备目标、备份保管位置和恢复验收条件
- distribution.published：not_run；明确授权的实际发布渠道和访问权限；所有当前必验项先通过
- joint.web.generated：not_run；真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- joint.web.imported：not_run；真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- joint.android.generated：not_run；真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备
- joint.android.imported：not_run；真实模型配置及本版本Windows客户端；Android使用原生模拟器/设备

四个joint.*仍未完成，不能用分散任务成功或本地包冒充Windows安装后同业务联合验收。T045/T066完整严格入口均已执行且非零，保持未通过。独立Windows/签名/物理故障、真实登录/授权远端/供应商核账、生产部署/灾备/分发所需资源仍未提供；用户“暂无”仅是不等待输入，不是验收豁免。

## 制品与真实发布状态

两包均未签名内部验收包，源码/编译清单与当前有效build逐字节一致，安装器实际大小/SHA重新核对。0.1.1仅为升级演练版本；无正式上传/分发/部署/发布后成功事实。

| 版本 | 字节 | SHA-256 | 本地制品 |
| --- | ---: | --- | --- |
| 0.1.0 | 168701645 | `7e8f221398248e8d94c06bfe99958083c73de1bcb9e6e4c105468ad39b187e71` | [安装器](../../artifacts/releases/0.1.0-2026-10-27T14-18-02-004Z/EveryoneCode-0.1.0-setup.exe) |
| 0.1.1 | 168701640 | `38687ca52a58958021092e56cd7a53e281440350e8f97195328ee624b49cf528` | [安装器](../../artifacts/releases/0.1.1-2026-10-27T14-29-28-737Z/EveryoneCode-0.1.1-setup.exe) |

Android接口原生验收样例APK为 `artifacts/evidence/T048/current-android/2026-10-28T12-59-35-029Z/actual-model-api-release.apk`，属于生成业务工程样例，不是EveryoneCode独立Android客户端公开发布。

## 恢复与续作

恢复遵循[Windows运维](../operations/windows-client.md)和[平台恢复](../operations/recovery.md)。先正常退出，保留匹配的私有备份/SQLite/原始历史/unknown记录；用已核验兼容安装器，未知调用不盲重放，不手改schema或哈希。当前Windows故障恢复的原始失败和手动恢复目录保留在证据中，私有备份不得公开。

先完成四个Windows安装后联合业务场景、补齐外部必验，再实际发布。无需重跑仍有效的工程/UI/模型/原生证据。严格聚合命令：`node tooling/verify-task.mjs T045 --strict-external`、`node tooling/verify-task.mjs T066 --strict-external`；同步状态：`node tooling/release/sync-scope-status.mjs`。当前无正式地址，不能在补齐门禁前发布。

## Apple暂停

iOS、macOS/Xcode Runner、Apple预览/设备/运行/构建/签名及对应验收继续暂停。保留代码/契约/历史资料和导出；恢复须用户明确恢复范围且授权环境就绪，不追溯把暂停写成passed。

[逐171需求/21AC/4组NFR审计](../../artifacts/evidence/current/continuation-20261029/final-audit.json)保留每个子项和有效证据。
