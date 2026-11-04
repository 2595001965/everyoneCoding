# Flutter Mobile 生成契约 v1（T024）

固定 Flutter 3.47.7 / Dart 3.13.5，SDK 提交 `abaf9c523780a608bd46686fd5e53740a07077f8`。生成普通 Flutter 工程，包含官方模板的 Android Gradle/Kotlin、iOS Xcode/Swift、图标和 wrapper；部署下限 iOS 15。模板清单与每个文件 SHA256 在 `templates/flutter-files.json`。SDK、编译桥和本机配置不进入产品源码包。

入口：`pnpm dev:desktop` → 项目控制台绑定目录 → 设计模型选择 Android 或 iOS → 保存设计 → Flutter Mobile 工程生成。预检显示文件差异、二进制长度/哈希和冲突；应用通过共享生成事务内核提交 ChangeSet、文件日志及两平台源码映射。应用不安装或运行项目。依赖安装、分析、组件测试和只读格式检查分别准备受控 JobRunner 计划，审核后执行，读取实际退出码和持久日志；可停止任务。

## 环境与复现

SDK 从 [官方 archive](https://docs.flutter.dev/install/archive) 下载，对照元数据校验 ZIP SHA256；本任务记录在 `artifacts/evidence/T024/flutter-download.json`。安装到用户选择的位置，设置 `EVERYONECODE_FLUTTER_SDK` 为 SDK 根目录，或把其 bin 加入 PATH。开发入口可以复用本任务已校验的 `artifacts/tools/flutter-3.47.7/flutter`，不改全局环境。

```powershell
$env:EVERYONECODE_FLUTTER_SDK = 'C:/tools/flutter-3.47.7/flutter'
pnpm install --frozen-lockfile
node tooling/prepare-dart-bridge.mjs
pnpm verify:task -- T024
pnpm dev:desktop
```

分析桥使用固定 analyzer 14.5.0 / dart_style 3.1.13 和 pubspec.lock。prepare 命令执行真实固定锁安装、分析及 AOT 编译，保存源码/依赖摘要；摘要不匹配时改用当前 Dart 源码解析，不运行过时桥。桥仅把源码作为数据进行解析/格式化，不加载项目、历史命令或用户脚本。

## 支持语义

- 支持 Android/iOS DesignDocument v2，flow/grid、文本、按钮、输入、表单、列表、共享模板及实例 props/平台扩展覆盖；宽高、间距、对齐、可见/禁用、必填、最小长度、邮箱/数字校验。
- 页面有稳定 ID 和精确路由；状态按稳定 ID/JSON 字段绑定；navigate/set-state/submit 为声明式动作。选择画布不会执行这些事件。
- 文档 `platformExtensions.android.api` / `ios.api` 各自定义 baseUrl/endpoints。endpoint 含稳定 id、name、method、path、可选 resultStateId/bodyStateId/onLoad。自动加载仅允许 GET，写操作需要事件或明确重试。
- 节点扩展支持 `itemPath`、`padding`、`textScale`；根据实际 TargetPlatform 选择。Android 模拟器访问 Windows 后端应显式配置 `http://10.0.2.2:端口/`；iOS 模拟器的 localhost 指 Apple 主机，不能指 Windows。生产接口使用 HTTPS；Android 仅 debug 允许本地明文联调，iOS 声明 local networking。
- API 使用真实 dart:io HttpClient；有 loading/completed/failed/cancelled 状态、HTTP 权限/服务错误、超时、显式取消和重试。取消不证明远程写入撤销；先核对服务端结果。响应超过 1 MiB 拒绝，不把缺失值变成 0。

未知属性、动态表达式、自定义节点/布局和不支持的事件会给出节点/路径诊断，整次生成阻止，保留原设计与源码。支持生成不表示任意 Dart 工程可无损导入；已有源码识别属于 T026。

## 局部回写与身份

每个节点位于 `lib/generated/nodes/node_UUID.dart`，有由 UUID 推导的独立 Dart 函数和字面 EcNode.id。分析桥通过 analyzer AST 定位唯一函数及表达式，记录 SourceLocation 的路径、版本哈希、符号、锚点和展示行号；Android/iOS 各保存一条映射。运行时实例另使用父实例路径/列表序号的 ValueKey，不能把模板 ID 当作唯一运行实例。

三方回写仅修改已定位的生成表达式。表达式之外的手写函数/注释保持原字节，无关文件不写入；设计与手工同时改目标表达式、结构引起 import 变化、身份不唯一或语法错误时明确冲突，输出零文件差异。节点 annotation 保存在设计和对应 Dart spec，不创建第二套备注身份。实际设备选择/备注关系由 T028/T030/T031 接续。

## 公共文件补丁兼容

FilePatch 新增可选 `encoding: utf8 | base64`。缺字段沿用 UTF-8；base64 必须通过契约校验，baseHash 始终计算实际字节。PNG/JAR 明确使用 base64，生成服务和通用 ChangeSet 应用/恢复都解码为真实字节，差异界面显示长度/哈希。旧生产者继续生成无 encoding 的文本补丁；合同、ChangeSet、Web/Flutter 生成、Git/React 适配器、IPC、renderer 均纳入编译与回归。旧版拒绝未知字段，不能把二进制补丁交给尚未升级的消费者。

## 失败、容量与恢复

应用前核对设计版本、所有文件基线、身份/项目和原绑定目录；受控清单以外路径、符号链接/硬链接、越界、非 UTF-8 文本均拒绝。项目源码租约防止内部并发操作，用户项目执行仍是目录/工具策略，不是 OS 沙箱。

单文件/基线 1 MB、参与核对源码 16 MB、恢复日志读取 32 MB、最多 50 个待审核计划，沿用共享设计/存储限制。分析桥单次 15 秒；构建性检查任务 5 分钟。超限或超时保留错误，不声称已应用/已通过。格式检查只读，不批量格式化用户文件。

文件和 SQLite 使用持久恢复日志协调。失败/取消尝试恢复到应用前内容；中断后先读结果再恢复。恢复仅处理仍等于本次已应用内容的文件，后续用户修改会保留并给冲突；不自动重试远程请求。未应用计划在重启后失效。回退保留用户源码、生成基线、SQLite/历史和任务日志，不强行降级数据。

Widget 测试运行真实 Flutter tester 和 HTTP 服务，但不代表 Android/iOS 设备启动或构建通过。[Flutter 官方区分 Widget 与设备集成测试](https://docs.flutter.dev/testing/overview)。原生 Android、认证 macOS/Xcode Runner、iOS 模拟器/设备/签名仍由 T028～T030 验收；三端同期首发及 T045/T066 全部前置 done 门槛保持。
