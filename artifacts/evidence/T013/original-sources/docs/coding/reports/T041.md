# T041 执行报告

- 任务：T041，实现 Git 基础可视化操作。
- PRD：V1.1；SHA256 `672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF`。
- 日期/环境：2026-10-11，Asia/Shanghai；Windows x64、PowerShell 7.6、Node 24.21.0、pnpm 12.6.0、TypeScript 6.0.3、Electron 44.7.0、Git 2.55.0.windows.3。结构化证据使用 UTC。
- 基线：目录不是 Git 仓库，无 commit/diff；未发现适用 AGENTS.md。已读取 coding README、通用执行指令、工程基线、任务索引/卡、验收说明、相关 PRD、ADR/支持矩阵和已有报告，并核对实际代码。开工保存 397 份既有源码的副本及 SHA256、1119 份前序证据哈希和完整原任务索引，见 [baseline.json](../../../artifacts/evidence/T041/baseline.json)。没有初始化本工作区 Git 或操作用户仓库。
- 最终状态：**implemented**；任务卡三项本地 Git 验收通过，真实模型和外部仓库凭据认证尚未执行，不能记 done。
- contractReady：**true**；共享协议、真实进程/存储、项目范围、main/preload/worker/renderer 消费及前序回归通过。

## 选择与实现结果

依赖图与 dependencyPolicy 计算出的可执行候选为 T007、T012、T023、T024、T029、T037、T041。选择 T041，交付后续源码导入和历史能力共用的真实 Git 服务。直接前置 T004/T005/T006 均 done、contractReady=true，实际进程执行、项目绑定、范围和桌面 IPC 消费者已核对。本次仅实现 T041，没有开展其他任务或 Agent。

1. [GitService](../../../packages/git/src/index.ts) 复用 T004 JobRunner、T006 ProjectService 和 T003 SQLite，提供真实初始化/空目录克隆、仓库状态、工作区/暂存/未跟踪差异、暂存/取消暂存、提交、分支创建/安全删除/切换、合并、快进拉取、非强制推送、贮藏/明确恢复、分页提交/文件历史及提交详情。中文、空格、改名和字面 pathspec 均使用原生 Git。探测在可信 Node 进程中执行固定读取命令，输出经脱敏后持久化。
2. [协议](../../../packages/git/src/protocol.ts) 沿用 Command/CommandResult、StableId、StorageScope。写操作先生成显示根目录、目标、完整命令及后果的单次计划，五分钟内执行前核对身份、项目、目录、HEAD、分支、索引、远端、配置、贮藏及变更文件内容哈希；同状态的再次编辑也拒绝旧计划。renderer 不能传任意执行程序、cwd 或 argv。
3. [Git 界面](../../../apps/desktop/src/renderer/features/git/git-panel.tsx) 接入真实工作台标签与 main/preload/runtime worker。入口：`pnpm dev:desktop` → 项目控制台绑定仓库根目录 → Git → 读取状态；旧布局可在“打开工作台标签”选择 Git。可以逐文件检查全部变更列表中的差异、目标分支、仓库作者/邮箱、远端、凭据配置及实际命令，查看持久任务终端和失败原因，取消运行并保留说明草稿。
4. 分支/合并/拉取前未提交变更可取消、提交全部保存或包含未跟踪文件的贮藏。贮藏后确认工作区干净才继续；恢复使用 --index，原贮藏保留。资料/项目配置/设计/文档/记忆未保存时阻止 Git 写入，返回原标签保存；Git 草稿/计划/运行也阻止切换资料范围。同根目录源码租约阻止跨身份重绑和删除等竞争操作。原生外部编辑仍可能并发，不能把基线核对声称为 OS 沙箱或全文件事务。
5. 仓库作者、系统辅助器配置与产品账号独立，凭据状态明确 unverified；产品 GitHub 登录不授予仓库推送权限。新增远端拒绝内嵌密钥、查询/片段，历史 URL 和日志先脱敏。runtime 改为对完整逻辑行脱敏后再分片，实际覆盖跨 8192 字符的凭据。Git 环境只增加 OS 配置路径和非交互标志，不传 Provider/OAuth 秘密。
6. [AI 提交说明](../../../packages/git/src/ai.ts) 使用实际可配置的 Chat Completions HTTP 消费者，用户明确点击后发送当前暂存差异，返回可编辑说明；未配置时不可用。发送前通过现有 document.body 与关联 task（同 StableId、不同 kind）的批量事务记录请求/尝试 ID、基线与输入哈希，成功或失败均原子保存文档/任务版本；失败或中断保留 unknown，不自动重试。没有给 task 增加自定义字段。只有后台进程读取 `EVERYONECODE_GIT_AI_ENDPOINT/MODEL/KEY`；密钥不传 renderer、不写任务记录。协议测试服务不代表真实模型验收，没有固定假建议，也没有提前实现 Provider/Agent 任务。
7. 必要集成涉及 runtime 脱敏和 Git 受控环境、projects 源码租约、desktop IPC/worker/preload/renderer、UI 标签及 dirty 锁、标准构建/验证工具和 e2e bridge 白名单。没有新增数据库迁移或第二套实体身份，外部依赖版本保持固定。配置、容量与失败恢复详见 [git-v1.md](../../architecture/git-v1.md)。

