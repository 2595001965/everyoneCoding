# T051 开发验证记录

前期轮次均为开发过程，不当作最终冻结回归。失败输出及源码没有通过删除用例、降低断言或改动任务要求隐藏。

- 首次专项0/5：新命令名包含连字符，违反已有 commandSchema 的点分名称约束；另一个场景改变源码后未刷新原计划冻结来源。前者改为 `agentmerge.execute`（IPC channel仍为 `agent-merge:execute`），后者通过真实Planner刷新/审核流程修正。首次输出仅保留在本聊天工具记录，没有另行声称存在日志文件。
- `attempt-2/tests.log`：4/5；跨文件常量影响没有进入旧T033的可调用函数依赖。补充真实TS import/export AST的保守模块依赖，保持明确的“候选影响须复核”边界，没有伪称任意语言完整语义。`attempt-3/tests.log`单项复验1/1。
- `attempt-4/tests.log`：4/7。真实已确认文档的协议样本仍带旧confirmed状态，实体契约正确拒绝；样本修改为未确认草案，仍断言合并后原文档进入review_required。取消路径直接调用ChangeSet私有取消异常导致通用错误，改为沿用changes.execute的CANCELLED结果。真实崩溃宿主被已有Runtime独占租约正确拒绝，修正验证顺序为关闭本次父Runtime后启动独立子进程，并在子进程实际exit73后重新取得租约。没有禁用或绕过租约。
- `attempt-5/tests.log`：7/7。取消、额外源码副作用以及提交前/后真实子进程exit73恢复均通过。此轮后另增加Dart/共享组件和同文件人工合成场景，7/7不是最终全部专项数量。
- `development-dart/tests.log`：0/1，未注入已安装固定SDK路径，CodegenUnavailable原先仅显示通用错误。分析器导出现在保留具体SDK错误；任务验证器沿用既有验证器约定，显式设置已存在的固定SDK路径。`development-dart-2/tests.log`：真实Dart analyzer场景1/1，不是Android/iOS原生运行。
- `development-build/build.log`：全工作区构建原生通过，保留原desktop chunk>500kB提示。
- `development-ui/agent-merge-smoke.json`：4/4实际Electron场景通过，覆盖冲突决策、真实联合进程exit9失败/修订通过、重启不重放、foreign sender和IPC handler断连保留输入。后续仅改善表单布局及补充实际结果截图，最终冻结轮重新构建和操作。

本轮新增模型响应全部为明确loopback SSE协议样本；文件、SQLite、Git、原生Runtime进程、Dart analyzer与Electron实际执行。0新外部模型请求，没有把这些证据标成真实模型并发或三端原生验收。

首轮冻结聚合 `runs/2026-10-24T06-45-47.173Z-verify`：lint/typecheck/build通过，75项中74passed、1failed，0cancelled/skipped；699份源码前后冻结，19270份前序证据保持。唯一失败为新增同文件场景：用户后续修改后的needs-repair状态正确，但提示被通用“验证失败已回滚”覆盖。修正只限定该提示用于实际recovered事务，不改动测试断言。后续UI阶段当时not_run。

此首轮完整T042八组（九条收据）及原调度、统一改名、接口、计划、用量、定价、ChangeSet消费者均已通过。最终任务清单保留全部新增九项合并测试和受影响消费者，并将未修改的Git模块回归选为直接ChangeSet三方冲突消费者；完整八组结果保留在首轮，不伪称最终轮重新执行了全部八组。没有删除或跳过失败的同文件用例。首轮另有独立 `same-file-diagnostic/tests.log`复现同一提示错误。

`runs/2026-10-24T07-08-59.517Z-verify`：11/11本地阶段通过，67项后台/消费者和1项直接Git冲突消费者全部passed，六套实际桌面回归通过；严格模式原生/工具均退出2，NATIVE_EXIT_CODE=2，继承外验incomplete。实际查看了联合失败、通过及4个原请求/未知费用截图。

收尾发现原并发面板固定显示“主项目尚未合并/仍待T051”，联合成功后也可能呈现该旧文案。将调度/隔离结果明确标为带时间的历史记录，当前主项目结果指向联合面板；未改任务执行或测试断言。随后再跑同一完整任务清单，最终交接使用最后一轮，保留此轮原始成功事实。

交接脚本首次把锁文件第一个`packages:`到文件末尾全部视为外部依赖；本仓库pnpm锁包含工具bootstrap及工作区两个YAML文档，因而把第二文档的本地importers也纳入，误报externalLockUnchanged=false。保留`handoff-attempt-1.json`、`lock-audit.json`，修改审计脚本按每个文档的顶层packages/snapshots边界核验；锁文件未为此改动。此修正位于本任务证据目录，不改变已冻结产品/测试源码。
