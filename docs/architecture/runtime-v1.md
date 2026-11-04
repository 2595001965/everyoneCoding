# 后台任务与进程内核 v1（T004）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

适用基线：Windows 11 x64、Node/Electron Node 24.21.0，沿用 ADR-0001。协议由 packages/runtime/protocol 的运行时 schema 推导，复用 contracts 的 Command、CommandResult、JobEvent、Correlation、稳定 ID 和 storage 的身份/项目范围。不会创建另一套任务或 Agent 身份。

## 运行入口

`pnpm dev:desktop` → “本地资料与恢复”读取资料并选择/创建项目范围 → “后台任务与进程”读取任务 → 原生目录选择器选择允许目录 → 填写工具、参数 JSON 数组、工作目录、超时及中断策略 → 检查执行命令 → 检查实际可执行文件、逐个参数和规范化目录 → 授权并执行。

当前桌面宿主从实际 PATH 探测 node.exe，并只登记该工具。Node 缺失时没有可运行工具，检查/执行不会显示成功。后台库允许可信宿主登记其他可执行工具；renderer 不能增加任意 executable 路径、环境变量、shell 或工作目录授权。后续环境/项目控制台由 T006 提供，不能把当前的资料范围说成生成好的三端工程。

界面展示任务、步骤、轮次、事件序号、退出码、耗时、根进程 CPU/内存的采样时间、日志和恢复类别。缺失资源采样或退出码显示未知。长任务可取消；日志持久化后按递增序号推送，重新读取时展示最后最多 500 条事件。连接失败时保留草稿，应先读取任务状态，不能用新 jobId 自动重做刚才的请求。

## 宿主调用契约

`new JobRunner(databasePath, { roots, tools })` 在后台运行，复用 LocalStore 的身份/项目与引用检查。roots 是用户实际选择的目录，tools 是可信宿主注册的工具 ID → 绝对可执行文件。`prepare(spec)` 返回实际解析后的 argv/目录、SHA256 digest 与执行边界；它不会启动进程。`authorize(spec, digest)` 只能由可信宿主在用户明确执行/恢复后调用，返回默认 10 分钟、绑定 exact plan 的授权引用。`submit(spec, grant, resume=false)` 检查有效授权、项目、对象引用、不可变 jobId 绑定，先保存执行意图再启动进程。

spec 的每个步骤具有独立稳定 ID、名字、tool、argv 字符串数组、绝对 cwd、100ms～1h timeoutMs 和 `safe_retry | manual | remote_unknown` 中断策略。最多 20 步、4 个活动作业；一个作业的步骤串行执行，非零/未知结果停止后续步骤。任务/Agent 引用可选，有值时必须真实存在于相同项目。字面参数中 NUL、过长参数和未登记工具拒绝；授权后重新规范化路径，目录连接/符号链接逃逸和规范化计划变化均拒绝。

`list(scope)`、`events(scope, jobId, afterSequence)` 强制身份/项目；无范围和跨范围不返回资料。`subscribe(key, scope, callback)` 对同一个监听 key 去重，不执行任务。事件先与状态在同一 SQLite 事务保存，再通知消费者；消费者异常不改变执行。重复 submit 不启动新进程，即使上一次调用的响应丢失。改变 spec 必须使用新的 jobId；恢复则保留原 spec/jobId，并跳过已经完成的步骤。

`cancel` 仅终止内核拥有的活动句柄，不以持久化 PID 猜测并杀死其他进程。`settled` 等待该作业结束；`close` 清理活动进程、保留等待恢复状态、关闭数据库和独占 lease。多个内核不能同时持有同一数据库。外部任务执行本身不属于 SQLite 事务，源码/资料回滚仍属 T037。

## 持久化与崩溃恢复

T004 在现有 SQLite 迁移链末尾追加 v3：runtime_jobs、runtime_events、runtime_grants、runtime_lease。v1/v2 SQL 和校验和保持不变；升级仍使用 T003 的一致副本、SHA256、FULL/DELETE journal 和事务检查。独占执行 lease 在 BEGIN IMMEDIATE 事务中核对实际存活 PID，并持有独立 token；释放只能匹配自己的 token，避免文件 stale lease 清理竞态。测试覆盖 v1 → v3 中断/恢复、应用一次及原数据不丢失。运行日志不会因为恢复资料快照而被删除，资料快照不是进程副作用回滚。

