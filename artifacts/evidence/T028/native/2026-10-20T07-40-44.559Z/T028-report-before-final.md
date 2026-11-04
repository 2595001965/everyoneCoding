# T028 执行报告

- 任务：实现 Android 设备运行与元素调试；本次仅实施 T028，未启动其他任务或 Agent。
- PRD：V1.1；SHA256 `672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF`。关联 DEBUG-01/02/03/11、IMPORT-04/11、DESIGN-07/09。
- 日期/环境：2026-10-19，Asia/Shanghai；Windows x64、PowerShell 7.6.5、Node 24.21.0、pnpm 12.6.0、TS 6.0.3、Electron 44.7.0、Flutter 3.47.7 / Dart 3.13.5。JSON 时间采用 UTC。
- 最终状态：**implemented**。实现与本地检查完成；完整原生验收仍未通过，不得标 done。
- contractReady：**true（已验证本地契约范围）**。`externalResult=incomplete`，`releaseReady=false`。
- 基线：本目录无 Git 元数据；开工检查祖先/仓库未找到适用 AGENTS.md。保存 [原任务索引](../../../artifacts/evidence/T028/original-tasks.json)、[781 份原文件指纹](../../../artifacts/evidence/T028/original-files.json) 和必要修改的 [原源码副本](../../../artifacts/evidence/T028/original-sources)。未覆盖用户项目或其他任务报告。

## 选择与前置核对

[依赖图选择记录](../../../artifacts/evidence/T028/selection.json)中未开工前沿为 T028、T030；选择 T028 补齐 Android 运行链路，未按编号顺推。T004/T005 均 done、contractReady=true；T024/T026 为 done、contractReady=false。done 满足依赖政策，但两份报告中尚未完成的消费者/外部验证继续继承，不能把 false 静默改成 true。

已读取 README、通用指令、工程基线、ADR-0001、支持矩阵、任务卡/索引、验收说明及相关 PRD/报告；实际核对 JobRunner、ProjectService、Flutter 生成/分析桥、存储身份范围和 desktop main/preload/worker/renderer。发现 T026 现有导入器未提供可复用的真实设备 Inspector；本任务使用固定 Flutter 官方调试服务，未把导入报告的能力标记当作设备验证。

## 实现结果

