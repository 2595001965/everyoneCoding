# ChangeSet v1：源码、资料与恢复

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 绑定普通源码项目 → **变更集**。读取文件基线及项目资料，分别加入修改，生成差异，再逐项审核并应用。已应用变更支持一次撤销；崩溃后从目录读取 applying/recovering 条目，核对日志后恢复。

## 接口与所有权

`packages/changesets` 导出 `ChangeSetService(projects, journalRoot)`、浏览器安全 `protocol` 和 `hash`。`changes.execute` 使用既有 Command/CommandResult、EntityRef、FilePatch、ChangeSet 模型。`plan` 接收 proposal v1：name、files、updates、dependencies、validations、externalEffects，以及可选 checks。`read-file` 只读取已绑定项目的相对路径；renderer 没有任意文件、SQL 或进程接口。

条目 ID：`file:相对路径`、`entity:kind:stableId`。资料修改包含完整 Entity、expectedVersion，及可选 archived；软归档保留历史。前后引用使用原公共模型，没有第二套对象身份。当前变更集限于一个身份下的一个项目；身份级长期记忆由记忆中心管理，跨范围草案明确拒绝。

文件/资料差异、影响对象、验证记录、外部影响、开始意图、提交/回滚结果都可读取。数据库保存 ChangeSet 及不可变历史；私有快照位于 `userData/storage/changesets/identityId/projectId/changesetId.json`。原文件按 base64 保留，包括 CRLF，资料按原 Entity 与归档状态保留。私有快照可能含用户源码与资料，不能作为公开导出包直接分享。

## 协调与故障窗口

1. 规划时实际检查文件哈希、资料版本、当前绑定与字段契约；记录完整快照 SHA256 到不可变 ChangeSet v1。资料规范化沿用文档锚点/哈希、记忆内容检查及设计状态 schema；源码或资料变化使相关确认待复核。
2. 应用前再次核对绑定、文件与范围 revision，取得 T006 源码租约，拒绝同时运行的项目服务。持久化事务日志并 flush，再将 applying/recovering 意图保存到数据库。
3. 每个替换文件独立 fsync 临时文件并 rename；删除只作用于确切单文件。写入前再次核对字节。文件路径拒绝 traversal、链接/硬链接、Windows 设备/流、`.git`、node_modules 和产品元数据。
4. 如果指定验证命令，在暂存后的真实源码上执行 T004 Runtime。每个命令固定 tool、argv、cwd 与超时，动作由差异中的命令审核及本次应用授权；命令意图、步骤、结果及取消持久保存。测试改变受审文件时拒绝数据库提交。
5. `LocalStore.saveBatchAtRevision` 在 SQLite BEGIN IMMEDIATE 内再次检查范围 revision，同时写全部资料和 ChangeSet 提交标记；不存在文件系统/数据库/远程服务的虚构统一事务。范围与版本冲突使整批数据库更新回滚。
6. 未提交时恢复到操作开始前的文件字节，资料没有提交，不覆盖并发作者的资料。提交已完成而文件日志未收尾时，识别数据库标记并结束日志，既不重复写资料，也不重复执行验证命令。回滚标记也能识别。恢复前扫描全部目标，存在第三种文件内容就阻塞，不先恢复部分文件。

快照和事务摘要与数据库记录不一致时停止操作；不要修改摘要绕过检查。未完成 ChangeSet 会阻止相同源码根目录的 Git/生成/项目变更，包括另一身份绑定的同一目录；恢复入口可取得专用租约。未执行或结果未知的验证进程不会自动重试；旧进程尚未退出时等待并核对 Runtime。

一次撤销只恢复所选文件和所选资料，其他作者之后新增的无关资料保留。所选资料内容或版本、文件字节、项目源码绑定变化会拒绝撤销；同一根目录的打开时间或运行配置变更不影响字节核对。资料恢复为新版本，原 v1/v2 及其确认事实不改写；恢复旧 confirmed 正文进入 review_required。新建资料撤销采用归档，新建文件撤销仅删除当时创建且字节仍匹配的文件。撤销过的变更集不重新应用，需要生成新草案。

进程崩溃恢复已验证；磁盘硬件故障、断电及不遵守 fsync 的文件系统不在该验证结论内。失败时保留 SQLite、journal、迁移备份、快照与源码。没有日志时不会猜测内容覆盖，须从完整备份恢复相应日志及数据库。

## 验证与自动策略

调用方提供的 passed 只当作待独立核对证据，不能冒充实际项目测试。schema-and-baseline 由服务实际验证；没有执行项目检查的代码草案保留 project-runtime-validation=not_run。手工应用可以保留该待验项；自动应用要求完整选择、无删除/归档和外部影响、无未验证声明，代码草案必须声明实际 Runtime 检查且通过后才提交。

声明的 checks 是必要检查清单，由项目负责人选择；一次 Node 语法检查不等于全部业务、类型、引用或构建验收。UI 显示具体命令与结果，完整语义/业务验证仍由对应生成、重构和发布任务负责。T004 的执行策略为 policy_only_no_os_sandbox，被授权命令持当前用户权限；其生成的额外文件和外部数据变化不属于本变更集的本地撤销保证。

选择破坏 dependencies 时拒绝并提示重新验证。完整资料内对未来版本的引用自动建立依赖；上游变化触发的确认失效随同原修改一起接受。无依赖的子集可以手工接受，但原完整草案的验证记录改为 not_run，不能沿用完整范围的 passed。

externalEffects 保留 planned/completed/failed/unknown 及逐项 recovery。该服务不执行远程迁移，不把本地撤销宣称为远程回滚；unknown 在恢复及撤销后仍保持 unknown。

## 容量与复现

每次最多 50 个文件、100 条资料更新、150 个条目依赖、10 个验证命令；单文件 700000 字节，快照 12 MB，普通文档 200000 字符。各 schema、完整范围扫描 2000 对象、目录 200 条等既有限额仍生效，超限明确拒绝。文件父目录可按创建补丁建立，撤销不递归删除目录。暂存原文件在私有快照中保留。

运行 `pnpm install --frozen-lockfile`、`pnpm verify:task -- T037`。专项 `node --test tests/runtime/changesets.test.mjs` 使用隔离真实目录/SQLite/Runtime/进程；`node tests/e2e/changesets-smoke.mjs` 使用独立真实 Electron userData。正式验证统一输出至 T037，前置回归输出独立子目录。T045/T066 仍要求全部前置 done 和真实外部验收，三端首发没有因此通过。