## 验收证据

复现入口：`pnpm install --frozen-lockfile`；`pnpm verify:task -- T041`。本轮标准测试为 75/75（0 failed/cancelled/skipped），新增 SSH 专项是在标准进程启动后加入，另跑 1/1 通过；之后标准命令会自动纳入它。本次补充 AI、源码租约、SSH、日志容量专项及第二轮 Git 桌面验收；最后运行 `node tooling/final-check-git.mjs`，写报告/状态后运行 `node tooling/audit-git.mjs`。

**验证来源说明：**原聚合前 10 项通过，最后 engineering-smoke 因旧 bridge 白名单遗漏 git 失败，原 CLI 退出 **1**。修正精确白名单后，工程专项又在门户恢复请求超时；保存失败记录，并将取消样本改为实际 HTTP 服务等待/释放、补齐真实端点请求记录后重跑通过。`node tooling/finish-git-verification.mjs` 退出 **0**，保留前 10 项实际通过证据，仅替换已重跑通过的工程检查结果；前后 90 份清单制品哈希一致。最终 verification 的 localResult=passed、11 项 exitCode=0，但 **没有宣称重新运行完整聚合并获得原生退出 0**。保留来源见 verification.provenance 与 attempt-6/7；标准验证入口没有增加跳过参数。