1. [AndroidService](../../../packages/mobile-runtime/src/android/service.ts) 和 [环境发现](../../../packages/mobile-runtime/src/android/environment.ts)提供 SDK/ADB、JDK、AVD及设备列表。区分就绪、offline、unauthorized、no permissions；超时/缺工具显示真实原因，不生成假设备。扫描子进程只接收明确允许的用户/Android 环境，不继承 Provider/OAuth 密钥或 Node 注入选项。
2. 运行、模拟器启动和 debug/release APK 构建使用 [受信任启动器](../../../tooling/android/run-tool.ps1)与现有 JobRunner：展示已保存的目标、可读 Flutter argv 和完整执行计划，再审核授权；源码/目录/启动脚本/入口哈希在执行前复核。身份/项目隔离、源代码租约、持久意图、日志/退出码、取消/超时和 manual 恢复沿用现有内核。未经重新审核不重复安装或重放未知请求。
3. [开发桥](../../../templates/flutter-app/dev-bridge/bridge.dart)仅复制到所选子工程 `.dart_tool/everyonecode-android/<jobId>/`，通过单独 debug entry 导入原 main。原 `lib/main.dart` 不变；assert 内注册版本扩展并启用 Dart IO HttpProfile。release 强制使用原入口。Flutter 生成器改为按已审核模板清单生成，模板维护工具排除 dev-bridge；不把开发工具混入生成/发布工程。
4. [VM 客户端](../../../packages/mobile-runtime/src/android/vm.ts)只连接本任务文件给出的本地数字 loopback 服务，不提供任意地址输入；认证地址不返回 renderer，日志遮盖认证路径。官方 Widget Inspector 提供真实树、覆盖层选择和运行模式。每次刷新释放旧对象组，动态实例不按相同文字合并。
5. [源码定位](../../../packages/mobile-runtime/src/android/inspector.ts)使用运行清单 SHA256、Inspector 创建位置和真实 Dart AST；[Dart 桥](../../../tooling/dart/bin/bridge.dart)新增创建表达式定位。生成节点仅在 UUID 文件名和 AST 字面身份一致时复用稳定 ID，精确 ElementSelection 还要求 element/page 关系一致。导入源码可精确定位表达式，但缺稳定对象时仍标临时实例。旧源码、框架/依赖和越界路径拒绝精确映射。
6. 请求来自真实 Dart IO HttpProfile；异常/控制台来自真实进程机器日志。保存方法、去凭据/查询的 URL、状态、失败类别和观察范围，正文/headers 不保存。项目、Android 页面与所选实例可关联；这是观察范围，不冒充已确认的后端因果链。业务数据来源保留 unknown，原生插件网络未覆盖时明确说明。
7. [Android 面板](../../../apps/desktop/src/renderer/features/devices/android-panel.tsx)已接入真实 main/preload/runtime worker：`pnpm dev:desktop` → 项目控制台绑定普通/生成 Flutter 源码 → 项目预览 → **Android 设备与元素调试**。可扫描、选择、审核运行/构建、查看进度/历史/日志、切换选择/交互、定位 Dart 和读取请求。失败保留任务与恢复说明；停止尝试官方 Flutter exit 后取消本地进程，设备退出或业务写入未知时明确待核对。
8. 成功构建只有可验证的新 APK 才展示类型、路径、字节、SHA256 与安装目标；旧文件、缺输出、失败或未知退出不算成功。发布签名身份另验。本机没有生成/安装 APK，不宣称签名或原生构建已通过。

操作、协议依据和真实设备步骤见 [android-runtime-v1](../../architecture/android-runtime-v1.md)。产品默认 sandbox、版本锁及三端首发要求保持原样。

## 验收证据

最终标准命令 `node tooling/verify-task.mjs -- T028`（等同 `pnpm verify:task -- T028`）退出 **0**。最终独立轮次为 [2026-10-19T00-49-54.240Z](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/verification.json)：本地契约与消费者 **38/38，0 failed/cancelled/skipped**，源码前后指纹一致。聚合 `localResult=passed` 仅代表下表本地范围，不把外部 not_run 计为通过。

