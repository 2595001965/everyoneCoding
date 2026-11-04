# 平台账户基础 v1（T007）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

平台采用 ADR-0001 的 Fastify 5.12.5、pg 8.23.1、PostgreSQL 18.6。账户库与用户项目业务后端、本地 SQLite 相互独立；不上传源码、记忆或模型凭据。T007 提供真实账户服务、迁移、会话及权限；邮箱/Google/GitHub/微信证明控制权的适配器分别属于 T008/T009/T010，桌面绑定属于 T011。

## 服务契约

共享浏览器安全协议为 `packages/contracts/src/platform.ts`，使用已有 StableId/UTC 时间校验。平台 `userId` 是服务端账户 ID，未来本地 Identity.accountId 使用此 ID，不能把本地 Identity.stableId 当成账户 ID。租户范围从服务端会话关联的账户查询，忽略客户端 user/tenant/role 声明。

`AccountService.acceptVerifiedLogin({provider,subject,displayName},requestId)` 仅供受信任服务端登录适配器调用，必须先证明对 provider subject 的控制权。没有接受客户端自报第三方身份的 HTTP 登录/注册入口。subject 由适配器按其协议规范化；同邮箱、同展示名或跨 provider 同 subject 都不能静默合并。后续绑定/解绑复用此库并独立验证证明，不在 T007 提前实现。

事务使用同一个 pg PoolClient；事务内 advisory lock 按 provider/subject 加锁，数据库 UNIQUE(provider,subject) 为最终约束。新账户自动 active/user，无注册审批。角色不接受注册输入；运营角色只能由受控数据库运维授权，登录会话每次检查最新账户状态/角色。

| HTTP | 行为 |
| --- | --- |
| GET /v1/account/me | 按 Bearer 会话读取自己的账户 |
| GET /v1/account/users/:userId | 仅允许读取当前账户；其他账户 403 |
| GET /v1/admin/audit | 运营角色才能读取最近 100 条审计；普通用户 403 |
| POST /v1/session/refresh | `{schemaVersion:1,refreshToken}`；返回轮换后的会话 |
| POST /v1/session/logout | Bearer 会话；事务撤销会话并审计，204 |

随机 256 位 opaque token；访问有效期 15 分钟，刷新绝对有效期 30 天，不在刷新时延长。库里只保存 SHA256。刷新持有会话/账户行锁，替换访问和刷新 token；旧刷新哈希保留为历史。重复使用历史刷新 token 撤销整个会话，先提交撤销再返回 401。并发刷新只会交付一次新会话，响应丢失不可盲重试旧 token，应重新登录。注销与刷新按数据库行锁串行；重启不会恢复被撤销的会话。

服务端生成不可由请求头覆盖的 requestId，错误只有版本、code、请求 ID、中文原因和恢复说明，不输出 SQL、连接串、token、请求正文。Fastify 默认不信任代理头；数据库持久计数按 IP 哈希/分类/分钟限制 account 120 次、refresh 20 次，API 重启不重置。429 返回 Retry-After:60。后续部署有可信反向代理时必须明确配置且重新验证，不能直接开启 trustProxy=true。

审计存储 action/outcome/code、服务端身份/租户/session/request ID 与时间；不记录 HTTP body/headers、上游凭据、源码或记忆。身份登录、刷新、注销的成功审计在业务事务内，失败事务不会留下半账户。HTTP 权限/格式/限流失败写拒绝审计；数据库断连时安全返回 503，无法落库的拒绝事件不宣称已审计。运营查询只返回受限公开事件字段。

## 本地运行

1. 提供独立已授权 PostgreSQL 18.6 数据库，设置进程环境 `PLATFORM_DATABASE_URL`。支持已有本地服务或 `apps/platform-api/compose.yaml`（固定镜像、loopback 端口、独立卷、SCRAM）；Docker 配置需要 `PLATFORM_DB_PASSWORD`。此文件未被本轮实际执行，原生 PostgreSQL 验证另有证据。
2. 执行 `pnpm build`，再执行 `pnpm migrate:platform`。迁移由显式 CLI 执行，启动不会自动改数据库；v1 是新增账户表，事务/全局锁/SQL SHA256 校验，拒绝未来或被改写的迁移历史，无自动 down。先保存备份；首次迁移遇到既有同名对象会整批回滚，不能覆盖。
3. `pnpm dev:platform` 启动 API/门户。`/health/live` 表示进程，`/health/ready` 真实查询连接和账户迁移；缺配置或迁移失败返回 503。环境示例不会自动加载秘密，需向启动进程注入。
4. 门户 **平台账户与权限 → 会话诊断入口** 可输入受信任登录适配器返回的会话，读取/刷新/退出及检查运营权限。诊断 token 仅保留页内内存、password 输入；无 localStorage/sessionStorage，刷新页面清空。该入口不冒充四种真实注册页面；这些归后续任务。

本轮验收独立启动官方 Windows PostgreSQL 二进制，initdb 创建 SCRAM 测试库，仅绑定 127.0.0.1，使用随机内存密码并删除初始化密码文件；不安装系统服务、不接触用户已有库、不发布服务。SDK 缓存为忽略目录。复现需提供 `PLATFORM_TEST_POSTGRES_BIN` 指向 PostgreSQL 18.6 bin；缺少工具会失败，不能跳过为绿。

`pnpm verify:task -- T007` 实际执行静态、类型、构建、PostgreSQL/HTTP/核心契约测试、Edge 门户、前置契约与工程 Electron/门户回归。证据输出到 T007 独立目录。登录证明使用明确的服务端契约输入，数据库、账户、HTTP、权限和浏览器都真实执行；不代表真实邮件或 OAuth 授权。

## 恢复与限制

- 无数据库、未迁移、坏/未来迁移、格式/容量、禁用账户、会话过期、刷新重放、权限和限流均有失败路径。刷新/注销取消只结束等待，可能已提交；先读会话，未知刷新结果需重新登录。页面不自动重试写请求。
- 整库备份由数据库原生工具管理，迁移失败保持事务前数据；版本不匹配使用相应发布，不能手改 checksum 绕过验证。代码回退不降级或删除数据库；保留 session/audit/identity 和迁移历史。数据库损坏、硬件断电、生产 HA/恢复和新机器演练未在本任务执行。
- 运维应按约定保留审计并清理过期 session/refresh history/rate buckets；当前不会擅自删除历史。单 IP 固定窗口限流适用于本地/单直连 API，生产全局代理与更细账号风控由部署配置扩展。运营权限授予没有公网自助入口。
- 本任务不提供支付、账本、价格、OAuth/邮件密码或收费模型功能。三端同期首发不变，T045/T066 必须全部前置 done 并完成各自真实验收。

实现依据（2026-10-13）：[node-postgres 单客户端事务](https://node-postgres.com/features/transactions)、[PostgreSQL 18 锁](https://www.postgresql.org/docs/18/explicit-locking.html)、[Fastify 生命周期](https://fastify.dev/docs/v5.12.x/Reference/Hooks/)、[PostgreSQL Windows 官方入口](https://www.postgresql.org/download/windows/)、[EDB 二进制分发](https://www.enterprisedb.com/download-postgresql-binaries)。