每个步骤启动之前，running 意图、attempt 和事件在事务中提交；结果/耗时与事件同样原子保存。崩溃后不自动启动任何作业。上次 queued/running 进入 waiting，已 completed 步骤保留：

| 类别 | 原步骤声明 | 后续动作 |
| --- | --- | --- |
| retryable | safe_retry，或尚未启动步骤 | 等待旧进程 guardian 清理窗口（5 秒），重新选择目录、检查并授权恢复；只执行未完成步骤 |
| local_recovery | manual | 保留文件、日志及最后状态，人工核对本地输出；内核拒绝自动恢复 |
| remote_unknown | remote_unknown | 核对远程请求 ID、服务记录及真实结果，禁止自动重试；由后续远程消费者提供结果核对机制 |

进程死亡/超时/取消没有收到被验证的结果时，不填 0 退出码。即使收到非零退出码，也不能据此推断外部副作用未发生。关闭客户端会保存 waiting，强制崩溃在重开时分类。后台线程异常而 Electron 宿主仍活着时，旧 lease 保守拒绝同宿主重新接管，界面提示重启客户端；不删除仍存活 PID 的 lease。

## Windows 进程边界

Node 使用 argv 数组、shell=false 启动受版本管理的固定 PowerShell/C# helper。helper 在目标启动之前将自身加入禁止 breakaway 的 Windows Job Object，并启用 KILL_ON_JOB_CLOSE；它的子孙进程继承归属。目标 argv 使用 Windows quoting 规则传给 ProcessStartInfo，UseShellExecute=false。取消/超时关闭自己的 helper，Job Object 清理其成员；正常结束也清理遗留子孙。helper 监控真实父进程及 500ms 心跳，线程/宿主死亡后即使未正常执行 close 也会清理。建立 containment 失败则拒绝启动目标。[Microsoft Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)、[SetInformationJobObject](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-setinformationjobobject)。

此处提供进程生命周期管理，没有实现 OS 文件/网络沙箱。导入项目、依赖脚本和模型工具都必须经过同一执行计划和授权；被授权程序仍具有当前用户的文件和网络权限。目录边界只约束启动 cwd，不限制进程运行后访问其他文件。PowerShell helper 只加载产品固定代码，没有加载用户的 profile 或执行导入内容来探测兼容。

子进程环境只允许 Windows 系统目录、临时目录及当前工具 PATH；不继承 Provider/OAuth 凭据、NODE_OPTIONS、Electron 参数或用户配置变量。UTF-8 日志按增量解码，已知常见凭据模式在落库前遮盖；每步骤最多保存 262144 个日志字符，超出继续排空并显示截断，不阻塞进程。任意程序可能输出无法识别的秘密，因此不要通过 argv 传递凭据；实际密钥引用/注入属于后续 secrets 消费者。资源采样是目标根进程的 CPU/工作集，未声称是全进程树总量。

Windows Native helper、UTF-8 流、关闭、取消、超时、正常/非零退出和强制宿主崩溃都通过实际 Windows 进程验证。其他 OS 不存在静默降级执行器；本任务没有验证 macOS Runner/Android/iOS 工程，三端真实验收仍需后续任务。

## 故障操作

执行响应超时或事件断连：保留原 jobId 和草稿，读取持久任务/最后日志，核对命令状态后再处理。目录/工具/授权变化：重新检查计划，不复用旧 digest。迁移或 lease 故障：保留 SQLite、journal、迁移副本、lease 和日志，退出原客户端后使用兼容版本打开；不要按历史 PID 执行 taskkill，不覆盖原数据库。撤销 v3 软件之前须保留完整库及升级前副本，旧 v2 应用明确拒绝 v3 库，不能改 user_version 强行降级。

复现：`pnpm install --frozen-lockfile`、`pnpm verify:task -- T004`；证据与外部继承项见 [T004 报告](../coding/reports/T004.md)。