| 验收项/检查 | 实际运行与范围 | 结果 | 证据 |
| --- | --- | --- | --- |
| lint、全工作区类型检查与构建 | 标准 workspace 三命令；编译所有共享包、Node 应用和三个 Vite 入口 | passed | [构建日志](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/build.log)、[聚合记录](../../../artifacts/evidence/T028/verification.json)、[编译制品 SHA256](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/build-artifacts.json)；无 APK/安装包 |
| 固定 Dart 桥 | enforce-lockfile、analyze、编译 native exe | passed | [桥编译](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/dart-bridge-compile.log) |
| T028 契约与前置消费者 | 设备状态/扫描环境隔离、VM 控制、不可变计划、旧源码/跨身份/链接拒绝、生成/导入 Dart AST、release 不带开发工具、真实 Node exit 42 与恢复；并回归 Flutter 生成、源码导入、任务内核、核心/工作台/Git 日志契约 | passed，38/38；其中 T028 专项 5/5 | [完整日志](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/contracts-and-consumers.log)、[T028 结构化结果](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/contracts/android-contracts.json) |
| Flutter 调试桥实际服务 | 原生 Flutter Tester 中真实 VM WebSocket、官方 Inspector 选择及实例、AndroidService→Dart AST/页面范围/SQLite、真实 HTTP POST/201 与请求脱敏、关闭 VM 后拒绝请求 | passed，3 项；明确 nativeAndroid=false | [桥结果](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/real-flutter-bridge/flutter-bridge.json)、[真实 Flutter 日志](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/real-flutter-bridge/flutter-bridge.log) |
| 默认安全 Electron 启动 | 默认 `--version` 在应用初始化前退出 `2147483651`；没有执行安全启动下的 UI 断言 | not_run；启动探测失败 | [原生启动记录](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/native-desktop-ui/android-smoke.json) |
| 独立诊断桌面交互 | 实际 Electron/IPC/worker/SQLite；打开普通目录、扫描真实缺失项、构建拒绝与恢复提示、跨身份/错误命令拒绝、强制结束后重开项目。仅该测试进程带 `--no-sandbox` | passed，2 项；diagnosticOnly=true，不是安全验收 | [UI结果](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/diagnostic-desktop-ui/android-smoke.json)、[扫描截图](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/diagnostic-desktop-ui/android-discovery.png)、[失败与恢复截图](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/diagnostic-desktop-ui/android-missing-environment.png) |
| 三项任务卡完整原生验收 | 生成/导入两样本原生运行、设备选择定位/真实业务、断连/权限/构建恢复及发布桥隔离 | not_run；八项原生检查未通过 | [真实 Android 环境与检查清单](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/native-android-external/android-external.json) |
| 未完成外部项的非零退出 | 单独运行 `node tooling/verify-android-external.mjs --strict-external` | passed（守卫）；实际 exit 2，不表示设备通过 | [命令与退出码](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/native-external-strict/command.json) |
| 当前源码一致性 | 所有应用/包/模板/工具/测试源码及根依赖文件，运行前后 SHA256 清单完全一致 | passed | [运行前](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/sources-before.json)、[运行后](../../../artifacts/evidence/T028/runs/2026-10-19T00-49-54.240Z/sources-after.json) |

两张最终截图已实际打开检查，Android 入口、缺失状态、错误与恢复方式可见。原生目录选择只在返值边界提供隔离目录；其余 IPC、文件、SQLite 和后台服务真实执行，不声称手动操作系统选择器。协议夹具始终标 nativeAndroid=false；没有模拟 SDK/设备或固定 HTTP 返回值冒充真实功能。

保留的失败与修复证据：

- 首轮 `2026-10-19T00-38-40.074Z`：38 项中 33 passed、5 failed，失败是新开发桥被模板遍历带入生成结果但不在受控清单。原失败断言、日志和生成器保护全部保留。
- 第二轮 `2026-10-19T00-43-35.792Z`：模板清单修复后 38/38；桥和诊断交互通过。第三轮再完整验证最后的环境隔离/可读授权目标，以第三轮为最终证据，不拼接旧轮次凑通过。
- Flutter 桥初次失败是默认临时目录访问错误，设置独立可写测试临时目录后解决；下一次 Inspector 等帧超时，通过真实 tester 持续 pump 帧解决，保留原生 RPC 断连/超时断言。桥服务集成首次未传固定 SDK 环境而拒绝源码定位，补齐测试环境后重跑。旧失败日志位于 `artifacts/evidence/T028/bridge/attempt-*` 与 `bridge-full-service.log`。
- 诊断桌面早期测试在项目切换后仍等待旧标签、同步退出等待 debugger，以及强制重开时等待旧范围，保留失败截图/日志；修复仅限测试按实际项目布局切换、使用已确认的测试 PID 清理及核对已持久范围，未改变产品安全启动。最终两项均通过，未把这些失败轮写成通过。
- 默认 Electron 的 `--version` 在应用初始化前退出 `2147483651`（`0x80000003`）；安全启动下的 UI 断言 **not_run**。独立 `--no-sandbox` 诊断进程只证明功能交互，不解除安全运行/发布门槛，产品代码没有加入该参数。
- Android SDK/ADB、JDK、就绪设备/模拟器均未发现；生成及导入样本原生运行、客户端设备选择、真实业务请求、断开/权限恢复、原生 APK/发布桥隔离八项均 **not_run**。Flutter Tester、协议夹具、Node 进程失败样本均不算 Android 原生证据。

