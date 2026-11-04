# EveryoneCode

当前发布范围：**windows-web-android-v1（2026-10-26）**，源码版本 **0.1.0**。交付 Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能；iOS／远程 macOS／Xcode／Apple 签名专属开发与验收暂停。已有 Apple 源码／资料可读和导出恢复保留，恢复须用户明确决定且环境就绪。范围、全部任务／需求／平台与证据映射见[统一清单](docs/releases/windows-web-android-scope.md)及[机器清单](docs/releases/windows-web-android-scope.json)。

`verify:task -- Txxx` 默认读取当前范围并运行该任务当前本地检查；T045／T066 默认执行证据聚合。`node tooling/verify-release.mjs s1|full --run-local` 运行全部纳入本地检查，`--run-external` 运行具备执行器的当前真实外验，`--check=<检查ID>` 只重跑指定纳入项。`Txxx.ui` 对应任务 UI，原验收子项以 `Txxx.acN.current`／`Txxx.acN.apple` 映射；实际 ID 以 JSON 清单为准。历史验证器仅通过 `--historical` 显式复现，当前 Apple 执行仍拒绝，不借历史入口恢复范围。

用户本轮后续回复“暂无，跳过，继续推进任务”，只表示暂不等待正式发布／签名／真实登录所需外部输入，继续独立开发和验证；不表示免验、验收通过或实际已发布。这些纳入项保持真实 not_run／failed 并继续阻止最终发布，Apple 专属暂停清单保持独立。

以下功能使用说明保留各任务原契约；涉及 iOS 的开发操作和旧“前置全部 done／三端同期”表述按当前范围覆盖，不代表 Apple 已验收或产品已发布。

桌面账户（T011）：在“账户设置”使用邮箱、Google、GitHub 或微信入口，管理绑定、刷新和退出。系统浏览器通过固定门户 `/auth/desktop` 回调自动返回；客户端仅保存 Windows 加密会话。默认本地免登录；登录后可选择独立账户资料，或核对项目及资料清单后迁移本地身份。配置 `EVERYONECODE_PLATFORM_API_URL`、`EVERYONECODE_PORTAL_URL`，三家应用回调地址与门户一致；详见 [桌面账户说明](docs/architecture/desktop-auth-v1.md)。`pnpm verify:task -- T011 --strict-external` 区分本地真实链路与尚未通过的真实邮件/供应商授权。

微信登录与绑定（T010）：完成平台迁移并配置网站应用后，在平台门户发起浏览器扫码授权，同一站点的回调页会自动返回原窗口。支持绑定查询、冲突提示、唯一登录方式保护、取消/过期及未知结果恢复。`pnpm verify:task -- T010` 执行原生数据库、HTTP、协议与实际浏览器验证；真实微信授权仍须单独验收。配置、迁移与恢复见 [微信登录说明](docs/engineering/wechat-auth.md)。

代码语义改名（T046）：选择绑定源码的项目 → 打开“代码语义改名” → 扫描声明、选择稳定元素关联及 TS/Dart 符号 → 审核可靠引用、捕获冲突与动态待核对项 → 保存为原生变更集后应用/验证/撤销。使用真实 TypeScript LanguageService 和固定 Dart 分析服务器，保留同名无关变量与字符串，应用前复核完整受支持源码基线。验证命令 `pnpm verify:task -- T046`；边界及恢复见 [语义改名说明](docs/architecture/semantic-refactor-v1.md)。Apple 等继承外验仍待完成，不能据此宣称三端发布验收通过。

Flutter Android/iOS 工程生成（T024）：在项目控制台绑定目录，进入“设计模型”选择 Android（iOS 专属操作暂停），保存设计后从“Flutter Mobile 工程生成”预检并应用普通源码；支持双平台配置、表单/列表/路由/状态/真实 HTTP 客户端、Dart 符号映射和冲突保留。安装、分析、组件测试及只读格式检查有可审核任务入口。准备固定 SDK 与 Dart 桥后运行 `pnpm verify:task -- T024`。支持范围、环境和恢复见 [移动生成说明](docs/architecture/codegen-flutter-v1.md)；原生设备/Apple 构建和三端联合验收继续保留。

