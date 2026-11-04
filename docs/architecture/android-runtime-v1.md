# Android 设备运行与调试（T028）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 项目控制台打开/绑定 Flutter 普通源码或生成项目 → 项目预览 → **Android 设备与元素调试**。子工程目录填相对于绑定目录的路径，根应用填 `.`。

## 工具与执行

后台读取 `ANDROID_SDK_ROOT`、`ANDROID_HOME` 或 `%LOCALAPPDATA%/Android/Sdk`，查找 platform-tools/ADB、Emulator/AVD、`JAVA_HOME`/PATH 的 Java。`adb devices -l` 区分 device、offline、unauthorized、no permissions；扫描失败显示原因，不生成假设备。SDK 许可证、镜像、虚拟化与依赖安装由 SDK 管理器/项目控制台显式处理。Flutter/Dart 保持 ADR-0001 固定版本，不自动升级。

选择设备/AVD后，检查运行、启动模拟器、调试 APK 或发布 APK 的命令，再审核并授权实际 argv/cwd。界面展示从已保存计划解码的原始 Flutter 参数、设备和目录；后续修改输入框不会改写该计划。扫描进程只获得明确需要的用户/Android 路径环境，不继承 Provider/OAuth 密钥或 Node 注入选项。命令在既有 JobRunner 中执行，使用受信任 PowerShell 启动器注入明确的 SDK/JDK/Git 环境，继承原生 Windows 进程树控制、超时、取消、持久退出码与恢复。此策略不是操作系统文件/网络沙箱。任务最多一小时；中断后的安装、设备进程和业务写入结果需要核对，不能自动重试。

调试入口只创建在选定子工程 `.dart_tool/everyonecode-android/<jobId>/`，原 `lib/main.dart` 与用户源码保持原字节。独占写入的 entry 导入原 main 和调试桥；桥只在 assert 内启用 Dart IO HttpProfile 和版本扩展。源码、入口和受信任脚本的哈希在授权前复核；失效计划和目录链接拒绝执行。发布构建强制使用原 `lib/main.dart --release`；不从调试入口构建。SDK 构建脚本本身是用户项目代码，授权会运行它。

## 调试协议与对象

固定 Flutter 的 `--vmservice-out-file` 将带认证码的 VM 地址写入私有工作目录；后台只接受数字 loopback 的 HTTP/WS，无任意地址入口。认证地址不返回 renderer，持久进程日志遮盖 VM 认证路径。Flutter `ext.flutter.inspector` 提供真实 Widget 树、设备选择覆盖层和元素选择；运行模式关闭覆盖层。对象组在刷新时释放，实例 ID 不作为长期身份。

创建位置必须位于本次源码清单内，通过真实 Dart analyzer 定位创建表达式，并复核运行前/当前文件 SHA256。源码变化、框架/依赖、项目外文件或不可解析表达式不能成为精确映射。生成节点只在文件 UUID 与 AST 字面身份一致时复用既有 ID；精确 ElementSelection 还要求本地 element/page 关系匹配。普通导入对象可精确定位源码，但没有稳定对象时保持临时实例，不伪造持久身份。页面从当前项目 Android 页面中明确选择。

Dart IO 的 HttpProfile 来自真实传输，只保存方法、去凭据/查询的 URL、状态、失败分类与观察范围，正文、headers、敏感查询和认证码不持久化。相同请求按 VM 请求 ID 更新；页面/实例是观察范围关联，不冒充已确认的后端因果链。业务来源默认 unknown；当前身份可对正在运行的 debug 会话声明真实、模拟或混合，并填写依据。客户端明确显示“用户声明”，保存声明人/时间及脱敏依据；声明不代表自动核验后端内容。请求及日志保留首次观察时的声明，后续切换不改写历史。取消/结束、发布构建或其他范围不能修改声明；原生插件网络未覆盖时不声称完整。Inspector 或 HttpProfile 断开/不支持有可见错误/边界记录。

停止会尝试官方 `ext.flutter.exit`，再取消本地受控任务；断连可能使设备退出结果未知，需在设备关闭应用并核对业务请求。重启可读取 SQLite 中的历史任务、运行清单和请求记录，不恢复旧 VM 授权或自动重新安装。APK 只有实际成功任务且输出可验证时展示路径、字节、SHA256、类型与安装目标；旧制品和退出码未知不算构建成功，发布签名身份另验。

## 复验与真实设备验收

生成设计的页面直接读取当前 DesignEngine 的页面 ID/版本；节点还必须属于所选页面，并具有当前源码哈希的有效映射。普通源码可以精确定位 Dart 创建表达式，没有稳定对象证据时继续显示临时实例，不按文字猜测关联。关闭 Inspector 选择覆盖层后保留最近明确选择的检查范围，供真实交互中的请求/异常关联；这不是仍有效的 Inspector 对象句柄或后端因果关系。已观察请求保留第一次记录的范围，之后选择其他元素不会改写历史归属。