## 依赖、契约与继承风险

公共 EntityRef、ElementSelection、SourceLocation、Command/JobEvent 与身份/项目范围继续复用；未创建第二套对象身份或执行内核。新增 browser-safe `@everyonecode/mobile-runtime/protocol` 和 `android.execute` 的严格校验；消费者 main、preload、runtime worker、renderer、工作区构建顺序和依赖锁已集成。SQLite 复用版本化 document/JobRunner 记录，不新增破坏性迁移。

T024 的生成器模板读取、Dart AST 桥和共享日志遮盖是必要集成修复。未降低生成器受控清单、目录/源码 CAS、原失败断言或 release 要求。前置消费者复验包括 Flutter 生成、源码导入、真实任务/恢复、核心/工作台/Git 日志契约，实际结果在最终轮次记录。

继续继承 T004/T005/T024/T026 中尚无通过证据的：Android 原生工具/设备；认证 macOS/Xcode Runner、iOS 模拟器/设备/构建/签名；真实邮件、Google/GitHub/微信应用/回调/身份；未完成的真实模型/Agent/上游计费验证；Windows 安装/更新/签名、新机器与云 CI；五类工具授权样本、部署/运维/恢复及商业支付输入。T024/T026 最终消费者复验的原报告限制仍保留，不修改它们的状态。

Flutter SDK、analyze/test 已由现有和本次真实证据支持；平台 PostgreSQL/账本已有 T007/T054 的真实通过证据，不再把旧的“未安装 PostgreSQL”当成当前事实。本任务未重新验收平台数据库、外部模型或支付，不扩大这些结论。

## 未完成项与恢复

完成原生验收所需最少条件：可用的基线 JDK、Android SDK/ADB 与许可证/系统镜像、至少一个已授权设备或可启动的真实模拟器、两个真实业务样本；还需恢复锁定 Electron 默认安全启动并完成生产配置下的客户端操作。步骤已保存于协议说明，不能用配置存在或截图替代原生运行。

断开/中断后先读取历史任务和日志，核对设备应用、服务端写入和 APK；不盲重放。重启不复用旧 VM 连接、旧待审计划或执行授权。恢复源码采用原副本逐文件合并，保留用户后续修改、项目、SQLite/设计历史、运行记录及其他任务证据；不要整体复制旧工作区，不通过删除数据库或改版本号降级。`.dart_tool` 中本任务的孤立调试目录只有核对范围与任务后才可清理，未自动删除用户文件。

## 验收结论

T028 **implemented / contractReady=true（本地已验证接口范围）**。实现、可视化入口、失败/恢复及本地验证已交付；三项任务卡的完整原生验收和默认安全桌面运行仍未通过，不能标 done。未将 Flutter Tester、诊断参数、协议夹具、环境配置或跳过检查当作原生成功。

tasks.json 只更新 T028 的 status、contractReady、report，其他任务和顶层元数据保持。最终交接记录见 [handoff.json](../../../artifacts/evidence/T028/handoff.json)。T045/T066 继续严格 all_done，三端同期首发要求不变。


## 2026-10-19 连续阻塞与完成性复核

上一回合为 progress：完成 T028 实现、38/38 本地回归、真实 Flutter Tester 调试服务和诊断桌面证据，并更新报告/索引。本回合未重跑已绿套件或开始其他任务；核对 605 份源码、103 份制品与原始任务索引，字节和既有 66 个其他任务均保持。早期诊断测试进程句柄已返回终态，不把旧等待记录当作仍有活跃验收。

再次实际探测：Android SDK/ADB、JDK、AVD 和就绪设备仍缺失；Process/User/Machine 的 Android/JAVA 配置均为空。默认 Electron 仍在应用代码前退出 2147483651。生成/导入样本原生运行、客户端设备选择/真实业务和断开/权限/发布桥隔离均 not_run。该原生 Android 环境条件在原始执行及两个连续 goal 续行中持续存在；没有以诊断参数或本地通过替代它。

