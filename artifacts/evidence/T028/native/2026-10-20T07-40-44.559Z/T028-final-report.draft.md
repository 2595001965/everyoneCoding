# T028：Android 设备运行与元素调试执行报告

- 任务：T028；本次只续完这一张任务卡。
- PRD：V1.1，SHA256 `672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF`，未修改。
- 日期与环境：2026-10-18～2026-10-20；Windows x64、Node 24.21.0、Electron 44.7.0、Flutter 3.47.7 / Dart 3.13.5。无 Git 元数据，使用逐文件 SHA256 基线；本轮冻结 623 份源码。
- 最终状态：__FINAL_STATUS__；contractReady=true。

## 选择与实际前置核对

依赖图的可执行前沿为 T028、T030，选择补齐 Android 运行链路；没有按编号顺推，也没有开始 T030。T004/T005/T024/T026 均为 done，满足本任务依赖政策。重新读取当前索引和报告后，T024 的用户更新为 contractReady=true，原修改保留；T026 仍为 contractReady=false，其未完成共享消费者/外部验证继续继承。[原选择记录](../../../artifacts/evidence/T028/selection.json)、[当前依赖核对](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/selection-current.json)。

已读取 README、通用执行指令、工程基线、ADR-0001、支持矩阵、PRD 关联需求、任务卡、验收说明及前置报告，并实际核对 JobRunner、ProjectService、Flutter 生成/导入与 Dart AST 桥、身份/项目隔离和桌面 IPC 消费者。用户授权自行下载环境后继续完成真实原生验收；早期 implemented/blocked 结论及失败日志完整保存在[原报告副本](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/T028-report-before-final.md)，不把旧 not_run 改写为当时已通过。

## 实现结果

1. [AndroidService](../../../packages/mobile-runtime/src/android/service.ts)与[环境发现](../../../packages/mobile-runtime/src/android/environment.ts)实现 SDK/JDK/ADB、AVD 和真实设备状态，复用现有 JobRunner、受控进程树、项目范围及持久恢复。运行、模拟器启动、debug/release APK 都先展示保存的实际目标与参数，再明确授权；执行前复核目录、源码、入口及启动脚本哈希。错误、未知退出、旧 APK 均不冒充成功。
2. [受信任启动器](../../../tooling/android/run-tool.ps1)只接收明确的 SDK/JDK/Android 用户目录及 AVD 环境。配置可从现有 `.env` 的六个 SDK 路径键读取，显式进程环境优先；仅补充原来缺失的配置，原有内容保留，不修改全局环境。验证器同样消费这些路径，不把路径存在当作原生通过。
3. [assert-only 调试桥](../../../templates/flutter-app/dev-bridge/bridge.dart)仅用于隔离 `.dart_tool` debug entry，原 main.dart 不变；release 强制原入口。Flutter 官方 VM/Inspector 提供真实树、设备点选和交互/选择模式；数字 loopback、调用超时与对象组释放有边界。认证 URI 不返回 renderer，日志遮盖认证路径；发布桥隔离有 APK 正向/反向实证。
4. [定位](../../../packages/mobile-runtime/src/android/inspector.ts)通过运行清单 SHA256、Inspector 创建位置及真实 Dart AST，不按显示文字猜测源码。[页面消费](../../../packages/mobile-runtime/src/android/pages.ts)复用当前 DesignEngine 页面 ID/版本及节点成员证据。生成对象精确关联既有稳定 ID；普通导入表达式可精确定位，缺稳定对象时保留临时实例。跨项目、框架依赖、旧源码/旧设计拒绝精确身份。
5. [请求上下文](../../../packages/mobile-runtime/src/android/context.ts)保留切回真实交互后的最近明确检查范围；已观察请求不会被后续选择或来源声明改写。真实 Dart IO HttpProfile/进程日志关联项目、页面及实例；正文、headers、查询和凭据不持久化，不将观察范围冒充后端因果关系。原生插件网络未覆盖时有明确边界。
6. [严格协议](../../../packages/mobile-runtime/src/protocol.ts)支持 unknown/real/mock/mixed 四种来源声明，非 unknown 要填写依据；服务端记录当前身份、时间和脱敏依据。界面明确显示“用户声明”，不声称自动判断后端真伪；仅影响之后首次观察的记录。取消、终态、发布任务和其他项目拒绝声明。验收的业务请求全部来自真实 SQLite 服务，没有发送 mock 业务请求冒充通过。
7. [Android 面板](../../../apps/desktop/src/renderer/features/devices/android-panel.tsx)经 main/preload/runtime worker 接入：`pnpm dev:desktop` → 项目控制台打开/绑定 Flutter 源码 → 项目预览 → **Android 设备与元素调试**。扫描、目标选择、命令审核、进度、停止、历史/日志、树与设备选择、Dart 定义、请求、来源及 APK 路径/字节/哈希/安装目标均可操作。失败提供恢复说明，不自动重放安装或未知业务请求。
8. 必要消费者修复包括模板生成/维护排除 dev-bridge、Dart 桥创建表达式定位、Android 环境/AVD 参数及页面身份消费、返回运行模式后的范围保留、历史归属与来源不可回写。公共 EntityRef/ElementSelection/SourceLocation/Command/JobEvent 继续复用；未创建第二套身份、任务内核或破坏性 SQLite 迁移。

