# iOS 远程运行、选择与构建（T030）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

状态：实现及本地契约可验证；真实 macOS/Xcode/iOS 运行、签名与三端首发验收仍待执行。Windows/Android/Flutter Tester 的结果不计作 iOS 原生通过。

## 使用入口

1. `pnpm dev:desktop`，在项目控制台打开或导入含 `pubspec.yaml`、`lib/main.dart`、`ios/` 的 Flutter 工程。生成工程使用既有 Flutter 生成入口，普通源码不需要专有清单。
2. “远程构建”保存原有 Runner URL、项目相对目录和 Token。远程必须 HTTPS；HTTP 只允许数字 loopback/localhost。Token 仅在受控后台内存，重启需重新输入，绝不上传到用户工程。
3. “项目预览”→“iOS 远程运行与元素调试”→扫描设备。Runner 使用真实 `xcrun simctl list devices available --json` 发现可启动 iOS 模拟器；`flutter devices --machine` 补充已连接 iOS 真机。Windows Runner 明确返回无 Apple 设备。
4. 选择目录和目标，展开运行影响，勾选本次授权并启动。Runner 复制完整快照至独占目录，以 `flutter run --debug --machine --track-widget-creation -d <id> --target=<isolated entry>` 实际构建/安装/运行；休眠模拟器先执行 `simctl boot` 和 `bootstatus -b`。真机需预先配置配对、信任、Developer Mode、开发者签名。固定命令、状态、退出码、日志、原会话 ID 均可查看。
5. 刷新画面；切换选择/交互模式，读取 Widget 树并选定实例，定位 Dart 定义。选中实例本身不执行点击/提交；交互模式才允许显式点击或向唯一、非密码、可编辑文本框输入。输入正文不进入操作 journal。依赖插件的原生控件、系统键盘/原生弹窗不承诺能通过 Flutter 元素树操纵。
6. 表单连接项目自身真实后端；“iOS 交互模式与请求”读取 Dart IO HttpProfile。记录仅保存脱敏方法/地址路径/状态与实际观察实例，正文、headers、查询参数不进入请求记录；未核验来源明确为未知，原生插件网络不在此覆盖范围。时间是观察时间，实例是检查范围，不推断业务因果链。
7. 停止原会话，使用既有 Flutter/ChangeSet 修改元素并查看差异，再显式重新运行。旧运行不会自动热重载本地文件。上传快照或本地代码变化会拒绝旧定位，生成对象必须同时匹配当前 iOS 页面成员、设计 source revision 和真实 Dart AST 才获得 stableId；普通导入保留临时实例，不按同名文字猜测。

## 构建与安装目标

同一“远程构建”入口复用 T029：`flutter-ios` 是 `flutter build ios --simulator --debug`，下载验证的 `.app.zip`，仅用于 iOS 模拟器；`flutter-ios-release` 是 `flutter build ipa --release --export-method <configured>`，下载签名 `.ipa`。签名身份、Keychain 和 profile 留在 Apple Runner。Archive 也继续使用原有受限流程。退出 0 但没有制品不算成功；下载核对 SHA256 和字节数。

release 构建从本地原始快照进入独立 T029 工作目录，不包含本次隔离 debug 入口或桥。模板清单生成器继续排除整个 `dev-bridge/`。不能将模拟器包当作真机 IPA，不能声称拥有商店/生产分发签名。没有签名时可验证模拟器，设备产物单独保持 not_run。

## 协议与持久恢复

`packages/mobile-runtime/src/ios/protocol.ts` 是唯一 v1 请求/响应定义，renderer 只引用纯协议；主进程验证可信窗口与 identity/project，utility worker 执行文件/网络操作。EntityRef、ElementSelection、SourceLocation 继续使用核心模型。

Runner 的认证 API：

| 方法/路径 | 行为 |
| --- | --- |
| GET `/v1/ios/devices` | Apple 工具和设备诊断 |
| POST `/v1/ios/sessions` | 版本、原 sessionId、目录、设备、时限、既有 BuildSnapshot；先持久意图后执行 |
| GET `/v1/ios/sessions/:id` | 查询原状态、脱敏日志、快照 hash、最近交互结果 |
| POST `/v1/ios/sessions/:id/control` | `{operationId,operation}`；仅 inspect/frame/tap/text/stop，不提供任意 VM RPC 或 shell |