邮箱账户（T008）：完成 `pnpm build`、`pnpm migrate:platform` 后配置 `.env.example` 中的邮件模式、可信门户 URL 和私有 outbox key，运行 `pnpm dev:platform` → 顶部“邮箱账户”。支持注册、验证并设置密码、登录/刷新/退出、重发与密码恢复，沿用真实 PostgreSQL 账户服务。开发模式另运行 `pnpm dev:mail-inbox` 查看实际本地投递；SMTP 模式强制 TLS。验证：`pnpm verify:task -- T008`。本地验收与外部邮件投递分开记录，真实 SMTP 未验时状态为 implemented；配置、协议和外部验收步骤见 [邮箱认证说明](docs/architecture/email-auth-v1.md)。

平台账户基础（T007）：`pnpm build` 后向进程注入独立 PostgreSQL 18.6 的 `PLATFORM_DATABASE_URL`，执行 `pnpm migrate:platform` 与 `pnpm dev:platform`。门户提供“平台账户与权限”诊断入口；真实账户服务支持立即启用、身份去重、会话刷新/注销、用户范围和运营权限。邮箱由 T008 接入；OAuth 与桌面账户绑定见 T009～T011。运行、固定数据库配置、验收和恢复见 [平台账户说明](docs/architecture/platform-accounts-v1.md)。验证：`pnpm verify:task -- T007`；原生验证需 PostgreSQL 18.6 bin，设置 `PLATFORM_TEST_POSTGRES_BIN`。真实外部登录、三端与发布门槛继续保留。

Windows 可视化 AI 开发客户端。本次目标项目覆盖 React Web、Flutter Android；Apple 专属操作暂停。当前实现覆盖工程基线、T001 初始化、T002 共享领域契约、T003 本地持久化、T004 后台任务/进程恢复、T005 Windows 工作台、T006 项目/运行控制台、T012 模型配置与凭据、T013 OpenAI 两类端点调用、T014 Anthropic Messages 调用、T017 文档中心/确认、T018 记忆中心、T021 跨端设计模型/历史、T022 拖拽画布、T023 Web 生成、T025 Web 导入、T027 实际 Web 预览、T037 跨资料变更集与恢复和 T041 Git 源码管理；账户、Agent、Android、服务端与导入生态已有后续实现；实际完成度按 [当前任务与证据](docs/coding/tasks.json) 核对，不沿用早期功能列表作为现状。验收结论以各任务报告为准。

## 安装与检查

