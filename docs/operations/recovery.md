# 一致备份、恢复与账本核对

> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以[本次发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。

本次仍完整验证平台备份／恢复、账本核对、Windows 升级／失败回退／退出恢复、源码与全部资料的导出恢复。已有 iOS 资料属于受保护数据，暂停开关不能使其不可读、丢弃或不能导出。下方 Runner 恢复段保留原说明，仅用户明确恢复范围且授权环境就绪后执行；本次不新建或运行 Apple 任务。

本页面向授权运维账户。平台数据库是账户、价格、网关、预算、账本与审计的权威来源；用户项目源码、桌面 SQLite、操作系统凭据和 Runner工作目录属于独立恢复域。平台备份不要求也不包含整个用户项目上传。测试/生产配置和备份不可混用。

## 平台私有备份

先运行完整 health/reconcile，准备私有备份父目录、同版本 PostgreSQL 18.6 的 `pg_dump/pg_restore`，设置 `POSTGRES_BIN`。备份输出目录必须不存在；命令不会覆盖旧备份。执行时传入已选环境的 profile 和私有 env：

```sh
node --env-file=/etc/everyonecode/platform.env tooling/deploy/ops.mjs reconcile --profile tooling/deploy/profiles/test.json
node --env-file=/etc/everyonecode/platform.env tooling/deploy/ops.mjs backup --profile tooling/deploy/profiles/test.json --output /private/backups/platform-2026-10-26
```

工具在真实 PostgreSQL repeatable-read/read-only 事务中导出 MVCC snapshot，按同一 snapshot 计算 public 全部平台表的逐行规范 JSON 摘要、行数和账本核对，再让 `pg_dump --format=custom --snapshot=<本次快照>` 导出同一数据视图。事务成功结束后保留 `database.dump` 和 `backup.json`；清单只含版本、来源数据库名、时间、摘要、行数及状态计数，不含行数据/连接凭据。金额在 SQL numeric 中比对，不转 JavaScript 浮点；reserved/reconciling 仍占用余额，不按0释放。

该实现针对独占 public schema（至多1000个表）；出现其他用户 schema、未知迁移或账本投影不一致会失败，保留源库以便取证。全表排序与备份可消耗磁盘/IO，工具总超时10分钟、每次SQL超时60秒；大于实测规模需预先做容量演练。行数据使用游标分批哈希，不在 Node 一次加载整库。备份可在有事务写入时得到一致表快照，但上线切换/灾难恢复必须先停写，处理数据库序列、上游副作用与可能的快照之后请求，不能把 MVCC 当作外部供应商事务。

**dump 是包含真实账户资料及加密渠道凭据的私有灾备文件。** 不放在公开交付包、证据截图、Git或网页目录。数据库 URL、PGPASSWORD 只注入子进程环境，不出现在命令参数、错误输出或清单。Unix 目录0700/文件0600；Windows与共享盘由负责人设置真实 ACL。静态清单不含真实密钥不表示 dump 可以公开。需要加密存储、离线副本、保留期和跨机器演练，由环境负责人配置外部保管；本任务未实现自动轮换或云上传。

备份失败不输出成功清单；部分目录和可能的 dump 留在原处，不删除取证。连接/工具错误只返回安全错误码和恢复说明。修正原因后使用**新目录**重新备份；不要手改清单让它“通过”。

## 恢复到新隔离库

1. 保管方核对可信备份和对应应用版本，记录演练负责人。SHA256 检测损坏，不提供来源签名；只恢复受信任的私有归档，pg_restore 会执行其中 SQL。
2. 在同一 test/production 环境创建新的独立空数据库，例如 `ec_restore_test`（生产演练使用 `ec_restore_production_drill`）。专用恢复连接使用拥有新库建表/函数权限的角色，禁止连接源库；不要让API/定时任务连接此库。profile 的 restoreDatabase 必须精确匹配该库名，并以 `ec_restore_` 开头。
3. 在私有 env 中注入 `RESTORE_DATABASE_URL`；`PLATFORM_DATABASE_URL` 仍保留源库。确认目标无用户对象，执行：

```sh
node --env-file=/etc/everyonecode/platform.env tooling/deploy/ops.mjs restore --profile tooling/deploy/profiles/test.json --input /private/backups/platform-2026-10-26 --confirm-empty-restore
```

4. 工具先验证归档 SHA256、环境及清单，再检查真实目标库名和空库。原生 `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges` 恢复完整归档；不会使用 `--clean`、DROP或覆盖源库。目标有对象、与源同名、跨环境、损坏归档会拒绝。恢复失败保留原备份与目标诊断；不自动清库/重试。
5. 恢复后逐项验证**当前代码所有模块迁移校验值**、每张 public 表的行数及所有行 SHA256与备份完全相等，再验证余额=不可变流水、预占=reserved/reconciling在途总额。只在全部一致时返回 passed。触发器、约束、序列和函数由完整归档恢复；其中金额/不变历史触发器在本地演练另经实际拒删验证。角色/权限未恢复，环境负责人需重新授予最低权限并验证API访问。
6. 在隔离库重新检查账户、本人账单、价格版本、费用凭证与预算；不得发出模型/邮件或重放未完成远程任务。源库停写并核对快照之后的外部请求/账单后，再由负责人决定切流。恢复连接成功或健康200不能替代这一决策。

未知请求始终按原 logicalRequestId、attemptId、upstreamRequestId/responseId核对，保留原钉住价格与真实用量。平台门户“运营请求/账本”可查看，网关核对接口为 `POST /v1/gateway/reconcile`（本人会话和原logicalRequestId），实际是否可精确结算取决于可信供应商用量。没有权威用量/费用时保持 reconciling；不得按0结算、猜Token、自动换渠道重试或直接 UPDATE/DELETE流水。投影不一致先保存库，资金调整只能通过有幂等键和依据的运营入账/调整接口。该 SQL 对账验证平台内部一致性，`supplierInvoiceVerified=false`，不能当作供应商现金账单已经核对。

## 桌面、公开导出和 Runner

- 桌面升级前通过“运行诊断 → 客户端更新与恢复”生成已静止 userData 的私有备份，保留 `backup.json`、SQLite、journal、Agent/请求日志、变更集、上下文和对应版本。系统加密凭据可能依赖原 Windows 用户/设备；跨机器需负责人重新注入登录与模型凭据，不承诺复制密文即可解密。
- 用户项目源码与资料用“导入与导出 → 完整导出”按 T043 的一致快照导出，公开格式的 manifest/摘要用于重新导入核对。导出期间暂停/隔离写入，报告失败文件；不要手工拼接 Agent 正在写入的代码和旧资料。迁移回退须先关闭客户端，使用兼容版本及对应完整副本，不清除用户项目。源码与资料的真实恢复证据继承 T043，不用平台数据库备份代替。
- Runner（Apple 当前暂停，仅恢复范围后使用）先停止接收构建/设备任务，记录所有原任务ID，再停止专属进程，备份独立 BUILD_RUNNER_ROOT及资料/日志/制品。恢复到同一授权Apple工具链，启动后按原ID查询 unknown，不重新提交“同一个”构建。Keychain、证书及profile另行私有恢复。当前没有真实Apple主机，相关备份恢复、签名和原生联调仍not_run。
- 平台/客户端/Runner的应用回退都不降数据库格式。先备份当前状态，再使用对应旧版本及其格式副本；上游结果未知和历史费用仍按原请求核对。不能通过回退删除已经产生的费用或覆盖用户后续成果。

本地可复现演练：`pnpm verify:task -- T065`。脚本创建全新原生PG集群，执行所有迁移、账户/价格/真实账本操作和未知预占，原生备份后在新库恢复并逐表比较。测试价格/登录证明为显式隔离夹具；数据库、HTTP、文件、代理、浏览器和恢复真实执行，没有供应商收费或真实支付。跨主机、备份介质丢失、真实硬件断电和生产RPO/RTO须另验，不能据本机演练填写想象数值。
