# 远程 Apple 构建协议 v1（T029）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

日期：2026-10-20。入口：Windows 工作台 → 项目控制台打开普通源码 → **远程构建**。T029 负责构建/日志/制品与恢复；iOS 画面、设备运行和元素选择仍属于 T030。本机没有认证 macOS/Xcode Runner，当前只有本地契约、真实进程/HTTP 与桌面验证，不能宣称 iOS 原生验收通过。

## 运行与配置

在已授权 macOS 开发环境安装项目锁定的 Node、Flutter、Xcode、CocoaPods，完成 Xcode 许可及所需 iOS 组件安装。在该环境编译 `packages/contracts`、`packages/remote-build`、`apps/build-runner`，设置 `BUILD_RUNNER_TOKEN`（至少 16 字符）、`BUILD_RUNNER_ROOT`（独立持久目录）、`BUILD_RUNNER_ID`、`FLUTTER_BIN`、`XCODEBUILD_BIN`，运行 `node apps/build-runner/dist/server.js`。

服务缺 Token 直接停止，无默认凭据；生产入口始终要求 macOS，不支持通过环境变量绕过。默认 `BUILD_RUNNER_HOST=127.0.0.1`、`BUILD_RUNNER_PORT=4321`，经 HTTPS 反向代理提供给 Windows。远程 HTTP、URL 中账户密码/query/fragment 和跨域重定向均拒绝；本机 loopback HTTP 仅用于受控验证。此任务没有自动部署代理、开端口、创建资源或公开发布服务。

桌面输入 Runner 地址、项目内相对目录和 Token，然后探测能力。Token 保留在后台进程内存，保存后输入框清空，不写配置/日志；重启后重新输入。非秘密配置、提交意图和任务历史保存于客户端 `storage/remote-builds/`，按原有 identityId/projectId 派生隔离文件名。Runner 变更后不能拿原任务 ID 查询另一个服务，必须恢复原地址。

Runner 运行的是项目代码及原生构建脚本，使用专属开发账户、授权源码与隔离构建目录。固定 argv 和工作目录不等于操作系统沙箱。签名钥匙串、证书及 provisioning profile 由该 Runner 管理，不经客户端上传；未配置签名时，设备 IPA 构建会以实际工具错误失败。

## 固定构建类型

| 类型 | 相对目标与实际命令 | 成功制品 |
| --- | --- | --- |
| flutter-ios | Flutter 根目录（通常 `.`）；`flutter build ios --simulator --debug` | `build/ios/iphonesimulator/*.app` 经系统 ditto 打包的 ZIP；只适用于模拟器 |
| flutter-ios-release | Flutter 根目录；`flutter build ipa --release --export-method development`（API 可选其他公开 exportMethod） | `build/ios/ipa/*.ipa`；由 Runner 签名配置决定可安装设备，必须另行实机验收 |
| xcode-archive | 如 `ios/Runner.xcworkspace`；`xcodebuild archive -workspace … -scheme … -configuration Release -destination generic/platform=iOS -archivePath build/EveryoneCode.xcarchive` | Archive ZIP；它不是可直接安装的 IPA；后续导出由明确配置的 Apple 流程完成 |

可选 flavor/scheme 作为单独 argv；不接受任意工具、shell 文本或输出目录。旧 extraArgs 仅允许 Xcode 的 `-quiet`，Flutter 拒绝 extraArgs。旧客户端使用 `ios` 作为 Flutter 工作目录、绝对路径或随意 flags 会收到错误，必须改为项目内真正 Flutter 根目录。公开 build kind 名称保留，类型及消费者均已同步。