原 sessionId 绑定参数和规范化快照摘要；相同内容返回原状态，冲突拒绝。一次只允许一个活动或 unknown iOS 会话，防止模拟器/设备的并发应用互相覆盖。tap/text 的 operationId 在 VM 调用前持久化，同键同内容完成后不重放；pending/unknown 或不同内容拒绝。网络自动重试始终禁用。

Runner journal 位于 `BUILD_RUNNER_ROOT/ios-runtime/`，具有独占目录锁；重启活动会话变 unknown，原 VM 认证 URI 和旧 PID 不持久化，不按旧 PID 盲杀。桌面 journal 按 identity/project 保存原 Runner URL、目录、快照/源码 hash 和会话结果，重启保留 ID，清除 Token 和临时画面/实例。旧 Runner 或跨身份、项目、目录结果不能混用。

断线时先“读取 iOS 持久历史”，重新配置原认证连接，再“按原 ID 查询与恢复”。未知交互查看 `interaction` 并核对真实后端结果，不能用重新点击当作恢复；unknown 原生进程先由 Runner 操作者核对。停止等到进程真正关闭后才成为 stopped；运行中的业务写入不能宣称撤销。存储失败停止进程并保留 unknown，不能在没有意图记录时继续启动。

模拟器画面由 `simctl io <id> screenshot` 取得；新 iOS 真机的 Flutter native screenshot 不可用，使用官方 Inspector screenshot 的实际 Flutter 渲染树，界面明确不含原生覆盖层及刷新时间。每张图片验证 PNG/容量，调试 URI只留在 Runner 内存；只连接数字 loopback VM，并核对 VM operatingSystem=ios、桥 target=ios/debugOnly/schemaVersion。

## 验证与尚未执行的 Apple 验收

`pnpm verify:task -- T030` 运行冻结源码的 lint/typecheck/build、契约/前置消费者、真实 Flutter Tester 调试桥、默认沙箱 Electron UI、T029 构建 UI 和 Android 消费者。Tester 的真实输入/点击/HTTP/SQLite/AST/画面能证明共享机制，但输出始终 nativeApple=false。

`pnpm verify:task -- T030 --strict-external` 在 Apple 检查未全部通过时返回非零。可配置 `EVERYONECODE_IOS_VERIFY_CONFIG` 指向私有 JSON：`runnerUrl`、`token`、`samples`（恰好一个 kind=generated 和一个 kind=imported，各含 root、projectDir、deviceId、sourcePath）。该文件明确授权运行这两个隔离样本；不得写入仓库。`node tooling/verify-ios-external.mjs --strict-external` 实际探测 Apple 工具链、上传、运行、选择和取图，先保存 native-intents.json；中断后先查原 ID，不能重跑同一目录覆盖意图。

此自动子集不冒充全部验收。Apple 环境还必须通过以下真实界面步骤并保存当前源码、命令/版本/退出码、制品 hash 和截图：

1. 两个样本分别读取和选择 iOS 元素，客户端 Dart 定义为 exact；生成 stableId 与设计页匹配，普通导入没有稳定身份时明确临时实例。页面显示实际画面、加载/403/网络错误。
2. 选择模式点击不产生提交；交互模式输入并提交，客户端实际请求与后端持久数据库核对成功。通过现有 ChangeSet 改一个元素并重新运行，确认新内容和无关文件保留；旧定位必须拒绝。
3. 运行期间断开真实 Runner，客户端显示断线；恢复查询原 ID、核对设备和业务，不重复提交。真实无效 Dart 引起编译失败并显示日志；按 CAS 恢复后新运行通过。
4. 模拟器构建、制品下载/解包/安装与 hash 核对；无有效签名时真机/IPA 明确失败。用户配置签名后另验真机启动和 IPA，检查 release 不含 debug 桥。

对应记录未取得时，外部检查仍 not_run/incomplete，T030 保持 implemented；不自动修改 T029 或其他任务状态。T045/T066 严格等待全部前置 done。

官方依据（执行时核对本地固定 SDK）：[Flutter Inspector](https://docs.flutter.dev/tools/devtools/inspector)、[Flutter iOS 环境](https://docs.flutter.dev/platform-integration/ios/setup)、[EditableTextState.updateEditingValue](https://api.flutter.dev/flutter/widgets/EditableTextState/updateEditingValue.html)、[Apple Simulator 工具](https://developer.apple.com/videos/play/wwdc2019/418/)。锁定 SDK 的 `ios/devices.dart` 明确 iOS 17+/CoreDevice 不支持原生 screenshot，`widgets/widget_inspector.dart` 提供 screenshot 服务扩展；本地真实 Tester 已调用该扩展。