使用 [ADR-0001](docs/architecture/ADR-0001.md) 固定的 Node **24.21.0**、pnpm **12.6.0**，以及本机 Microsoft Edge（本次 155.0.4283.45，用于独立门户运行验收）；无需 Bash。依赖下载使用官方 npm registry。PowerShell 每行独立执行：

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm verify:task -- T001
pnpm verify:task -- T002
pnpm verify:task -- T003
pnpm verify:task -- T004
pnpm verify:task -- T005
pnpm verify:task -- T006
pnpm verify:task -- T012
pnpm verify:task -- T013
pnpm verify:task -- T014
pnpm verify:task -- T017
pnpm verify:task -- T021
pnpm verify:task -- T022
pnpm verify:task -- T037
pnpm verify:clean
```

若 Electron 二进制下载需要现有代理，在当前进程设置 `$env:NODE_USE_ENV_PROXY='1'` 后重试安装。不得禁用 TLS/校验。`verify:clean` 在系统临时目录下创建只含源码的独立副本，避免从原工程继承父级 node_modules，按锁重装、构建及实际运行；当前目录没有 Git，证据明确记录“源码副本”而不虚构 Git checkout。

如果工作区所在磁盘上的 Electron 在加载应用前崩溃，可运行 `pnpm setup:desktop-runtime`：它校验锁定版本的官方 ZIP 和可执行文件 SHA256，将相同运行时解压到本机 `LOCALAPPDATA/EveryoneCode/Development/Electron`，实际执行原生版本查询通过后，只更新本地 `.env` 的 `ELECTRON_OVERRIDE_DIST_PATH`。保存前会解析实际物理目录，以兼容 Windows Store 应用的 LOCALAPPDATA 重定向与独立终端。标准开发、测试和任务验证命令会使用这个路径；显式进程环境优先，其他 `.env` 私密值不会因此注入所有测试。版本、沙箱和验收要求保持原样。安装或启动失败会保留错误，不覆盖项目配置；移除该本地配置项即可恢复依赖包中的默认位置。

## 运行入口

```powershell
pnpm dev:desktop
pnpm dev:platform
```

两个命令先构建工程。桌面打开实际 Electron 工作台，进入“运行诊断”标签并点击“检查运行状态”读取独立后台诊断线程结果；失败可重试，等待时可取消显示。修改源码后重新执行启动命令。平台 API 默认 `http://127.0.0.1:4310`，门户默认 `http://127.0.0.1:5174`，关闭启动进程会清理它启动的子进程。端口冲突/子进程失败将非零退出。

可复制 `.env.example` 为本地 `.env`，启动脚本会读取；所有监听仅绑定 loopback。平台 `/health/live` 表示实际进程存活，`/health/ready` 只有真实数据库 `SELECT 1` 成功才返回 200；缺 `PLATFORM_DATABASE_URL` 或连接失败返回 **503**，门户展示原因和重试。此查询不证明未来账户/账本业务已经可用。健康检查不包含密钥或连接串。

## 验证状态

`verify:task` 根据已实现的检查清单实际运行 lint、类型、测试、构建、Electron/HTTP/门户操作，并保存日志、截图、退出码和制品 SHA256。当前任务／子项清单见 windows-web-android-scope.json；未知或无检查清单的任务非零退出，任务状态不用于代替检查，证据过期须重跑。各任务证据独立保存于 artifacts/evidence/Txxx，前置回归使用子目录，不覆盖历史证据。

变更集（T037）：绑定普通源码项目后进入“变更集”，读取文件与资料基线、加入局部修改并生成差异。支持逐项接受、可选真实验证命令、验证后自动提交、一次撤销和中断恢复。源码/文档/记忆/设计资料使用同一基线与持久日志；外部影响保留独立恢复说明。快照冲突、后续用户修改或未知验证结果不会被自动覆盖，先读取持久结果核对。接口、容量与恢复说明见 [changesets-v1.md](docs/architecture/changesets-v1.md)。

`pnpm check:environment` 实测工具版本并列出继承的外部待验项；检查脚本有 unavailable 时退出 **2**，工具版本错误退出 **1**（pnpm 将脚本失败传播为非零退出）。T001 的任务卡允许缺 Flutter/macOS 时明确 unavailable，因此 `verify:task -- T001` 仅在本地验收通过且未隐瞒外部缺失时退出 0；JSON 始终保留 `externalResult=incomplete` 与 `releaseReady=false`。`pnpm verify:task -- T001 --strict-external` 则在任何外部未验项存在时让检查脚本退出 2。所有当前未执行项按真实结果保留 not_run，不计 passed；Flutter／Android 后续已存在原生证据，须核对最新版本与指纹，Apple 专属项单独暂停。

CI 配置在 `.github/workflows/checks.yml`，运行 Windows 检查并上传证据；尚未推送或实际运行云 CI。`verify:release` 与 `package:windows` 已有实际入口，分别对应 T045／T066 与 T044。当前门禁检查全部纳入独立子项及有效证据，Apple 暂停另列；不把本地通过、本地安装包、草稿或 localhost 当实际发布。

## 目录边界

