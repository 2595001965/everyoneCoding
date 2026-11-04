# 本地存储契约与恢复（T003）

执行基线：ADR-0001；Node/Electron 内置 Node 24.21.0，`node:sqlite`，数据库格式 v2。没有新增外部数据库库或升级依赖。共享 Entity/EntityRef/Command/CommandResult 沿用 T002，不改变协议 major 或领域 schemaVersion。

## 范围与真实调用

`@everyonecode/storage` 是仅供受控 Node 后台调用的仓储；`@everyonecode/storage/protocol` 只导出浏览器安全 schema 与推导类型。同步 SQLite 运行在桌面的独立 storage worker，renderer 无 Node/文件/SQL API。`storage:execute` 只接受当前主窗口、主 frame、打包 URL；路径由 main 固定到 Electron userData 下的 `storage/everyonecode.sqlite`，输入不能选择数据库或执行 SQL。

`LocalStore` 的 get/list/search/history/paths/references/snapshot/restore 操作必须给出 `{identityId, projectId}`；显式 `projectId:null` 仅表示身份级对象，不是所有项目。缺失、额外字段、跨身份项目组合均拒绝。项目目录查询必须给 identityId。控制层 `identities()` 只返回本机身份的名称/ID用于切换，不返回其他身份的资料、路径或版本。这是同机本地身份选择，平台身份的证明和账户绑定由 T011 接入，不能将本地身份选择解释为 OAuth 登录。

示例（实际文件数据库，创建真实本地记录）：

```js
import { LocalStore } from '@everyonecode/storage';
const store = new LocalStore('/absolute/authorized/local.sqlite');
const identity = store.createIdentity('本地身份');
const project = store.createProject(identity.ref.stableId, '事项');
const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
const records = store.list(scope);
const snapshot = store.snapshot(scope, '实施前资料');
store.restoreSnapshot(scope, snapshot.id, store.revision(scope));
store.close();
```

后续消费者使用 save/saveBatch（`{entity,expectedVersion}`）、archive、restoreVersion、setPath 等公开方法。初建版本为 1 / expectedVersion=0；更新必须 current+1 / expectedVersion=current。identity/kind/stableId不能搬到不同 projectId。saveBatch 在同一事务中先写所有对象，再验证并保存关系，允许先提交关系项、后提交其目标；缺失引用、过期写入、重复更新导致整批回滚。明确 EntityRef 必须存在历史版本，历史引用不会因改名或路径移动失效。ChangeSet 的 entityUpdates after 引用描述计划目标，不要求它已存在；真正应用及代码/资料跨域恢复属于 T037。

17 种领域对象和五类记忆保持原契约。Provider 只持 credentialRef，凭据字段及常见密钥/私钥/Bearer 模式拒绝落库；自由文本检查是补充，不能保证识别任意形式的秘密，调用方仍须使用 T012 的安全凭据服务。没有本地余额/账本表，不将 UsageRecord 当作服务端余额。恢复已确认文档的旧内容会生成新版本并置为 review_required。

## 持久化、检索与快照

数据库保存 current entries、不可变 history、明确版本的 edges、独立 locations、scope revisions、scoped snapshots；名称和路径不构成对象主键。save成功返回即代表 SQLite事务已提交，history与关联同时保存。运行中的任务状态也作为普通 Task实体持久化，具体调度与进程恢复由 T004 实现，不能自动重新执行远程副作用。

归档是带版本检查的软状态，不删除对象、版本或引用。T003 的通用 archive用于资料对象，身份/项目生命周期由相应服务实施。恢复历史内容保留当前归档状态；恢复范围快照将对象写为新版本、恢复归档标记及路径，将快照后新建对象软归档，保留全部历史。不恢复磁盘源码、远程服务或其他项目。restoreSnapshot必须匹配当前scope revision，防止旧界面覆盖新资料。

长查询（至少三个 Unicode 字符）使用 FTS5 trigram 的引号字面短语；短查询采用限定范围的参数化 instr。用户输入不作为 FTS语法/SQL执行，LIKE通配符不扩大查询。活动资料与归档分别查询。FTS5外部内容表与触发器同事务更新；名称/正文/description是检索文本，不索引密钥引用或跨项目源码。此方案遵循 [SQLite trigram说明](https://www.sqlite.org/fts5.html#the_trigram_tokenizer)，不声称实现中文语义分词。

普通列表/检索/版本/快照目录每次最多200项；快照内容包含该范围全部对象及路径，创建时按同一运行时schema验证容量（最多10000对象/路径及JSON节点限制），超限明确失败，不生成不可恢复的快照。正文最大100万字符按领域schema处理，内部持久化JSON读取不错误套用面向输入文本的1MB限制。大规模索引性能仍待T044实际测量。

## 迁移与故障恢复

打开前用进程lease防止迁移竞争；存活进程占用则unavailable，退出进程的遗留lease可清理后恢复。识别 application_id、user_version 与已应用SQL的 SHA256，拒绝未来格式、其他应用库及缺失/变动迁移记录。

迁移前通过绑定参数的 `VACUUM INTO` 保存一致数据库副本，记录字节 SHA256。SQL迁移、migration_history及user_version在一个EXCLUSIVE事务中提交，使用DELETE journal和synchronous=FULL。迁移异常回滚；进程退出由SQLite恢复已提交状态；journal记录migrating/failed/recovered/ready及备份路径。COMMIT后但journal更新前中断时以数据库user_version为准，不重复执行已提交迁移。[SQLite备份说明](https://www.sqlite.org/backup.html)确认VACUUM INTO是备份方式；Node API兼容性以本任务的锁定运行时实测为依据，并参考[Node SQLite文档](https://nodejs.org/api/sqlite.html)。

失败时先保留数据库、`-journal`（若存在）、migration.json、pre-v*.sqlite和lease，停止相关客户端。正常再次打开让SQLite完成事务恢复；不要直接覆盖当前文件或删除journal。无法打开时，核对副本SHA256后把副本复制到**新的恢复目录/文件**，用相容应用打开并比对对象/历史，再决定原目录切换。未来格式必须换成相容应用，不能人为降版本迁移生产资料。测试会在隔离样本中构造未来版本；这不是用户数据恢复操作。

工作线程/响应超时显示失败，要求重新读取确认最后已提交版本，不能认定写入未执行后盲重试。数据库写入失败时保留编辑文本，版本冲突明确拒绝并提供“读取已保存版本”。本地事务只包含资料，不宣称磁盘、远程请求和SQLite是一个原子事务。

## 桌面复现与验收

`pnpm dev:desktop` →“本地资料与恢复”→“读取本地资料”。可创建本地身份/三端项目资料范围、新记忆/文档、编辑名称正文（600ms防抖自动保存）、检索、软归档/取消归档、查看/恢复历史、保存/恢复范围快照。等待、成功、冲突、连接失败和迁移副本均可见。这是持久化基础入口，完整记忆中心/文档工作流/项目运行分别由T018/T017/T006接入。

`pnpm verify:task -- T003` 运行lint/typecheck/22项测试/build/实际Electron存储操作，以及T002契约和T001工程UI回归。隔离样本、失败尝试和最终记录在 `artifacts/evidence/T003`；不会覆盖T000～T002历史证据。`--strict-external`仍因上游外部项非零退出，三端发布门槛保留。