官方依据：[Flutter iOS 构建](https://docs.flutter.dev/deployment/ios)、[Flutter iOS 环境](https://docs.flutter.dev/platform-integration/ios/setup)、[Apple xcodebuild 命令说明](https://developer.apple.com/library/archive/technotes/tn2339/_index.html)、[Apple ditto 打包示例](https://developer.apple.com/documentation/Security/customizing-the-notarization-workflow)。Xcode 的 archive 与 exportArchive 是不同流程，不能把 `-exportMethod` 直接塞进 archive 命令。平台运行环境仍以实际 Runner 探测和原生证据为准。

## 快照与制品

上传整个绑定项目，projectDir 始终相对同一快照；避免客户端截取 ios 子树后 Runner 再找一次 ios 的错误。快照按稳定路径排序，文件以 base64 保留原字节，最多 2,000 文件、32 MiB 源字节、单文件 8 MiB。依赖/输出、Git、设备桥、`.everyonecode`、常见凭据和本机 Flutter 生成配置不上传；大文件不会无提示漏传。未知自定义文件中的业务秘密无法自动判断，提交前应按项目资料范围检查源码。

路径只允许规范相对形式，拒绝绝对路径、`..`、反斜杠、别名、大小写重复、符号/硬链接；服务端再次校验结构、容量与凭据文件。每个任务新建独占 snapshot 目录，不复用旧输出。构建退出 0 后仍须找到预期目录、有效 ZIP/IPA，计算字节数和 SHA256；缺制品是失败。设备签名错误保持实际日志及退出码，不以无签名文件代替。

制品 GET 需同一认证，服务端核对已登记名称和当前字节；客户端下载时再次核对大小和 SHA256，原子范围为单次校验后的独占保存，不覆盖用户修改。界面“下载并校验”将结果保存于客户端管理目录的 scoped downloads 并显示实际路径。最多 512 MiB/件；不自动安装、上传商店或运行下载结果。

## 幂等、断线和持久状态

`POST /v1/builds`：`{schemaVersion:1, params, snapshot}`；clientJobId 是幂等键，绑定完整参数和快照摘要。完全相同提交返回同一 runnerJobId，内容不同返回冲突。先落盘意图，再启动进程。每个 Runner 根目录只有一个活进程持锁；损坏去重记录阻止启动，不能悄悄忘掉任务。

`GET /v1/capabilities` 仅在实际 macOS 与工具探测成功时暴露相应 kinds；Windows 上为空。`GET /v1/builds/:id` 查询状态，`GET …/logs?after=…&limit=…` 读取日志，`DELETE …/:id` 请求取消，`GET …/artifacts/:name` 下载。日志 offset 为 JavaScript UTF-16 字符偏移（沿用 v1 字段 logBytes，界面不把它解释为 UTF-8 网络字节），最多保存 1,048,576 字符，逐页上限 100,000 字符。界面使用 Runner 返回的 nextOffset，不使用含本地文字的展示日志长度。

桌面提交前持久化 unknown 意图；连接断开或响应未知时保留原 ID。重启不重发请求，重新输入 Token 后点历史任务→断线后恢复。任何身份/项目未知的 ID 都不能从桌面查询或下载；响应必须匹配原 ID。最多保存 100 条项目任务，达到上限明确要求先保留 journal 后整理，不自动删除历史。

Runner 重启将 queued/running 置 unknown，保留日志、快照和执行次数；不根据历史 PID 杀进程，不自动重新执行。unknown 占用容量并拒绝盲取消，管理员须在 Runner 检查当前进程、输出与副作用，备份记录后处理。已完成记录保持原状态。桌面未知任务阻止新提交；查询后才能继续。服务端取消/超时会终止所属进程组，等真实 close 后才标记终态；取消不代表远程脚本已发生的外部副作用撤销。

明确的 4xx 提交拒绝保存为 failed（没有冒充远程构建成功）；连接中断、5xx、无法验证的响应保存为 unknown。界面提交中或结果未知时阻止新任务，读取历史/恢复结果后再解除。Runner journal 写入失败会阻止进程启动并暴露 PERSISTENCE_FAILED；修复存储和核对记录前不继续执行。

构建子进程只继承工具链所需环境，Runner API Token 不进入环境。日志按流边界处理 split token 和 PEM 段，再持久化脱敏内容；超长行省略以限制内存。通用遮盖不承诺识别任意项目秘密。旧 v1 终态记录可读取；旧活动记录转 unknown，旧缺摘要记录不能重提，只能查原状态。没有更改核心 EntityRef/Command/JobEvent 或 SQLite 迁移。

## 验证与恢复

`pnpm verify:task -- T029`：lint、全工作区 typecheck/build、Runner/任务内核/项目/核心消费者、默认沙箱 Electron 构建面板及契约/工程界面，保存在独立时间目录并比对验证前后源码哈希。`--strict-external` 在外部未通过时退出 2，不把 not_run 算作 passed。

配置 `MACOS_RUNNER_URL`、`MACOS_RUNNER_TOKEN` 后，`node tooling/verify-remote-build-external.mjs` 可在指定开发 Runner 构建标准 Flutter 模拟器工程、验证同键去重并下载校验制品。它先保存 remote-intent.json；若中断，先用原 ID 查结果，不能再次运行脚本当成自动恢复。设备签名/安装及 T030 的真实 iOS 交互仍须单独验收。

本地 Node 执行夹具在结果中明确 nativeApple=false，其 `.ipa` 扩展只用于制品传输协议测试，内容写明非 iOS 构建。生产 Runner 的 Windows 拒绝路径通过实际桌面/HTTP 验证，不能算 Apple 构建成功。保留所有失败轮次；撤销时逐文件比较任务开工备份，不覆盖后来用户修改，不删 SQLite/远程 journal/用户源码。