- apps/desktop：多项目窗口、受控 IPC、sandbox preload、React 工作台和独立 session 的本地项目预览。
- apps/platform-api 与 apps/portal：独立平台域，当前有健康入口与只读契约校验。
- packages/contracts 与 packages/domain：T002 的统一运行时 schema、推导类型与稳定身份规则；[协议说明](docs/architecture/contracts-v1.md)。
- packages/storage：真实SQLite范围仓储、事务/迁移、历史/软归档、路径、全文检索与资料快照；[调用与恢复说明](docs/architecture/local-storage-v1.md)。
- packages/design-schema 与 packages/design-engine：Web/Android/iOS 语义设计、组件模板/实例、SQLite 设计事务与历史、转换前诊断；[设计契约说明](docs/architecture/design-v2.md)。
- packages/engineering 与 packages/ui：实际共用的工程诊断校验及 UI。
- templates：React/Fastify 工程种子及独立 Flutter 源码种子；模板用途/验证边界见 templates/README.md。
- tooling 与 tests：跨平台 argv 命令编排、任务验证、隔离安装和真实运行检查。
- spikes/baseline：保留的 T000 独立实验与原始证据，不作为当前产品应用启动。

外部缺失及后续责任见 [environment-dependencies.md](docs/engineering/environment-dependencies.md)，实际交付见 [T001 报告](docs/coding/reports/T001.md)。

桌面与门户均提供“契约检查器”：载入协议示例或粘贴 JSON 后点击“校验 JSON”，查看规范化结果、错误字段和恢复说明。示例是协议数据，未创建或持久化任何项目、模型请求或用量。桌面通过受控 IPC 由主进程校验；门户通过实际 `POST /contracts/inspect` 使用相同契约。输入只作为数据，不执行其中的命令或脚本。`--strict-external` 同样适用于 T002，继承外部待验项仍阻止完整环境验证通过。

桌面另提供“本地资料与恢复”：读取实际本地库，创建本地身份与三端项目资料范围，编辑记忆/文档并自动保存，检索、软归档、查看/恢复历史、保存/恢复范围快照。版本冲突保留编辑内容，可读取已保存版本后继续；迁移前副本和格式失败原因可见。SQLite在独立后台线程运行，数据位于Electron userData下的storage目录。记忆中心和项目运行已接入独立标签；账户绑定在“账户设置”中管理。`--strict-external`同样适用于T003，移动/Apple/OAuth/Provider等外部待验项继续保留。

桌面“后台任务与进程”提供真实进程内核入口：选择项目资料范围及允许目录，检查实际工具/argv/目录后授权执行，查看持久日志、耗时与资源，取消进程并核对崩溃后的恢复类别。可安全重试的作业需重新授权且跳过已完成步骤；本地待恢复与远程未知结果不会自动重跑。执行策略不是OS文件/网络沙箱。契约、失败与恢复说明见 [runtime-v1.md](docs/architecture/runtime-v1.md)；`--strict-external`同样适用于T004。

工作台支持左侧真实对象树、中部标签/分屏、右侧属性及上下文接入状态、底部受控任务终端；可调整区域及保存每个身份/项目的窗口布局。在资料中创建项目范围后，用“独立窗口项目”打开多个项目；目录授权及任务日志按项目隔离。“项目预览”接受已启动的 loopback 开发地址，以无产品 preload 的独立 WebContentsView 显示实际页面。导入源码绑定、预览 DOM 元素映射、完整上下文和三端运行仍待后续任务，不把空状态当作实现。操作及失败恢复见 [workbench-v1.md](docs/architecture/workbench-v1.md)，`--strict-external` 同样适用于 T005。
项目控制台支持原生目录选择、新建空目录/打开普通源码、最近项目/搜索、绑定工作目录、改名/归档/移除记录与单独的回收站操作。只读识别 Node/Flutter 多应用清单并展示实际环境、缺失项和修复入口；不会自动执行安装脚本。手动保存前后端组合，审核每个实际命令后授权，按依赖等待 HTTP/TCP 健康，查看持久日志并停止整个进程树；失败与强制中断保留诊断，不自动重启。详见 [projects-v1.md](docs/architecture/projects-v1.md)。原生移动与远程 Apple 运行仍由对应任务接入，`--strict-external` 同样适用于 T006。