## 环境与真实样本

官方包已下载、校验并安装：Temurin 21.0.12.1+1-LTS；Android platform 36 revision 2、build-tools 36.0.0、platform-tools 37.0.1、NDK 28.2.13676358、Emulator 37.2.12、API 36 default x86_64 revision 2 镜像。cmdline-tools 23.0 与 19.0 均保留；19.0 实际完成许可证和包清单复核。离线包元数据来自官方仓库清单，未编写替代 SDK/设备。安装和失败证据见 [provisioning](../../../artifacts/evidence/T028/provisioning/local-cache-downloads.json)。

WHPX 实际可用；客户端实际启动 `EveryoneCode_API36`，设备 `emulator-5554`、API 36。固定 Flutter SDK 复制到健康 C 盘并核对关键字节；普通默认 TEMP 创建/读写已通过。SDK 激活脚本为 `C:\Users\hdl\EveryoneCode-T028\activate.ps1`，样本配置为 `C:\Users\hdl\EveryoneCode-T028\current-samples.json`。用户已有锁定 Electron 安装配置已实际消费，默认沙箱安全启动通过，无生产 `--no-sandbox` 参数。

生成样本由 FlutterCodegenService/DesignEngine 实际生成；普通样本使用标准原生模板和独立手写 Flutter 表单，再经 SourceImportService 的 directory-copy 导入，原 main.dart 字节保持。两个样本连接 [真实持久 SQLite 事项服务](../../../tooling/android/native-business.mjs)，设备通过 `10.0.2.2:43128` 访问宿主服务。数据、POST/201、HTTP 422、服务重启及审计账目均实际保存；不是固定响应夹具。[样本身份与路径](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/samples.json)、[持久结果](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/business-durable-ledger.json)。

## 验收证据

最终标准命令：`node tooling/verify-task.mjs -- T028`。__STANDARD_RESULT__。本地/原生/继承外部结果分别记录；Flutter Tester 的真实协议检查仍明确 nativeAndroid=false，不用它替代 Android 模拟器。

| 验收项 | 实际操作和结果 | 证据 |
| --- | --- | --- |
| 当前源码与消费者 | __LOCAL_RESULT__ | [最终聚合](../../../artifacts/evidence/T028/verification.json) |
| 生成与导入两个原生样本 | 客户端审核并实际 build/install/run；VM operatingSystem=android、VM PID=ADB PID、调试扩展版本均核对，passed | [生成 VM](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/generated-native-vm.json)、[导入 VM](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/imported-native-vm.json) |
| 设备/客户端选元素定位 Dart | 实际 Inspector 树和设备点选；生成 UUID/AST/page 精确匹配，导入 main.dart:51 精确源码/临时实例，passed | [生成界面](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/generated-selected-Dart.png)、[导入界面](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/imported-selected-Dart.png)、[设备选择拦截业务提交](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/selection-intercepts-real-submit.json) |
| 真请求、异常与来源 | 两样本 POST/201、持久事务，HTTP 422 与恢复；真实停服产生传输 error，重启保留 8 条，显式重试后 9 条；四种声明不回写历史、不发送模拟业务，passed | [生成请求](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/generated-real-HTTP-trace.png)、[导入请求](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/imported-real-HTTP-trace.png)、[故障恢复](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/backend-and-transport-recovery.json)、[来源声明切换](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/source-declaration-modes.json) |
| 设备断连与恢复 | 实际 adb emu kill，扫描设备数为 0、VM disconnected；客户端新审计划重启 AVD，ADB 再次就绪，passed | [断连](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/disconnected-run.json)、[重新连接](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/reconnected-environment.json) |
| 构建失败、权限缺失及恢复 | 实际无效 Dart 编译 exit 1、无制品；CAS 恢复原字节后新 debug APK/exit 0。自有隔离样本实际 Deny ReadData→UI EPERM→finally 恢复原 ACL/源码；Android release run-as 拒绝→debug 恢复→release 再拒绝，passed | [编译错误画面](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/actual-compile-failure.png)、[权限错误画面](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/permission-missing-visible.png)、[ACL 核对](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/permission-policy-restored.json)、[恢复构建](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/compile-recovery-result.json)、[设备权限恢复](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/android-debug-permission-recovery.json) |
| 调试/发布制品隔离 | instrumented debug 正向检测桥；两 release APK aapt2 均非 debuggable、零桥标记、含 ARM64/x64 AOT；实际安装/启动/PID及 run-as 拒绝，发布任务 Inspector 拒绝，passed | [生成 APK 审计](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/generated-release-apk.json)、[导入 APK 审计](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/imported-release-apk.json)、[客户端制品](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/imported-release-verified-artifact.png) |
| 当前原生记录与过期守卫 | 八项原生全部 passed，623 源码与所有列入制品的哈希复核；当前 strict exit 0，真实旧轮记录因源码过期 strict exit 2 | [原生完整记录](../../../artifacts/evidence/T028/native-acceptance.json)、[当前严格检查](../../../artifacts/evidence/T028/native-strict-current/android-external.json)、[旧记录拒绝](../../../artifacts/evidence/T028/native-stale-proof-guard/android-external.json) |