[当前环境与指纹](../../../artifacts/evidence/T028/continuation-audit/current-state.json)、[配置范围](../../../artifacts/evidence/T028/continuation-audit/configured-environment.json)、[逐项完成性/阻塞审计](../../../artifacts/evidence/T028/continuation-audit/completion-and-blocking-audit.json)确认 goalAchieved=false。目标按连续阻塞规则标记 blocked；T028 索引保持 implemented / contractReady=true，不改成 done。恢复条件是可用的原生 Android 工具/授权设备环境及默认安全 Electron 启动，然后执行现有样本验收步骤。源码、通过与失败证据、三端同期首发及 all_done 门槛全部保留。

## 2026-10-20 用户授权后的原生环境补齐（进行中）

用户明确授权自行下载/配置 SDK、JDK 与设备环境后，本轮继续 T028，没有启动其他任务。官方 Adoptium 元数据与 Google SDK 仓库清单、下载校验和、失败日志和安装回执保存在 [provisioning](../../../artifacts/evidence/T028/provisioning/)。实际安装 Temurin 21.0.12.1+1、Android platform 36 revision 2、build-tools 36.0.0、platform-tools 37.0.1、NDK 28.2.13676358、Emulator 37.2.12、API 36 default x86_64 revision 2 镜像；命令行工具 23.0 与 19.0 均保留。23.0 的 sdkmanager 已转发到 Android CLI，19.0 用于实际许可证接受及安装清单复核。离线解压包的本地 package.xml 使用官方远程包的路径、修订号和许可证元数据建立，未编写或替换 SDK 可执行文件。

F 盘实际出现解压写入超时，系统卷探测报告 NTFS Scan Needed；原失败日志保留，未修复/删除用户磁盘文件。后续工具放在 C 盘 EveryoneCode 开发缓存，样本放在 C:\Users\hdl\EveryoneCode-T028。同一 Flutter SDK 从 F 盘执行时不能创建 C 盘样本目录；复制同版本 SDK 到 C 盘后原生 Dart 建目录与写文件通过，关键文件 SHA256 一致，两个样本 pub get --enforce-lockfile 已实际通过。未修改系统安全策略。

官方 emulator -accel-check 返回 WHPX installed and usable；EveryoneCode_API36 已实际启动，adb shell 返回 sys.boot_completed=1、ro.build.version.sdk=36。此前从系统特性/CPU 字段推断的潜在缺项，以该实际探测结果为准。生成样本由 FlutterCodegenService 实际生成，普通样本使用标准原生工程配置及独立手写 main.dart，并通过 SourceImportService 的 directory-copy 流程导入，原文件逐字节保留。

仓库已有用户补充的固定 Electron 安装/配置脚本；本轮运行后官方锁定版本在本地应用缓存的默认安全 --version 探测通过，T028 桌面测试改为消费该既有配置。实际两项桌面检查 sandboxed=true、diagnosticOnly=false，见 [安全桌面结果](../../../artifacts/evidence/T028/provisioning/electron/native-ui/android-smoke.json)。未修改生产沙箱参数。

必要集成修复：Android 子进程将经过审核的 ANDROID_USER_HOME/ANDROID_AVD_HOME 路径显式传给受控启动脚本；Android 页面选择器读取当前 DesignEngine 的已有页面 ID/版本，生成元素须通过当前设计源码证据与页面成员关系验证，设计变更后不维持旧精确关联。新增回归覆盖跨页面、旧源码与设计失效；首次新增测试缺少契约要求的 symbolId，保留失败并修复测试输入，复跑 6/6 passed，未降低契约断言。

当前默认安全桌面已从 Android 面板审核并提交生成样本到真实 emulator-5554，正在首次 Gradle 原生构建。环境安装、依赖解析和启动日志不等同任务卡三项原生验收通过；索引暂保持 implemented / contractReady=true，完成 APK、客户端选择/请求、故障恢复与发布隔离的实际证据后再写最终结论。
