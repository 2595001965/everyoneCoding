# Git 源码管理 v1（T041）

入口：`pnpm dev:desktop` → 项目控制台绑定普通源码的**仓库根目录** → Git 标签 → 读取 Git 状态。旧窗口布局可从“打开工作台标签”选择 Git。支持无仓库目录初始化；克隆目标必须是空项目目录，不能覆盖已有文件。实际实现位于 packages/git 和 apps/desktop/src/renderer/features/git。

## 命令、身份及目标

git:execute 使用 T002 Command/CommandResult、T003 StorageScope、T006 项目目录与 T004 JobRunner。主进程检查登记窗口、主 frame、精确产品 URL、活动身份/项目和载荷；后台再次核对范围。renderer 不传任意 cwd、可执行文件或 Git argv。产品登录与 Git 作者、仓库凭据独立。

读操作：状态（暂存/工作区/未跟踪/改名/冲突）、本地及远端分支、远端 fetch/push 地址、HEAD、Git 作者/邮箱、凭据配置项存在性、贮藏、分页提交/文件历史与指定提交详情。状态使用 porcelain v1 NUL 记录；中文、空格、方括号文件名保留。工作区/暂存区/未跟踪文件分别使用真实 Git diff；二进制保留 Git 的二进制差异说明，不伪造文本。

写操作：初始化、克隆、暂存/取消暂存、提交、配置本仓库作者/邮箱及凭据辅助器、配置远端、创建/安全删除分支、切换、合并、拉取、推送、贮藏与明确恢复。每次先 prepare 返回五分钟内有效的单次计划，展示根目录、目标分支、命令和后果；apply 核对令牌、范围、原计划与当前基线，再通过同一 JobRunner 执行。

基线包含 HEAD、分支/跟踪、远端、状态、索引条目、作者/邮箱、凭据配置项、贮藏和全部变更文件的内容哈希。已修改文件再次变化也会拒绝旧计划。同一产品后台内相同源码根目录串行；源码操作租约阻止项目绑定、运行/归档/删除等竞争操作。同一根被不同身份绑定时也检查租约。原生 Git 与外部文件编辑仍可能并发；执行前基线检查及 Git 自身锁共同处理，不能把该策略宣称为 OS 沙箱或跨所有外部进程的原子文件事务。

文件操作的 pathspec 按字面解释，拒绝目录越界、.git、控制字符、未知字段和分支选项注入。`--literal-pathspecs` 只加到文件类命令，不传到 stash；真实验收发现全局选项会使 Git 2.55.0.windows.3 贮藏后遗留未跟踪文件，已保留复现。贮藏执行后再读取状态；工作区仍不干净时停止后续切换/合并/拉取。

## 未保存资料与恢复

工作台现有资料、项目配置、设计、文档、记忆的 dirty 状态与 Git 集成。其他面板未保存时 Git 写入不可执行；到对应标签保存，或明确读取保存版本，取消可保留草稿。提交说明草稿、待执行计划和正在运行的 Git 也锁定项目范围切换。原生源码编辑器的未落盘缓冲由编辑器保存，当前尚无产品文件编辑器，不能宣称已读取第三方编辑器内存。

切换/合并/拉取前有未提交变更时，可选择取消、提交保存（使用可编辑说明，明确包括全部变更）或贮藏（包括未跟踪文件）。贮藏不自动 pop；在干净工作区按 SHA 恢复，使用 --index 保留原暂存/未暂存划分，成功后仍保留贮藏。提交保存若暂存成功但提交失败，源码与索引保留，必须读回；不执行硬重置、清理或隐式丢弃。

拉取采用 --ff-only，分叉时失败并保留本地提交。推送是当前本地分支到同名远端分支，不强推。分支删除用 -d，拒绝当前/未合并分支。合并冲突保留文件、索引与冲突标记并显示失败；T042 冲突解决中心没有在 T041 实现。

托管 Git 操作禁用 hooks、提交签名和交互式凭据提示，具体选项在计划可见；不会悄悄执行项目 hook。需要这些能力时使用已授权原生 Git 路径。普通系统 Git 配置及辅助器仍可能有自定义行为，进程执行边界沿用 T004 的 policy_only_no_os_sandbox。

真实进程有本地 30 秒/远程 120 秒上限、取消、进程树包含和持久 JobEvent。响应超时/断连/取消不能解释为“未执行”；后台可能已提交或远端已接收，先读仓库与任务终端并在远端核对。远程作业使用 remote_unknown，不能自动重试。Git 的 diff --no-index 退出 1（表示有差异）、无配置项退出 1、移除不存在配置退出 5等明确允许的业务结果按操作语义处理，原生退出码仍保留在任务日志。

