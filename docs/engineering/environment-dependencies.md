# T000 环境与外部依赖

Windows 安装后的 Flutter／Android／JDK 配置由[客户端SDK路径设置](../operations/runtime-paths.md)保存到当前profile；普通入口不读取开发仓库 `.env`。开发CLI的既有环境脚本保留其开发用途，不等于安装用户已完成 SDK 配置。

> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以[本次发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。

## 当前环境判定规则（2026-10-26）

下方 10-11／10-14 清单为历史探测，不能作为本轮缺失输入清单。后续 T024／T026／T028 已实际使用 Flutter／Dart／Java／Android SDK 与 API36 原生模拟器，T007／T054～T056／T065 已有本机原生 PostgreSQL，模型／工具也有后续真实证据；须按最新报告和当前安全配置再次核对。Windows 安装升级采用 T044 最新追加记录，不把早期已修复失败当现状。只有当前确实缺失的非 Apple 输入才提出最少补充要求；凭据使用安全注入，不输出其值。

Apple 专属环境不属于本次待索取输入；原 macOS／Xcode／iOS／签名清单仅供用户明确恢复范围且环境就绪后使用，不自动恢复或要求购买设备。真实邮件、Google／GitHub／微信授权、模型、Git／五来源 skill、Android 原生、Windows 签名／干净环境、生产目标等仍须按当前事实核查，未验继续阻止发布。

## 历史探测与原依赖要求


日期：2026-10-11；2026-10-14 复验。来源为 [environment.json](../../spikes/baseline/evidence/environment.json)、实际原型日志及 [versions.md](versions.md)。本次只检查 PATH、列名环境变量是否存在、常见 SDK 目录和本机 5432 监听；未扫描私人凭据库、历史会话或其他工程。`待提供/未配置` 不表示用户没有相关账户。

## 2026-10-14 复验

重新探测结果与 10-11 一致，**没有任何缺失项被补齐**：flutter、dart、java、adb、sdkmanager、psql、docker 仍不在 PATH；`ANDROID_HOME`、`ANDROID_SDK_ROOT`、`JAVA_HOME`、`FLUTTER_ROOT`、`BASELINE_POSTGRES_URL`、`DATABASE_URL`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`DEEPSEEK_API_KEY`、`SMTP_HOST`、`GOOGLE_CLIENT_ID`、`GITHUB_CLIENT_ID`、`WECHAT_APP_ID`、`MACOS_RUNNER_URL` 14 项仍全部未配置。仓库根 `tooling/doctor.mjs` 同向复核，退出码 2（incomplete，releaseReady=false）。因此下表状态逐项有效，无需改写：PostgreSQL、Flutter/Android、Apple Runner、签名、邮件、三种 OAuth、真实模型端点、测试账户、五类工具样本、测试部署全部仍为待提供。

## 可用的本地条件

Windows 11 x64、PowerShell 7.6.5、Node 24.21.0、npm 11.19.0、pnpm 12.6.0、Git 2.55.0.windows.3 已探测。原型独立依赖安装完成；Electron 44.7.0、React Web、TypeScript 6.0.3、Fastify 和 SQLite 3.53.4 实际验证通过。Edge 155.0.4283.45 已用于独立 Web 测试。

当前目录最初只有 76 份文档，没有适用 AGENTS.md、代码工程或 `.git`。T000 用文件 SHA256 与 67 项任务指纹保护原内容；未替用户初始化 Git。T001 可建立工作区，Git 初始化入口由 T041 处理。

## 待补齐条件与消费者

| 依赖 | 本次实际状态 / 缺失项 | 最少需要的输入或环境 | 受影响任务；可独立继续的工作 |
| --- | --- | --- | --- |
| Flutter / Dart | PATH 无命令，三处常见 SDK 目录未发现，FLUTTER_ROOT 未配置；原生 analyze/test `not_run` | 按选定 3.47.7/3.13.5 安装并校验 SDK；保存 flutter doctor/version 输出 | T024/T026/T028/T030/T045；可先做契约、分析设计与源码原型 |
| Android | java/adb/sdkmanager 不在 PATH；ANDROID_HOME、ANDROID_SDK_ROOT、JAVA_HOME 未配置；常见 Android/Java 目录未发现 | 选定 JDK、SDK API 36、NDK；SDK licenses；已授权模拟器/arm64 真机及可用 adb 设备 ID | T024/T026/T028/T045；生成/识别代码可继续，设备交互/构建不可宣称通过 |
| 远程 Apple 环境 | Windows 不能运行本机 iOS 模拟器；MACOS_RUNNER_URL 未配置；没有 Runner 测试连接 | Apple Silicon Mac、macOS 26.6/Xcode 27.0/Flutter；服务地址、认证材料、授权工作目录/信任配置、模拟器 ID、日志与制品下载路径 | T029/T030/T045/T065；可实现协议和异常模拟，真实连接/构建/调试仍待验 |
| iOS 签名 / 测试设备 | 未提供 Team ID、证书、profile、bundle ID、设备登记信息；未验证 Apple 账户 | 模拟器路径不要求发布签名；设备产物需要对应 Apple Developer 团队、签名证书/provisioning profile 与目标设备 | T030/T044/T045；模拟器验收与签名设备验收分别记录 |
| Windows 签名 | 没有已提供的产品签名配置/证书；本次未打包安装程序 | 签名证书或授权签名服务、发行身份、时间戳及安装测试环境 | T044/T045/T065；开发窗口不等于已签名安装包 |
| PostgreSQL 测试库 | psql/docker 未发现，常见安装目录不存在，本机 5432 无监听；DATABASE_URL、BASELINE_POSTGRES_URL 均未配置 | 明确为可写测试环境的 PostgreSQL 18.6 地址、数据库及受限凭据；连接 TLS/CA 按环境提供 | T007/T008/T011/T054～T057/T065；pg 客户端/事务探测脚本已准备，真实 SQL `not_run` |
| 邮件与测试收件身份 | SMTP_HOST 未配置；未提供发件域/发件凭据/可读取收件箱 | SMTP 或固定邮件 API、验证过的发件身份、测试邮箱与验证码读取方式 | T008/T011/T045；发送器、失效/重复规则可本地实现 |
| Google OAuth | GOOGLE_CLIENT_ID 未配置，未提供应用/授权回调 | 测试 OAuth 应用、client ID；平台端所需 secret、回调域/URL、测试 Google 身份 | T009/T011/T045；协议/错误测试不替代真实授权 |
| GitHub OAuth | GITHUB_CLIENT_ID 未配置，未提供应用/回调配置 | 应用及相应平台端凭据、授权回调、测试 GitHub 身份 | T009/T011/T045；账户绑定规则可独立实现 |
| 微信登录 | WECHAT_APP_ID 未配置，未提供开放平台应用/接入条件 | 对应应用 ID/secret、已允许的回调域、测试微信身份；记录应用审核/区域要求 | T010/T011/T045；不把平台接入审核误写成普通用户审批 |
| 真实模型 Provider | OPENAI_API_KEY/ANTHROPIC_API_KEY/DEEPSEEK_API_KEY 均未配置；无本任务指定测试端点 | 用户选定 Base URL、端点类型、模型 ID、测试密钥及调用额度；分别覆盖 OpenAI Chat/Responses 与 Anthropic 适配要求 | T013～T016/T038/T045/T055；可做协议分片/错误/去重模拟，无真实调用证据 |
| 登录/业务测试账户 | 没有为本仓库提供测试身份清单或测试项目权限 | 邮箱/第三方身份及模拟器/真机样例业务账号；秘密由安全渠道注入 | T011/T028/T030/T045/T066；不能制造“注册成功”的假数据 |
| 五类工具导入样本 | 未获得授权脱敏会话/skill；只核对 DeepSeek 官方产品与提交 | OpenCode/WorkBuddy/Codex/Claude Code/官方 DeepSeek Harness 的实际目标版本、用户指定读取路径和脱敏普通/压缩/中断样本 | T059～T064/T066；通用导入框架可继续，不扫描或执行历史命令 |
| 测试部署 / 支付商业方案 | 未提供部署账户、域名、测试资源或支付/币种/退款/发票规则 | 已授权测试部署配置；商业规则在相关任务前确定 | T054～T057/T065/T066；本地服务和精确账本结构可以继续，不创建收费资源或擅自发布 |

没有 C/C++ `cl` 命令，未检查每个 Visual Studio 私有安装目录。当前 SQLite 使用 Node 内置模块，已有工具链足以编译原型，无需为了 T000 安装本机 native addon 编译环境；若后续需要 native addon，在任务报告中补齐 VS/SDK/ABI 信息。

## 恢复与验证

当前可继续 T001 的工作区初始化（本次未执行该任务）。各功能任务在引入上述外部依赖时继承准确的 not_run 风险；T045/T066 发布门槛保持未通过。

工具与测试入口见 [commands.md](commands.md)。PostgreSQL 仅在明确注入 `BASELINE_POSTGRES_URL` 的测试库执行临时表/事务探测，不读取未知生产 DATABASE_URL。移动原型只有安装 Flutter 后才创建独立 scaffold；iOS 构建必须在 Runner 上执行。真实验证应补存版本、命令、退出码、日志/截图和制品 SHA256，再更新对应任务状态。

不把 OAuth secret、模型 key、数据库密码、签名私钥写入源码、文档、锁文件或证据。依赖清单只记录是否已配置及缺失字段，不记录实际值。
