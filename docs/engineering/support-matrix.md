# 当前发布支持矩阵：Windows／Web／Android

> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以[本次发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。

## 当前范围与证据解释

- Windows 11 x64 客户端、React Web、Flutter Android 纳入本次；平台 API、用户门户／运营、全部共享及其他非 Apple 功能亦纳入。
- Android 已存在真实 API 36 原生模拟器、生成／导入、选择定位、业务请求、故障与 APK 证据，见 [T028 最新报告](../coding/reports/T028.md)。Flutter／Dart 和本机 PostgreSQL 后续已验证，不能把下方 T000 早期未安装状态当现状。
- Web／Android 各能力是否已通过以当前实现、最新追加报告和适用源码／制品指纹核对；任务 done 本身不替代证据。Windows 安装／更新与恢复采用 [T044 最新追加记录](../coding/reports/T044.md)，不沿用已被修复的早期失败。
- iOS／macOS／Xcode／Runner 专属能力为**暂停**；UI／能力报告应隐藏或禁用开发操作并简述原因，后台拒绝误触发。保留已有源码、设计、文档、日志及导出恢复。
- 当前逐子项能力与证据见[机器清单](../releases/windows-web-android-scope.json)及 T045／T066 聚合；只有实际验收通过的能力可以进入公开发布声明。

## T000 原始三端规划与历史环境证据

以下表格保留 2026-10-11／10-14 历史含义，其中 planned／not_run 不代表当前全部进度。旧“同期首发”由上方用户决定覆盖。

日期：2026-10-11；2026-10-14 复验确认状态无变化；执行基线：[ADR-0001](../architecture/ADR-0001.md)。开发软件为 Windows 11 x64 桌面客户端；Web、Android、iOS 是被开发项目目标，**原基线要求同期首发，当前范围已按用户决定调整**。此历史表保存原范围、当时进度和环境门槛；`planned` 表示需要实现，不能当作已支持。

## 框架与运行环境

| 目标 | 首发框架 / 工程范围 | 预览 / 选择机制 | 原生运行与构建边界 | T000 实际证据 |
| --- | --- | --- | --- | --- |
| Web | React 19.3.0、TS 6.0.3、Vite 8.3.4；从零与同类普通源码导入 | 隔离 Chromium 预览，DOM / 组件 / AST 映射 | 本地 Node 编译；首发验收以明确版本的 Edge/Chromium 为准 | 原型生产构建、Edge 155.0.4283.45 点击通过；JSX AST / 语义 API 可用；产品映射/生成/导入未实现 |
| Android | Flutter 3.47.7、Dart 3.13.5；从零及同类源码 | Flutter Widget 树与开发桥，区分模板和运行实例 | Windows + JDK + Android SDK；API 36 x64 模拟器/arm64 设备；工程 min API 24 | 官方元数据已核对，Widget 源码已保存；analyze/test/run/build 全部 `not_run` |
| iOS | 同一 Flutter/Dart 版本；从零及同类源码 | 远程 Flutter Widget/调试树、实际画面及事件；Windows 展示连接和诊断 | macOS 26.6 / Xcode 27.0 Runner；iOS 27 模拟器；部署 min iOS 15；签名设备产物另验 | 仅元数据与源码；未提供 Runner，连接/原生运行/构建/制品/签名 `not_run` |

Web 原型可运行不代表 Android 或 iOS 验证通过。Flutter Web、截图、静态设计图不替代移动端真实运行。[Flutter iOS 要求](https://docs.flutter.dev/deployment/ios)。首发声明签名设备产物时必须补齐设备/签名验收，不能以模拟器构建替代。

2026-10-14 复验：Web 与 Windows 最小窗口证据已用当前机器重跑并刷新（`npm run verify` 8 项 passed、PostgreSQL not_run）；Android/iOS 六项仍为 `not_run`，本表三端状态与首发门槛均未改变。

## 逐项产品能力（两种入口均验）

| 能力 | Web 当前 / 责任任务 | Android 当前 / 责任任务 | iOS 当前 / 责任任务 | 首发通过要求 |
| --- | --- | --- | --- | --- |
| detect 识别 / analyze | planned：T025 | planned：T026 | planned：T026 | 普通源码、框架/版本/入口有依据；未知项有原因 |
| render 设计 / 生成 | planned：T021～T023 | planned：T021/T022/T024 | planned：T021/T022/T024 | 界面可继续编辑；需求/界面/技术三确认绑定版本 |
| select 对象 / 备注 | planned：T027/T031 | planned：T028/T031 | planned：T030/T031 | 真实元素或 Widget 实例可选，有稳定 ID/备注与来源 |
| locate 源码 / 后端 | planned：T027/T033/T034 | planned：T026/T028/T033/T034 | planned：T026/T030/T033/T034 | 可定位可靠源码；多候选/不可靠映射必须显示 |
| edit 局部回写 | planned：T023/T037/T038 | planned：T024/T037/T038 | planned：T024/T037/T038 | 变更集保留无关源码，更新资料并完成回归 |
| run 真实联调 / 日志 | planned：T027/T038/T039 | planned：T028/T038/T039 | planned：T029/T030/T038/T039 | 事项管理样本连接真实业务后端，请求/错误/日志可关联 |
| build 可复现制品 | 仅 spike Vite 构建 passed；产品 T023/T044 | 产品及 spike `not_run`：T024/T028/T044 | 产品及 spike `not_run`：T024/T029/T030/T044 | 固定环境、命令、退出码、制品 SHA256；设备安装目标可说明 |
| 记忆 / 上下文 / 流程 | planned：T018～T020/T031/T035～T038 | 同左 | 同左 | 每端备注、记忆关联、上下文清单和确认流程可操作 |

T000 没有返回一个虚假的全 true ProjectAdapter capabilities 对象。后续适配器必须独立返回 `detect/render/select/locate/edit/run/build` 的状态、原因及适配版本，不能用“可渲染”推断“可编辑”。

## 支持范围的具体限制

- 首发 Web 回写范围是受支持的 React TSX 组件和显式路由/绑定。动态生成、封闭 Shadow DOM、跨源 iframe、第三方不可编辑代码等在 T027 的具体能力报告中降级，不承诺任意框架可拖拽回写。
- 首发移动回写范围是受支持 Flutter Widget/路由/事件和已识别源码。原生 Kotlin/Java/Swift 项目、混合原生视图、依赖专有插件的组件先提供源码/资料查看和明确识别结果，不冒充 Flutter 完整能力。
- 列表实例与源码模板分开，备注不能因显示名相同而误绑定；外部代码修改后失效映射进入待关联状态。
- 用户项目后端是独立的 Fastify 业务服务，样例采用事项管理（列表/详情/创建/状态切换/简单权限）。平台账户和余额 API 是另一域，不能当作样例业务后端。

## 当前联合验收门槛

T045／T066 读取当前独立子项、原验收／平台／证据映射；所有纳入前置真实通过，含暂停 Apple 的历史父项不机械 all_done。Web／Android 分别执行从零创建和已有源码导入、真实对象选择/备注、资料关联、前后端实施、局部修改、Bug 复现/修复、构建。每项保存源码/设计版本、环境版本、操作、真实请求/日志、截图或录屏、退出码、制品哈希；包含失败、取消、断线和缺字段路径。原 iOS 的 Windows 到 Runner 认证／结果获取／失败诊断（DEBUG-11）另列暂停，非 Apple 共享认证／执行／取消／恢复仍验。

T000 完成只解除工程决策的前置依赖；本矩阵中的 planned/not_run 由相应功能任务补证。Apple 暂停不阻断本次；Android 原生和其他纳入项缺失／失败仍阻断。[实际原型报告](../coding/reports/T000.md)、[外部依赖](environment-dependencies.md)。