## 凭据与 AI

仓库设置只允许使用系统配置、Git Credential Manager 或禁用辅助器，不接收密码/密钥，也不接受带内嵌密码、Token、查询或片段的新增远端 URL。Git 子进程只额外获得 OS 用户配置路径及非交互标志，不继承 Provider/OAuth/SSH 命令覆盖等敏感环境。凭据配置存在不表示远程认证通过；界面持续显示 unverified，产品 GitHub 登录不会授予推送权限。真实认证网络和系统凭据管理器尚未验收。

旧仓库远端地址、命令输出先脱敏再进持久日志/界面；读探测只输出凭据配置键名，不读辅助器秘密值。runtime 对逻辑行先脱敏再分传输记录，防止 Token/URL 跨 8192 字符边界漏出；过大行及输出明确标记 incomplete。任意混淆的秘密无法靠正则全部识别，源码和说明仍需提供安全内容。未来 T043 导出不得包含 .git/config、系统凭据、AI key 或 runtime 私有数据；T041 没有实现或冒充项目导出验收。

AI 提交说明是独立的窄消费者：在启动进程中配置 EVERYONECODE_GIT_AI_ENDPOINT（完整 Chat Completions HTTPS URL）、EVERYONECODE_GIT_AI_MODEL、EVERYONECODE_GIT_AI_KEY，重启客户端后点击“发送暂存差异并建议说明”。密钥仅在后台环境中，不能写入项目、日志、任务 argv 或 renderer；原说明可编辑并由用户选择提交。未配置时明确不可用，不用固定模板冒充模型。

用户点击建议后才发送当前已核对的暂存差异；不自动发送工作区。输入最多 60000 字符，远程响应最多 64 KiB，说明最多 4000 字符。拒绝重定向，30 秒上限，可取消；HTTP 失败、无效响应或取消保留原说明，不自动重试。模型仅得到数据性差异，返回提交说明后仍须契约校验。协议测试服务只能验证处理逻辑，真实 Provider 调用 not_run。此入口不声称提前完成 T012/T013/T016。

发送前以 T002 task 和关联 document（同 StableId、不同 kind）通过 T003 批量事务持久保存 requestId、logicalRequestId、attemptId、基线和差异哈希；记录放在已有 document.body，不增加 task 字段，不保存密钥或端点。成功原子保存说明与 completed，失败保存 waiting/remoteResult=unknown；崩溃后最初的 running/unknown 意图仍保留，可以在资料对象及历史中核对，不能自动重试。该记录不是 Provider 用量或计费成功证明。

## 容量和交接

状态/分支各 2000 项；请求最多选择 100 项，但同一实际命令沿用 T004 的总 argv 100 项限制（包括固定选项），较多路径应拆分暂存；“全部提交保存”的路径也受该上限约束，超限可取消或选择贮藏。单个变更文件内容哈希读取最多 16 MiB；贮藏菜单 200 项，历史每页 100 条且可填写 skip。探测总 JSON 220000 字符；命令持久日志 256 KiB。超限停止并给原因，不把截断列表当作全部差异，也不签发写入计划。服务不负责大型仓库任意语法或无限二进制可视化。

SQLite、迁移和共享实体类型没有变化。新增 git v1 子路径供实际 runtime worker/main/preload/renderer 消费；workbench 布局 v1 向后兼容新增 Git 标签。JobRunner 增加通用 URL/Token 脱敏与行分片保护，ProjectService 增加源码租约，原有消费者需要回归。

回滚代码仅处理本任务新增包/UI/测试/说明/审计工具与必要集成修改，恢复 T041 三个索引字段；先保留用户源码、.git、贮藏、SQLite、任务日志和迁移副本。开工原源码副本及哈希在 artifacts/evidence/T041；不得清理用户项目、旧报告或前序证据。

官方协议核对：[Git status](https://git-scm.com/docs/git-status)、[Git diff](https://git-scm.com/docs/git-diff)、[Git pathspec 选项](https://git-scm.com/docs/git)、[Git stash](https://git-scm.com/docs/git-stash)、[Git credentials](https://git-scm.com/docs/gitcredentials)、[Git pull](https://git-scm.com/docs/git-pull)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat)。使用本机 Git 2.55.0.windows.3 实测，未更改固定 Node/Electron/pnpm/外部 npm 依赖。