本地开发和 T028 验证可从 `.env` 读取 ANDROID_SDK_ROOT、ANDROID_HOME、ANDROID_USER_HOME、ANDROID_EMULATOR_HOME、ANDROID_AVD_HOME、JAVA_HOME、EVERYONECODE_FLUTTER_SDK，显式进程环境优先；验证器只加载这些 SDK 路径。受控模拟器命令显式携带已审核的 Android 用户目录、模拟器配置目录和 AVD 目录。`ANDROID_EMULATOR_HOME` 可独立设置，未设置时显式使用 `ANDROID_USER_HOME`，确保 SDK 探测与实际启动读取同一份模拟器配置；PowerShell 启动器以已保存的 `-EmulatorUserRoot` 为准。SDK 下载、许可证、版本和哈希应保存为安装证据，配置存在仍不等同原生验收通过。

若 API36 模拟器在启动中停滞或出现 System UI ANR，先保存真实启动日志、boot_completed、UI 树及系统 ANR 记录。特定主机上的兼容设置可在上述模拟器配置目录的 `advancedFeatures.ini` 中显式设置 `Vulkan=off`，并使用冷启动。主机 GLES 兼容时可使用 `hw.gpu.mode=host`；软件渲染需单独核对 CPU 压力，SwiftShader 启动成功也不能代替应用运行健康检查。此配置不改变其他主机的默认渲染模式，也不代表 Vulkan 应用已验收。修改前停止实际模拟器并备份原配置，不清空用户数据或删除已有快照。仅创建配置文件不够，必须从启动日志确认用户配置被读取、Vulkan 的最终生效值关闭，再在原启动时限内检查真实设备与应用。不自动点击 Wait、不将 ADB online 当作 Android 已完成启动。参照 [Android 官方排障说明](https://developer.android.com/studio/run/emulator-troubleshooting)与[模拟器配置目录变量](https://developer.android.com/tools/variables)。

`pnpm verify:task -- T028` 保存独立时间目录，运行 lint、typecheck、build、契约与消费者、真实 Flutter Tester VM/Inspector/HTTP、桌面入口和外部环境探测。`--strict-external` 对未通过项返回非零。Flutter Tester 的结果明确 `nativeAndroid=false`；协议夹具不计入设备/构建通过。若默认 Electron 在应用代码前退出，保存默认启动失败；独立 `--no-sandbox` 诊断进程只能证明功能交互，不解除安全启动或发布门槛，产品启动配置保持原样。

完整 T028 原生验收仍须执行：

1. 用同一事项管理业务后端准备从设计生成和从普通源码导入的两个 Flutter 样本，记录输入版本和文件哈希。
2. 配置基线 JDK、Android SDK/ADB、许可证、镜像及授权设备；在桌面扫描并分别运行两个样本，保存实际命令、退出/运行状态、设备型号/系统版本和画面。
3. 开启选择模式，确认点选不会提交；从设备与树中选择表单/按钮，核对 Dart 路径、表达式、SHA256及运行实例；切回真实交互，提交表单并同时保存 HttpProfile 与业务后端请求/持久结果。不能以客户端固定返回值替代后端。
4. 手动断开/重新连接实际验收设备；真机验收需核对 USB 授权拒绝，模拟器记录该授权机制是否适用。分别复现实际源码/SDK 权限缺失、真实编译失败与恢复，再次运行。未运行的真机/机型验证继续列为外部项，不以模拟器协议夹具替代；日志和未知副作用保留，不丢资料或盲重试。
5. 分别构建/安装调试 APK 和发布 APK，保存命令、退出码、制品 SHA256与安装目标；验证发布包不可调用 `ext.everyonecode.version`/Inspector，不含调试入口或特权桥。签名身份与发行适用性独立记录。

没有这些真实证据时状态最多 implemented；T045/T066 的 all_done 与 Web/Android/iOS 同期首发要求不变。

原生验收记录使用 `artifacts/evidence/T028/native-acceptance.json`：包含八项实际操作、隔离样本、真实 VM Android/PID、SQLite 持久结果、制品及当前源码 SHA256。`node tooling/verify-android-external.mjs --strict-external` 复核这些证据和哈希；记录缺失、文件变化或源码过期均不能通过。SDK/设备扫描成功本身不授予验收通过。API 36 x86_64 模拟器的通过不外推到 ARM64 真机、USB 授权对话框、生产签名或 iOS；具体本轮结果以 T028 报告为准。

协议依据：本地固定 SDK 的 `packages/flutter_tools/doc/daemon.md`、`resident_runner.dart`、`widgets/widget_inspector.dart`、`foundation/binding.dart` 和 Dart `io/network_profiling.dart`；官方参照 [Flutter daemon](https://github.com/flutter/flutter/blob/master/packages/flutter_tools/doc/daemon.md)、[WidgetInspectorService](https://api.flutter.dev/flutter/widgets/WidgetInspectorService-mixin.html)。具体行为已对照本地固定版本，未用 master 文档替换版本锁。
