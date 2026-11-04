# Windows 客户端安装、更新与恢复（T044）

安装后 SDK 使用[客户端路径设置](runtime-paths.md)：从项目控制台保存本机白名单目录，普通入口在 Worker 前加载，重启生效。客户端不依赖开发仓库 `.env`，不改变系统环境或自动停止活动任务。

## 原安装路径的真实界面回归

`tests/reliability/installer-smoke.mjs` 使用全新隔离资料目录与原生安装器，启动前拒绝已有应用注册、快捷方式或先前仍在运行的相关原生进程。`T044_INITIAL_PACKAGE`／`T044_UPGRADE_PACKAGE` 指向可信构建输出的 package JSON，包含实际输出目录和安装包 SHA256；`EVERYONECODE_EVIDENCE_DIR` 指定本轮独立证据目录。可通过 `EVERYONECODE_TEST_RUNTIME_ROOT` 指定测试源码／资料的父目录，每轮仍创建新的 `T044-installed-*`；这不改变安装后的程序路径，不通过复制或重定位二进制冒充安装通过。

驱动直接启动已登记目录中的 EXE，明确不启用 Node main inspector，也不注入 preload、替换对话框或安装派发。仅连接真实 renderer CDP，核对原生进程镜像、renderer 的 app-path 与 sandbox 参数、不可访问 Node、实际 `release.status` 的 packaged／版本和资料。真实 Windows 操作根据该轮输出完成：

1. `NATIVE_PICKER_READY`：在该测试客户端的真实文件选择框选择输出中精确的升级清单。
2. `NATIVE_CANCEL_CONFIRMATION_READY`：在真实升级确认框点击“取消”，核对本版本及资料保留；此步骤不安装更新。
3. `NATIVE_CLOSE_READY`：正常关闭该轮精确安装路径的测试窗口。驱动已断开 renderer CDP，须实际原生进程退出 0，不能以 clean 文件、销毁 renderer 或强杀当作正常退出。

脚本随后进行原生直接升级，重新启动原安装路径，核对项目、记忆、快照、私有备份，正常关闭后卸载并核对用户源码与资料保留。安装器、低完整性拒绝和正在运行的客户端拒绝仍完整断言，任何失败不降级成通过。每个原生命令前后及 finally 的 EXE／DLL／清单存在状态与 SHA256 保存于 `installed-files-timeline.json`，用于区分编译／安装失败、卸载动作、后续文件变化；文件缺失原因不明时记录 unknown，不凭现象推定外部软件移除。

真实 picker／取消／关闭可由操作者或受约束的 computer-use 技能完成。无人操作的超时保留失败／未验，不能填 passed。该回归与 `update-handoff.mjs` 的实际自动升级交接仍是两项：后者独立证明无调试器、无对话框／派发替换的退出、安装和自动重启。正式签名、干净 Windows／跨机、生产分发仍须分别验收；此脚本不声明已发布。

如果操作者取消了文件选择或已正常关闭测试窗口，原失败记录保持不变。用户明确要求重新打开时，可运行 `node tests/reliability/resume-installed-ui.mjs <原installer证据目录> <initial-package.json> <upgrade-package.json>`：入口核对原安装路径／版本／注册、原项目／记忆／快照和用户文件，拒绝存在 `update-attempt.json` 的已派发或未知更新；复用唯一的精确自有进程，或只重新启动原安装 EXE，然后重新请求产品已有的 `select-update`。它不重装、不重种资料、不重放未知安装；新轮证据保存于原目录下独立 `ui-resume-*`，全部剩余步骤真实完成才写本恢复轮 passed。原轮 failed 不改写，最终源码／制品如又变化仍需核对受影响范围。

> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以[本次发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。

Windows 客户端安装后的正常入口、正式签名、升级交接、失败回退与退出恢复仍为本次必验。以下历史轮次按记录时点理解；当前结论采用 T044 最新追加记录和实际制品／源码指纹，不能以早期已修复失败或开发态运行代替当前安装验收。发布矩阵只声明当前已验收能力，iOS／Apple 操作禁用并说明暂停，已有资料可读／导出保留。

本次客户端支持 Windows 11 x64，工程基线为 Electron 44.7.0 / Node 24.21.0。当前被开发项目为 React Web／Flutter Android，Apple 专属项暂停；内部 Windows 包不代表 T045／T066 当前范围或原三端验收通过。

## 构建内部包

在仓库根目录使用锁定的 pnpm 12.6.0：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm package:windows
pnpm verify:task -- T044
```

打包命令校验当前scope工程构建收据和编译制品哈希；缺失／过期时先实际build，源在验证期间变化则失败保留。默认输出全新的 `artifacts/releases/<version>-<UTC time>/`，也可传 `--output-root C:\Users\hdl\ECRelease-20261026` 指定自有短路径；参数必须绝对路径，经resolve／realpath，每个version-stamp目录独立mkdir且已存在时拒绝，`output-location.json`记录默认／请求／实际根路径，不覆盖旧包。包含实际 NSIS EXE、`update.json`、依赖版本、逐文件 SHA256、安装器配置和日志。只打包生产依赖、renderer/worker、生成模板、Dart 桥及 Android 执行脚本；开发 `.env`、用户资料、原生 SDK、仓库依赖目录不会复制进包。Dart 分析桥和项目构建仍需要按环境控制台准备匹配的 SDK/依赖；缺失时报告原因，安装桌面应用本身不等于所有开发环境已安装。

下载构建工具保留 TLS 和固定摘要校验。若网络要求代理，向当前命令进程注入已授权的 `HTTPS_PROXY`；不关闭证书验证、不把代理凭据写进仓库。使用系统 CA。electron-builder 26.18.0 提供经过厂商 SHA256 校验的 NSIS 3.12（bundle 1.2.1），实际安装/卸载逻辑位于 `tooling/release/installer.nsi`，所有依赖由 pnpm 锁文件固定。直接运行原生编译器并设置厂商包装脚本所需的 NSISDIR，不拼装 shell 命令。原生安装器拒绝占用中的程序和非本产品的已有目录，文件/注册信息写入失败返回非零并保留原资料。

`--version 0.1.1` 可生成升级演练包；它只改变内部构建版本元数据，不代表新功能版本已发布。完整验证会实际生成 0.1.0 与 0.1.1 两个包，再在隔离目录安装、更新和卸载；发现当前用户已有 EveryoneCode 安装时会拒绝覆盖。脚本会使用操作系统卸载注册表，须在授权测试环境执行。没有自动对外上传、发布或签名。

当前制品是 **未签名内部测试包**。`update.json` 的 SHA256 只验证字节完整性，不能认证发布者。公开分发前必须补充正式 Authenticode 签名、发布者/更新源认证及干净 Windows 测试；本实现不会把任意 HTTPS URL 当成可信更新源。

2026-10-26 已修复上轮安装注册失败：源码工作区带 Low Integrity 标签，生成的 EXE 继承后启动为低完整性进程，正常 HKCU 写入返回 ACCESS_DENIED（5）。这不是需要管理员安装。打包器只对本次生成的安装 EXE 设置 Medium 标签，核对内容 SHA256 不变；不修改整个工作区、父目录或 DACL。安装器用 Win32 API 检查自身及实际目标目录的完整性，低完整性安装包返回 21，低完整性目标返回 22，均在注册/替换程序前停止。卸载器也在删除前检查。请使用默认的正常用户程序目录；不要通过关闭 Electron sandbox 运行 Low 目录中的程序。当前测试已直接在原安装目录启动并验证注册、升级和卸载，不再使用重定位作为测试后备。

## 安装与资料位置

安装为当前用户的 NSIS 应用。默认资料目录保持原开发版本的 `%APPDATA%\@everyonecode\desktop`，不会因品牌名或版本变化换库。`EVERYONECODE_USER_DATA` 仅在显式指定的隔离环境中覆盖该位置；升级时须保持原值。可在 **运行诊断 → 客户端更新与恢复 → 读取更新与恢复状态** 查看当前实际路径、版本、迁移副本及资料修订。

项目源码保留在用户选择的普通目录；安装器不扫描或删除项目根。自定义卸载宏逐个删除安装清单中的程序文件，只尝试移除空目录，不递归清理整个安装目录。因此用户额外放进安装目录的文件也会保留；不要把程序自己管理的 EXE、resources、node_modules 等路径用作用户源码。卸载保留资料库、记忆、凭据密文、快照和私有备份。清理个人数据是独立操作。

## 更新

1. 从可信来源取得同一目录内的 `update.json` 和对应 EXE，核对发布者及 SHA256。进入运行诊断，选择本地更新清单。
2. 客户端拒绝未知格式/平台、旧版本/同版本、目录穿越、链接、大小或摘要不符的包。有效包复制到 `%APPDATA%\EveryoneCode\InstallerCache` 后再次校验；缓存不跟随可能位于 Low 目录的 `EVERYONECODE_USER_DATA`。显示目标版本、大小、摘要与未签名状态。选择取消保留现有安装与资料。
3. 保存所有窗口草稿，再点击“备份并退出安装更新”。原生确认对话框会明确提示未签名包和来源风险。开发版本拒绝直接执行安装。后台停止接收新操作，保存窗口、停止 Agent/任务并等待持久写入；超时保持中断状态，不宣称安全完成。
4. 退出前复制已静止的 `storage/workbench/agents/providers/secrets/auth`，校验 SQLite 完整性和文件摘要，写出 `release/backups/<timestamp-uuid>/backup.json`。安装包在启动前再次核对摘要，然后以当前实际程序目录作为目标启动真实安装器。客户端持久记录交接意图；安装器核对调用进程确实来自该安装目录，取得进程句柄后写入确认，客户端才退出。安装器等待这个进程完全退出后替换文件，不终止其他进程。
5. 安装器完成后自动重新打开原目录中的客户端，继承原资料目录配置。新版本首次打开时在启动各业务服务前额外保留版本迁移副本。未完成的版本备份标记跨重启保留，失败不能靠再次启动跳过。SQLite 的格式迁移继续使用 T003 的一致性副本、校验和、事务、迁移日志和未来版本拒绝机制。
6. 重新打开 **运行诊断 → 客户端更新与恢复**，读取上次更新结果。只有安装器的目标目录/版本回执与当前实际版本一致才显示安装完成；缺少或损坏记录显示结果未知，不自动重试。备份或交接失败会保留失败状态和恢复方向。安装器旁的 `.install-error.txt` 保存阶段/错误码：23 表示调用进程无效或等待退出超过30秒，24 表示安装完成但重新打开失败；原项目和资料保留。成功另有 `.install-result.txt` 和目录内的 `install-ready.json`，不能只看退出码或存在新版本文件就宣称完整更新通过。不要手工带入 `/ECPID`，手动恢复时正常运行已核对的安装包。

私有升级副本可能包含源码片段、会话和加密凭据，只应存放在用户控制的本地目录，不能作为脱敏诊断分享。备份不复制用户项目源码；使用现有变更集完整快照和公开导出功能另外保护源码与项目资料。单次升级备份限 2 GiB / 20000 文件，超限整体拒绝并保留当前版本。未实现自动备份轮换；清理前核对兼容版本和恢复需要。

## 中断恢复

启动记录在服务启动前持久化为未完成，只有所有持久写入和后台安全退出后才标记正常。强杀后显示中断提示并读回最后成功保存的资料和窗口状态；未保存草稿不属于已提交快照。renderer 崩溃只重新加载一次已保存界面，重复故障保留诊断并由用户重启。

在更新与恢复入口读取当前项目的待核对 Runtime 任务，再进入任务终端、Agent 会话或变更集检查原记录。已完成步骤不重复执行；`remote_unknown` 需要核对上游实际结果，不能自动重发；`local_recovery` 先核对源码、资料和变更集的完整快照，不能盲目覆盖用户后来修改。取消等待不等于远程未发生请求。

若迁移或启动失败，先关闭应用，保留原 SQLite、journal、迁移副本、私有备份、Agent/请求记录和源码。使用兼容的旧版本核对或恢复到新的资料目录。不要手改 `user_version`、摘要、账户归属或刷新指针绕过验证。新版本可能无法读取旧备份、旧版本也可能无法读取新格式；回退需使用相匹配的备份，不能在运行中的数据库上覆盖文件。硬件断电/磁盘故障需要另外演练，进程强杀通过不等同于物理断电通过。

预算库曾在本机强杀后打开 WAL 时出现 `disk I/O error`。现与核心资料库统一为 `journal_mode=DELETE / synchronous=FULL`，保留事务及5秒锁等待。旧 WAL 由 SQLite 自身检查点并切换，不删除或手改 `-wal/-shm`，不释放未知预占。失败退出会关闭连接，启动日志保留经脱敏的错误阶段/代码/有限堆栈；若另一个进程占用库，应先正常关闭该进程再恢复。实际验证包括旧失败库副本的原生桌面打开、legacy WAL 进程中断后原规则/未知预占字节保留，以及强杀后项目、记忆和完整快照恢复。该修复没有改变预算schema或平台账本。

## 诊断与基准

“导出脱敏诊断”通过原生保存对话框输出版本/平台、有限应用事件、当前迁移与任务恢复摘要。不读取源码、会话正文、用户环境变量或凭据文件。凭据键、Bearer、URL 参数与私钥块先脱敏；诊断仍可能含本机目录和任务标识，应在分享前核对。

可复现基准包括真实 Electron 内 40 次标签反馈、40 次设计元素选择、进程资源快照，以及真实 React/TypeScript 分析器对 5000 个文件的全量与单文件变更重分析。保留硬件、操作系统、样本大小、原始耗时、P95、内存与 CPU；不把设计器选择成绩当作 Web DOM、Android 或 iOS 原生选择成绩。当前增量入口仍扫描/解析全部源码，不声称只访问一个文件。未指定索引耗时硬门槛，只提供实测基线；交互建议门槛为 P95 200/100 ms。

任务验证输出独立运行目录及 `artifacts/evidence/T044/current-verification.json`。`--strict-external` 在本地通过但外验未清零时退出 2；任一本地阶段失败退出 1。干净 Windows/第二台机器、物理断电、正式签名与继承的外部登录、Provider、Git、本次纳入的 Web／Android、登录、Provider、Git、Windows／生产验证未通过时，仍须保持 implemented / releaseReady=false。

`pnpm verify:task -- T044 --strict-external --native-ui` 额外打开独立的真实安装版本，供操作原生文件选择器及来源确认。按该轮 `native-update-handoff/fixture.json` 中的清单路径选择0.1.1包，确认后等待自动重新打开，读取更新结果并检查项目/记忆，正常关闭测试客户端。驱动核对原生进程、回执、注册表、SQLite和两份私有备份后执行隔离卸载；没有主进程调试器、对话框替身或spawn替换。另包含真实错误PID拒绝和30秒等待超时检查。自动验收拒绝覆盖已有安装，失败保留测试目录和日志。默认不带该选项时只运行可无人值守的直接安装/升级回归，不将其当作真实自动交接通过。

等待依据为 Windows [进程句柄同步](https://learn.microsoft.com/en-us/windows/win32/api/synchapi/nf-synchapi-waitforsingleobject)和[进程映像核对](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-queryfullprocessimagenamew)；持有句柄避免按PID重复查询时误认后来的进程。

主进程退出后，子进程的程序映射可能尚未释放。安装器仅对已经确认的更新再等待最多30秒，用 `CreateFileW(OPEN_EXISTING)` 探测原EXE可写，不创建或改写程序；成功保留 `.handoff-unlock.txt`，超时返回17并写 `.install-error.txt`。普通手动安装遇到运行中的客户端仍立即拒绝，不强杀进程。

原生驱动等待文件确认和升级后人工检查各最多10分钟。未派发更新且客户端已关闭时，可以用 `node tests/reliability/update-handoff.mjs --resume-fixture <fixture.json>` 继续同一份测试数据；它会核对实际登记、项目/记忆/快照且拒绝已有更新意图，不能重放未知请求。已成功自动重启、但人工检查超过驱动等待时，正常关闭客户端后用 `node tests/reliability/complete-update-handoff.mjs <automatically-restarted.json>` 完成只读结果/资料/备份核对及原生卸载。后者从保存的实际进程记录和当前原生回执核对，绝不重新启动更新；原超时记录保留，不能改写为整轮退出0。


## 预览连接独立业务后端

在“项目预览 → Web 元素与源码检查”的“允许的后端地址”中逐行填写所需API来源，例如http://127.0.0.1:43138。最多四个，支持HTTPS或本机HTTP，不填写凭据、路径或查询参数；修改后重新连接。授权只允许这些来源的Fetch/XHR，浏览器CORS仍须由业务后端正确设置。脚本、frame、导航和产品IPC不因此开放。留空仅允许当前前端来源；同源Vite代理可沿用。当前版本证据见[续作记录](../releases/continuation-2026-10-29.md)。