| 验收项 | 实际命令/操作 | 环境 | 结果 | 证据 |
| --- | --- | --- | --- | --- |
| 安装 | 固定锁安装，18 workspace | 本机 Windows | passed，退出 0 | [install.log](../../../artifacts/evidence/T041/install.log) |
| 标准测试与构建 | 实际原生 Git、SQLite、HTTP、worker、迁移/设计/文档/记忆/进程/项目等；tsc/Vite 构建 | 本机 Windows | passed，75/75、构建退出 0，Git 8 项均通过 | [test.log](../../../artifacts/evidence/T041/test.log)、[build.log](../../../artifacts/evidence/T041/build.log)、[Git 结果](../../../artifacts/evidence/T041/git-tests.json) |
| 验收 1：本地远端真实推拉 | 初始化、中文/空格文件、暂存/取消暂存、提交、分支推送、克隆对端、对端提交推送、本端拉取，核对文件字节与 HEAD | 两真实仓库/本地裸远端 | passed | git-tests.json、[专项实现](../../../tests/runtime/git.test.mjs)、[推送计划](../../../artifacts/evidence/T041/git-push-plan.png) |
| 验收 2：变更与凭据保留 | 取消时状态不变；贮藏/--index 恢复暂存/未暂存/未跟踪字节；提交保存；非快进拒绝/remote_unknown；真实合并冲突保留文件/索引；凭据先脱敏 | 实际 Git/持久事件/SQLite | passed，未强推或清理用户仓库；导出归 T043，未冒充导出验收 | git-tests.json、[恢复窗口](../../../artifacts/evidence/T041/git-visual-check/git-stash-restored.png)、[SSH 专项](../../../artifacts/evidence/T041/ssh-redaction-test.log)、[日志容量](../../../artifacts/evidence/T041/final-runtime-log-test.log) |
| 验收 3：界面差异与作用范围 | 真实工作区/暂存差异、可编辑提交说明、分支目标与命令审核；历史详情、内容再次变化拒绝、未保存项目配置阻止写入 | Electron/IPC/实际源码 | passed | [Git 桌面 6 项](../../../artifacts/evidence/T041/git-smoke.json)、[补采窗口的完整 6 项重跑](../../../artifacts/evidence/T041/git-visual-check/git-smoke.json)、[未跟踪差异](../../../artifacts/evidence/T041/git-untracked-diff.png)、[历史详情](../../../artifacts/evidence/T041/git-history-detail.png)、[旧计划](../../../artifacts/evidence/T041/git-stale-plan.png)、[未保存资料](../../../artifacts/evidence/T041/git-unsaved-data.png) |
| IPC、取消和重启失败处理 | 实际跨范围/foreign 窗口拒绝，Node 不暴露；取消真实进程；重启核对文件/日志；移除实际 handler | Electron/原生进程/SQLite | passed | git-tests.json、git-smoke.json、[重开窗口](../../../artifacts/evidence/T041/git-visual-check/git-reopened.png)、[实际失联](../../../artifacts/evidence/T041/git-disconnected.png) |
| 同根目录跨身份锁 | 实际 Git 探测期间拒绝另一身份删除/重绑，取消后允许重绑 | 隔离真实目录/进程 | passed，1/1 | [source-lease-test.log](../../../artifacts/evidence/T041/source-lease-test.log)、[专项](../../../tests/contracts/git-source-lease.test.mjs) |
| AI 消费者专项 | 独立真实仓库暂存差异，实际 HTTP 成功/无效/401/取消，原子保存任务/文档与 unknown 恢复 | loopback 协议服务，无外部模型 | passed，1/1；真实模型 not_run | [ai-followup-test.log](../../../artifacts/evidence/T041/ai-followup-test.log)、[结构化记录](../../../artifacts/evidence/T041/ai-followup/git-tests.json) |
| 前序消费者回归 | 项目、工作台、进程、存储、契约、工程六组 e2e；工程取消/恢复使用真实 HTTP 请求 | Electron/Edge/SQLite/真实 HTTP | passed；最后工程项按上述来源说明单项重跑 | [项目](../../../artifacts/evidence/T041/projects-regression/projects-smoke.json)、[工作台](../../../artifacts/evidence/T041/workbench-regression/workbench-smoke.json)、[进程](../../../artifacts/evidence/T041/runtime-regression/runtime-smoke.json)、[存储](../../../artifacts/evidence/T041/storage-regression/storage-smoke.json)、[契约](../../../artifacts/evidence/T041/contracts-regression/smoke.json)、[工程](../../../artifacts/evidence/T041/engineering-regression/smoke.json)、[重跑日志](../../../artifacts/evidence/T041/engineering-followup.log) |
| 本地检查交接、静态与制品 | 11 项实际通过结果；最终 lint/typecheck 退出 0；90 份清单制品 SHA256 前后核对 | 同一构建制品 | passed；原聚合退出 1 保留，收尾 CLI 退出 0 | [verification.json](../../../artifacts/evidence/T041/verification.json)、[原聚合](../../../artifacts/evidence/T041/attempt-6-aggregate/aggregate.log)、[收尾](../../../artifacts/evidence/T041/finish-verification.log)、[最终核对](../../../artifacts/evidence/T041/final-checks.json) |
| 真实 AI 模型及外部仓库认证 | 实际环境配置存在性检查，只有配置布尔值 | 外部端点/系统辅助器 | not_run，端点/模型/密钥均未配置，协议服务不计入该项 | [git-external.json](../../../artifacts/evidence/T041/git-external.json)、[继承环境](../../../artifacts/evidence/T041/environment.json) |
| 联合/发布门槛 | 核对 all_done 与未 done 前置；原 T045/T066 验证命令 | 现有索引/实际 CLI | not_passed，两命令退出 2，releaseReady=false | [release-gates.json](../../../artifacts/evidence/T041/release-gates.json) |

测试仅使用 artifacts/runtime 下隔离目录、真实 Git 裸远端、SQLite、原生进程与 Electron userData。原生选择器返回指定隔离目录，没有声称人工操作 OS 对话框；UI/IPC/Git/文件/数据库均实际执行。AI 测试只验证 HTTP 协议、处理及恢复，不把本地响应当作真实模型能力。没有强推、清理或重置用户工作区。差异、计划、失败、历史和最终恢复/重开窗口截图已实际打开检查；初次长面板截图因滚动容器裁切保留为原记录，第二轮改采实际窗口，完整 6 项重跑通过，没有编辑或合成截图。

验证失败和修复保留于 [attempt-notes.md](../../../artifacts/evidence/T041/attempt-notes.md) 及各 attempt 目录。实际发现全局 --literal-pathspecs 使本机 stash -u 退出 0 后遗留未跟踪文件；修复只对文件类命令使用字面 pathspec，并检查贮藏后的实际状态。源码租约初次误读身份级项目配置、AI 意图存储额外字段、测试内外层时限不足及最后工程白名单/HTTP 恢复检查分别诊断并修正，原验收断言保留；产品本地 30 秒、远程 120 秒和 AI 30 秒上限不变。新增 SSH 脱敏和修改后的源码锁断言均独立重跑通过。

## 依赖与契约

