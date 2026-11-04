# Git 冲突、资料基线与单任务隔离 v1（T042）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 项目控制台绑定仓库根 → Git → 冲突与单任务隔离。全部请求沿用 `git.execute`、当前窗口 identity/project 和既有 Command/CommandResult；renderer 不持有文件、进程、SQLite 或模型密钥。

## 冲突处理

`conflict-read` 从真实 `ls-files --unmerged -z` 的 stage 1/2/3 读取共同基线、当前与传入文本。缺失 stage 明确表示该方没有文件。固定 Runtime helper 读取原始 Git blob 到私有目录；源码字节不进入任务 stdout 日志，不能用脱敏后的差异作为合并输入。HEAD、MERGE_HEAD、原始 stage 与工作区文本共同形成 SHA256 fingerprint。

`conflict-draft` 保存人工草案；`conflict-suggest` 将三方源码发送到后台配置的真实 AI 端点并生成可编辑草案。配置沿用 `EVERYONECODE_GIT_AI_ENDPOINT/MODEL/KEY`，不会自动应用。请求意图先持久化；错误、超时和中断的远端结果保留 unknown，不自动重试。没有端点时明确 unavailable。协议测试服务器仅验证处理逻辑，真实 AI 验收独立记录。

草案的初始 hash 由 SQLite 不可变历史 v1 锚定，状态日志写入客户端私有 `git-conflicts/<identity>/<project>/<id>.json`。草案的读取校验身份、hash 和 schema；缺失、损坏或跨项目记录拒绝应用。这里的快照包含用户源码，按本地私有资料保护，不直接发布。

`conflict-plan` 将单文件合并结果纳入既有 ChangeSet，并要求真实验证命令。支持保留/重写或明确删除。界面展示已保存结果、ChangeSet ID 和实际验证命令；源码在此时保持原字节。`conflict-apply` 先检查冲突 fingerprint，再通过 T037 应用、运行审核的项目构建/测试；失败或取消恢复原冲突内容。验证成功后再次检查文件、HEAD、MERGE_HEAD 和原冲突 stage，才暂存合并结果。全部冲突解决后由现有 Git 提交入口生成合并提交。

`conflict-recover` 核对持久 ChangeSet 的文件与实际状态。提交前中断恢复原始冲突；SQLite 已提交的中断不会重新执行验证，只核对结果并完成尚未执行的暂存。第三方文件、HEAD 或 index 改动阻止自动处理并完整保留。`conflict-cancel` 只取消尚未应用的草案，不执行 merge --abort/reset/clean；正在运行的验证由“取消当前 Git 操作”传递给 T037/Runtime。已经应用的结果必须先读取恢复记录，不能以取消草案丢弃源码。

当前每文件最多 60000 字节 UTF-8；拒绝二进制、链接、子模块、目录和特殊 mode。rename 或复杂拓扑出现无法对应的 stage 时拒绝猜测。草案/隔离各最多 100，读取冲突列表最多 100，沿用 T037/Runtime 的文件、日志、任务和命令限额。超限保留原文件并给出原生 Git 核对方式。

## 分支与资料

读取实际 Git 状态时核对持久资料基线的 HEAD/branch、工作区字节与索引摘要；分支、提交、合并、拉取或未提交源码变化后重新分析当前源码。复用 T025 React/TypeScript AST 分析器及既有报告的稳定身份；刷新源码分析报告中的对象/接口发现结果。原 element/interface/symbol source 和设计 source 保留历史并标记 stale；已确认普通资料进入 review_required。源码报告若已确认，刷新保留备注/历史、同步内容哈希和锚点，并进入复核；同一报告只更新一次。当前基线、前一分支与不可变历史均可追溯。

资料批量刷新使用实际范围 revision 的 SQLite CAS。分析失败时旧报告标记 GIT_BASELINE_STALE、禁用其编辑/能力并使旧 source stale；不能继续作为新分支的事实。分析不运行用户脚本。Dart 语义、完整对象/接口中心继续由原 T026/T032/T033 负责，这里更新已实现的索引并暴露明确失效状态，不建立第二套索引。

## 隔离基础

`isolate { mode: worktree|copy }` 在客户端私有目录独占创建唯一目标，先保存意图再执行；没有任意 renderer 目标路径。Git worktree 使用当前 HEAD 的 detached checkout，以 `worktree add --no-checkout`、原始 blob 和 read-tree 生成文件/索引，避免执行 checkout filters、hooks 和项目脚本。拒绝链接/子模块及超限树；固定提交不含当前未提交改动。

普通源码副本保存当前源码字节，包括未提交和未跟踪内容；分析扫描先后两次核对，并排除 .git、依赖/构建缓存和产品元数据。失败/取消保留部分目录和 interrupted 记录，不删除或重复创建未知结果。该能力返回真实目录/模式/基线，可供后续 T050 复用；本任务不调度多个 Agent。

## 验证与外部边界

`pnpm verify:task -- T042` 执行静态检查、标准 Node 测试、构建及实际 Electron 冲突界面与前置消费者回归；证据写在 `artifacts/evidence/T042`，回归写独立子目录。真实 Git 行为依据 [ls-files stage 说明](https://git-scm.com/docs/git-ls-files)、[worktree 文档](https://git-scm.com/docs/git-worktree)、[merge 文档](https://git-scm.com/docs/git-merge)，本地使用锁定版本实际验证。

继承 T041 真实 AI 提交建议与系统凭据管理器/外部私有仓库认证待验；AI 合并也必须取得真实端点后补验。继承 T037/T041 的移动 SDK/设备/macOS/Xcode/签名、PostgreSQL、邮件/OAuth/微信、Provider、Windows 安装更新、五类工具样本、部署/运维/支付/CI/新机器待验。Web、Android、iOS 同期首发及 T045/T066 全部前置 done 门槛保持，implemented 和 skipped 均不替代通过。