文档中心支持 Markdown/纯文本导入、手工编辑与自动保存、段落备注与可靠定位、正文哈希/版本确认、关联对象待复核、全文搜索及历史差异/恢复。不支持格式保留原始附件和原因；内容不执行脚本。发生冲突或取消等待后，保留草稿并先读取保存版本。操作与限制见 [documents-v1.md](docs/architecture/documents-v1.md)，AI 生成和代码行为分析由后续任务接入。

记忆中心支持长期/项目/功能/页面/问题五类资料的创建、编辑、自动保存、确认、搜索、归档/软删除与恢复；可绑定实际对象、关联文档/段落、查看来源与历史、明确合并冲突及批量下载公开 JSON。文档变化后摘录显示过期，手工正文保留；长期记忆的项目摘录按来源项目显示。自动写入有真实任务来源、开关、项目/单条排除和统一凭据过滤；会话自动提取由 T019 接入。详见 [memory-v1.md](docs/architecture/memory-v1.md)。验证：`pnpm verify:task -- T018`；三端原生与外部发布验收仍待完成。

Git 标签支持实际初始化/克隆、差异、暂存/取消暂存、提交、分支/历史、合并、推拉与贮藏恢复。写操作展示目标和实际命令，未保存资料和已变化基线会阻止执行；仓库凭据与产品登录分开。AI 提交说明接入真实可配置端点，当前真实模型验收未执行，不提供假建议。操作与容量/失败恢复见 [git-v1.md](docs/architecture/git-v1.md)。验证：`pnpm verify:task -- T041`（真实 Git/桌面及标准测试可能需要十多分钟；外部未通过项仍保留）。

Web 设计保存后，设计模型页提供 React Web 工程生成：预检文件/节点差异、应用受控源码、查看冲突并恢复中断；按 AST 局部回写保留无关手工业务。生成常规 React/TypeScript/Vite 工程和固定锁，同一入口可审核并授权真实依赖安装、类型/生产构建与本机运行，查看持久日志/退出码并停止进程。接口来自明确配置的真实 HTTP 服务，画布模拟不会变成后端验收。运行与容量边界见 [codegen-web-v1.md](docs/architecture/codegen-web-v1.md)。验证：`pnpm verify:task -- T023`；Android/iOS 与外部发布验证继续保留。

## Web 源码导入（T025）

项目控制台中的 Web 源码导入中心支持目录复用、独立源码副本、标准 ZIP 与 Git 地址。只读分析、能力/环境报告、AST 基线、人工入口修正、取消和历史恢复见 [源码导入说明](docs/architecture/source-import-v1.md)。运行与安装继续通过受控计划审核；三端首发及外部验证门槛保持。验证入口为 pnpm verify:task -- T025。

Web 实际预览（T027）：项目预览 → 填写本地开发地址 → 检查并授权 Web 启动命令 / 连接 React 开发映射。可切换设计检查、元素选择与真实运行，查看 DOM 层级、组件/源码、真实请求与控制台，保存可靠模板或运行时备注；刷新/热更新重新核验，无法匹配的备注进入待关联。区域限制、隔离和恢复见 [preview-web-v1.md](docs/architecture/preview-web-v1.md)。验证：`pnpm verify:task -- T027`；三端同期首发与全部前置 done 门槛保持。

模型与渠道（T012）：读取本地目录 → 保存 Provider → 手动添加模型 → 选择“Provider / Model”。可保存用户/项目默认并固定本次配置，系统凭据由主进程加密保存，renderer 只读取引用。连接诊断实际读取模型目录并显示地址/鉴权/协议错误，支持取消；未知能力与限额保持 unknown。具体生成、流式和真实模型调用由 T013/T014 验证。操作与恢复见 [providers-v1.md](docs/architecture/providers-v1.md)，验证：`pnpm verify:task -- T012`。