直接 T004/T005/T006 done 且 contractReady=true，间接领域/存储契约继续使用实际实现。新增 Git v1 schema、受限 IPC 和 worker/renderer 消费；旧布局 v1兼容 Git 标签，原 IPC 来源/身份/项目拒绝断言保留。源码租约查询在无 projectId 时不读取项目配置，T006 身份级创建保持可用。75 项标准测试、Git 桌面 6 项及全部前序消费者检查通过，最终 lint/typecheck 和制品哈希复核通过，故 contractReady=true。

完整继承上游外部未通过项：Flutter/Dart、JDK/Android SDK/设备与原生 analyze/test/build/run；认证 macOS/Xcode Runner、iOS 模拟器/设备/签名；真实 PostgreSQL 和平台事务；邮件、Google/GitHub/微信应用/回调/测试身份；真实 OpenAI Chat/Responses 与 Anthropic；Windows 安装/签名；五类导入工具目标版本和授权脱敏样本；测试部署、运维/恢复、支付商业输入、云 CI 与新机器复现。T041 另保留真实 AI 提交建议及系统凭据管理器/外部仓库认证待验。configured 不表示 passed，unknown 不补为 0；externalResult=incomplete、releaseReady=false。

Web、Android、iOS 同期首发要求、需求分配、依赖图和 T045/T066 all_done 门槛保持。其全部前置必须 done；不能用 implemented、contractReady 或跳过检查完成联合/发布验收。历史 T006 工作台输出覆盖 T005、T017 输出覆盖 T021 的事件沿用旧报告，本次不声称恢复已丢失的历史字节；开工现存前序证据另做哈希保护。

## 未完成项与恢复

- 真实模型需有效端点、模型和后台密钥；真实远端认证需授权测试仓库和本机系统辅助器。当前不索要或保存密钥文本，待真实环境可用后执行对应调用/推拉并保存脱敏证据。
- 状态/分支各 2000、请求选文件最多 100；每条实际命令总 argv 最多 100（包含固定选项），较多路径需拆分暂存，“全部提交保存”也受该限制，可改选贮藏。变更文件哈希 16 MiB、贮藏菜单 200、历史每页 100、探测 JSON 220000 字符、持久日志 256 KiB；超限明确拒绝，不把截断当作全部内容。大仓库或签名/hooks 工作流需授权原生 Git。托管命令禁用 hooks、签名与交互提示，计划可见；执行仍为 T004 policy_only_no_os_sandbox。
- 失败不硬重置/清理；源码、索引和贮藏保留。提交失败可能已经暂存；冲突保留冲突文件和索引，T042 冲突中心仍未实现。拉取仅快进、推送不强制，远端失败/超时/取消先核对实际仓库及 remote_unknown 日志，不能自动重试。AI 中断核对持久 task 的 unknown 请求意图。
- 项目目录缺失/子目录/权限/safe.directory/工具缺失显示原因并重新绑定或探测；worker 断连先读回状态。重启保留日志/任务/文件，待执行计划失效，重新检查。
- T042/T043、Provider/Agent、三端原生、导入和发布仍归原任务；本次未开展。代码回滚只撤销本任务新增包/UI/测试/文档/审计及必要集成，并恢复 T041 三个字段。先保留用户源码、.git、贮藏、SQLite/journal/备份/日志，不删除项目或前序证据；原源码可在 original-sources 核对并恢复本次触及内容。
- 可继续按依赖图选择仍可执行的独立任务，例如 T007、T012、T023、T024、T029、T037；本轮没有实施它们。普通后续任务使用 T041 契约时必须继承上列外部待验项；T045/T066 仍要求全部前置 done。

## 验收结论

T041 **implemented**，contractReady **true**，report=`docs/coding/reports/T041.md`。任务卡三项本地验收及实际消费者检查通过；真实模型/外部凭据认证仍 not_run，不把本地协议服务或本地裸仓库当作这些外部验证。11 项检查的实际来源、原聚合退出 1 和修复单项重跑退出 0 均明确保留。

仅更新 tasks.json 中 T041.status/contractReady/report；[handoff.json](../../../artifacts/evidence/T041/handoff.json) 确认其余 66 个任务及顶层元数据不变、1119 份开工现存前序证据哈希不变、376 份既有源文件不变。21 份基线文件是必要集成/配置/验证修改（包含任务索引及开工审计工具），新增 17 份本任务文件；已逐项核对。最后审计工具的补充门槛字段也单独 lint 退出 0，见 [final-audit-lint.log](../../../artifacts/evidence/T041/final-audit-lint.log)。报告链接、当前源码哈希、T045/T066 更新后仍未全部 done 的依赖保存在 handoff.json。Web/Android/iOS 同期首发、未通过的外部验证及 T045/T066 all_done 门槛保持，releaseReady=false。