独立制品保留在 `C:\Users\hdl\EveryoneCode-T028\acceptance-artifacts\2026-10-20T07-40-44.559Z`。生成 release：49,033,618 字节，SHA256 `2f03a9288b0d31d56a72edf031b192a3a925939b211cac4b93fa573bd868801f`；导入 release：48,624,022 字节，SHA256 `e7bc03a84a650254518dfa7369789b3c5960d515e57814390dcef98d4e7e96e7`。使用验收测试签名，未声明商店/生产签名或上架通过。

初次截图在最小化窗口中取到了旧帧，原图片以 initial/terminal 名保留。随后再次实际运行同一源码，恢复测试窗口、等待渲染帧并核对可见内容，重新选择/提交后补拍，未合成或注入验收界面。[补拍会话来源](../../../artifacts/evidence/T028/native/2026-10-20T07-40-44.559Z/UI-recapture-provenance.json)。发布制品、源码、请求及错误截图均已实际打开复核。

## 依赖、失败记录与继承外部项

本次八项原生结果解除 T028 自身的 Android 环境与验收缺口，未修改前置任务结论。T024 当前 contractReady=true，T026 的最终共享消费者复验仍待其所有者确认。本轮复验了实际用到的 Flutter 生成/普通导入、Dart AST、任务内核及桌面协议消费者；不代替 T026/T046/T047/T050 的完整共享验收。

继续继承未通过的认证 macOS/Xcode Runner、iOS 模拟器/设备/构建/签名、真实账户邮件与 Google/GitHub/微信应用回调、尚未完成的 Provider/Agent/上游计费、Windows 安装更新/签名/新机器/云 CI、五类授权工具样本、部署/运维/恢复及商业支付输入。已有 T007/T054 PostgreSQL/账本真实通过证据，未再把旧“未安装 PostgreSQL”当作现状。__FINAL_EXTERNAL_RESULT__。

原生实测仅 API 36 x86_64 模拟器；ARM64 二进制已构建，但物理 ARM64 设备和 USB 授权对话框未运行。该 AOSP 镜像不使用物理 USB 授权弹窗，没有伪造拒绝；权限恢复采用真实宿主 ACL 与 Android debug/release 权限。原生插件网络、生产发行签名及其他机型继续另验，不缩减 Web/Android/iOS 同期首发要求。

保留的真实失败包括最初工具缺失、默认 F 盘 Electron 初始化错误、F 盘解压超时、临时目录问题、生成调试桥误入模板、范围在运行模式丢失、导入样本命名空间/Gradle 网络配置问题及验证用例时序失败。逐项修复后复验，未删除失败断言、降低要求或以固定响应代替业务。首次原生轮的范围缺失已修复，第二轮八项通过；新增来源声明后第三轮重新完整原生验收，旧轮不冒充当前证据。早期 ACL 恢复出现 SDDL 自动继承标记规范化，ACE/owner/group/protection/源码字节一致；本最终轮 SDDL 也逐字相等。

## 未完成项与恢复

T028 任务卡自身无剩余验收缺项。遇到断连/中断先读取已保存任务、日志、设备进程、业务事务与 APK，不盲目重放；新的运行/安装必须重新检查和授权。源码恢复使用 CAS 与逐文件合并，保留用户后续改动和 SQLite/设计/任务历史，不整体覆盖工作区或删除数据库。

F 盘曾报告 NTFS Warning / Scan Needed，本任务未修复磁盘或删除用户文件。当前 623 份源码已按哈希备份至 `C:\Users\hdl\EveryoneCode-T028\source-backups\2026-10-20T07-40-44.559Z`，无私密 `.env`；APK、SQLite 验收副本亦在 C 盘保留。SDK/JDK/AVD 和样本保留可复验；仅停止本任务自有验收应用、模拟器和服务进程。

## 验收结论

__FINAL_CONCLUSION__。索引只更新 T028 的 status/contractReady/report；其他 66 张任务及顶层字段逐项核对保持，T024 用户修改保留。T045/T066 仍为严格 all_done，未提前推进或把本任务完成当成产品首发通过。[最终交接](../../../artifacts/evidence/T028/handoff.json)。