OpenAI 调用（T013）：在“模型与渠道”保存所选端点和流式能力声明，选择 Provider / Model，再从“OpenAI 实际调用”发送明确输入。Chat Completions 与 Responses 直接请求配置渠道，支持取消、完整工具参数及显式工具结果往返；请求/attempt/上游 ID、原始用量与失败保存在本地。读取和重启不会重放请求。缺 usage 保持 unknown；真实端点验收独立于协议样本。运行与外部验收配置见 [openai-v1.md](docs/architecture/openai-v1.md)，标准验证：`pnpm verify:task -- T013`。

Anthropic 调用（T014）：选择 Anthropic Messages 模型后从“Anthropic 实际调用”发送文本或原生内容块/工具结果。界面分别显示普通输入、缓存创建/读取、输出、原始用量和请求能力观测；工具仅在完整终止后交付，断流/取消/崩溃后保留 unknown 和原请求 ID，不自动重发。系统凭据、IPC 和实际 HTTP 已接通；真实模型验收另行检查。运行、边界与严格外部验收见 [anthropic-v1.md](docs/architecture/anthropic-v1.md)，标准验证：`pnpm verify:task -- T014`。

用量指标（T015）：“模型与渠道”的实际调用结果显示实时速率、首可见输出延迟、平均速率、上下文/输出预留及最终校准；下方“用量汇总”按底层请求累计，父子会话和重试去重，缓存率按总量相除。原始用量保留，缺失分类/上限明确未知，历史导入默认排除，价格/费用待核对且不提供余额。实际调用日志与 SQLite 投影可重读恢复，读取不会重新发送模型请求。运行、估算口径与容量边界见 [usage-v1.md](docs/architecture/usage-v1.md)；标准验证：`pnpm verify:task -- T015`，真实 Provider 和三端首发验收继续保留。

Agent 会话（T016）：打开并绑定源码项目，配置实际 Provider/Model 的流式与工具能力后进入“Agent 会话”，读取目录、选择模型并提交任务。支持持久对话、实际文件读取/字面检索、精确计划授权后运行 Runtime 命令、向变更集中心提交可审核草案、暂停/追加/继续/取消和实际用量。模型与执行意图在发送前保存；重复工具 ID、客户端重启或未知结果不会重放副作用。原 Runtime 作业可按 jobId 查询核对。操作、限额及真实模型验收环境见 [agent-runtime-v1.md](docs/architecture/agent-runtime-v1.md)；标准验证：`pnpm verify:task -- T016`，真实端点缺失时保持 implemented 与 not_run，不声明首发完成。

## 远程模型目录（T052）

构建后配置测试 PostgreSQL，执行 `pnpm migrate:platform`，在 `pnpm dev:platform` 的“模型目录与定价管理”中用运营会话维护渠道、模型、推荐默认与不可改写的价格版本。桌面“模型与渠道”可保存 `/catalog/v1` 地址并明确刷新；展示来源、有效期、独立渠道价格和过期缓存，保留用户默认及运行中的固定选择。

运行 `pnpm verify:task -- T052` 验证实际目录/数据库/缓存/界面。协议、失败恢复与未接通的网关边界见 [remote-catalog-v1](docs/architecture/remote-catalog-v1.md)。
## 平台模型网关（T055）

桌面“模型与渠道 → 平台模型网关”和门户“平台模型网关”使用平台会话，通过服务端调用官方渠道并预占/核对费用。先配置已发布的目录/价格、迁移数据库和注入服务端加密密钥；上游凭据只由运营保存在服务端。真实渠道、当前机器 Electron 启动及继承外部项尚待验收，T055 为 implemented。

运行与恢复见 [平台网关说明](docs/architecture/platform-gateway-v1.md)，结果见 [T055 报告](docs/coding/reports/T055.md)。`pnpm verify:task -- T055` 保留每轮证据；缺环境退出非零，协议样本不会代替真实渠道。

## 远程 macOS 构建（T029）

项目控制台打开源码后进入“远程构建”，配置开发 Runner、项目内 Flutter 目录（通常 `.`）或 Xcode workspace、Token。可探测工具链、提交固定构建、读取状态/日志、取消、重开恢复及下载校验制品。Token 只保留在后台内存；断线后按原 clientJobId 查询，结果未知时阻止新提交。Runner 部署、签名边界、兼容迁移与恢复见 [远程构建说明](docs/architecture/remote-build-v1.md)。

`pnpm verify:task -- T029` 执行本地及外部检查；`--strict-external` 在真实 Apple 环境未通过时退出 2。当前没有认证 macOS/Xcode Runner，T029 保持 implemented；本地进程、协议与 Windows 界面证据不代表 iOS 原生构建或首发通过，详见 [T029 报告](docs/coding/reports/T029.md)。

## iOS 运行与元素调试（T030）

“项目预览”中的“iOS 远程运行与元素调试”复用远程构建认证配置，支持实际 Apple 设备/模拟器扫描、隔离 debug 运行、日志/停止/原 ID 恢复、实际画面刷新、Widget 选择、Dart 定位及显式表单交互。模拟器 `.app.zip` 与签名 `.ipa` 继续使用“远程构建”，安装目标分别展示。使用、失败恢复和原生验收步骤见 [iOS 运行说明](docs/architecture/ios-runtime-v1.md)。

验证：`pnpm verify:task -- T030`；严格外部检查加 `--strict-external`。本地实际 Flutter Tester/HTTP/SQLite 和沙箱 Electron 检查不替代 iOS；没有真实 Apple Runner 时保留 implemented 和 not_run，不放宽三端同期首发或 T045/T066 的全部 done 门禁。

## 统计与共享预算（T057）

桌面进入“模型与渠道 → 本地统计与共享预算”；门户登录后进入“统计与预算”。支持日期/项目/会话/Agent/Provider/Model 分组、费用趋势、请求明细及 CSV/JSON 导出。自定义渠道费用是参考估算，服务端账单与历史导入分别显示，未知字段不补零。

新增预算迁移通过既有 `pnpm migrate:platform` 执行；先配置已授权独立测试库。会话/项目/全局预算共享在途预占，实际发送入口检查停止策略。运行、恢复与边界见 [统计与预算说明](docs/architecture/budget-statistics-v1.md)。验证：`pnpm verify:task -- T057`；严格外验增加 `--strict-external`，未完成项仍非零退出，首发门槛不变。
# Windows 内部安装包与恢复

`pnpm build` 后执行 `pnpm package:windows` 生成未签名内部 NSIS 安装包、版本清单及 SHA256。运行诊断中的“客户端更新与恢复”提供本地更新包核对、私有备份、迁移/中断任务状态和脱敏诊断导出。安装、更新、回退及验证命令见 [Windows 运维说明](docs/operations/windows-client.md)。内部包不代表三端首发验收或公开发布通过。

## 部署、备份恢复与环境交接（T065）

[部署手册](docs/operations/README.md)提供真实平台 API、编译门户、PostgreSQL与Apple Runner配置、运行时密钥注入、迁移和健康检查。静态门户的 `/operations` 可查看实际连接与失败；[恢复说明](docs/operations/recovery.md)提供原生PG一致快照、全表校验、私有恢复及只读账本核对，[环境交接清单](docs/releases/environment-handoff.md)列出待提供输入。

验证入口为 `pnpm verify:task -- T065`，严格外验增加 `--strict-external`。本机测试部署/备份恢复与已授权生产/Apple演练分别记录，缺环境保持not_run，三端同期首发及T045/T066全部前置done门槛保持。

