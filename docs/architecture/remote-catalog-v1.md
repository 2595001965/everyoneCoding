# 远程模型目录与价格版本 v1（T052）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

## 实际入口

1. 为已授权测试 PostgreSQL 配置 `PLATFORM_DATABASE_URL`，构建后执行 `pnpm migrate:platform`。账户 v1、邮箱 v2 维持原校验和；目录使用独立 `platform_catalog_migrations` v1，启动不自动迁移。
2. `pnpm dev:platform` → 门户“模型目录与定价管理”。输入由账户登录服务取得的运营访问凭据，读取目录，选择/新建渠道与模型，配置公开调用入口、协议、能力、启停、推荐默认以及价格。普通用户与失效登录态不能操作；角色由服务端会话和事务内的数据库账户核验。
3. `pnpm dev:desktop` → “模型与渠道” → 读取模型目录 → 在“远程模型目录”保存完整地址（例如本机 `http://127.0.0.1:4310/catalog/v1`）→ 明确刷新。读取价格、来源、配置/目录/价格版本、生效时间与缓存状态；在同一模型选择器中选取远程模型并设置用户/项目默认，或固定本次选择。

目录不会自行提供模型网关。公开入口是客户端可访问的调用地址，不是隐藏上游密钥的替身；需要平台账户认证的网关由 T011/T055 接入，未接通时调用会真实失败。T052 不扣费、不返回余额、不部署服务、不发布收费入口。自定义直连继续使用本地系统凭据与现有 T013/T014 调用路径。

## 接口与身份

共享运行时 schema 位于 `packages/contracts/src/catalog.ts`。渠道/模型使用既有 UUID 与 `ModelRef`；组合身份仍为 `[providerId, modelId]`，端点与 configVersion 是调用配置。两个渠道的同名模型互不覆盖；同渠道不能用另一端点伪装成第二个同名模型。

- `GET /catalog/v1`：公开目录、能力、推荐默认和全部发布价格；只读、限流、`no-store`，不接受客户端角色声明或上传源码/记忆。响应带 catalogId、version、updatedAt、fetchedAt、expiresAt（5 分钟）。
- `GET /v1/admin/catalog`：运营读取；`POST /v1/admin/catalog`：`save-provider`、`save-model`、`set-default`、`publish-price`。严格 schemaVersion=1、expectedVersion；额外密钥/凭据/头字段拒绝。
- 写操作在 PostgreSQL 行锁中核对全局目录版本，冲突 HTTP 409；单次变更、目录历史与审计同事务提交。响应丢失不能推断未提交，先读取当前版本，禁止自动重放。

发布价格含独立 UUID、模型引用、每模型递增版本、publishedAt/effectiveFrom/source、币种和分项规则。只追加，无修改或删除 API；数据库触发器同时拒绝价格和目录历史的 UPDATE/DELETE。管理员数据库所有者可修改 schema，不作为应用级授权能力。启停保留全部价格历史；停用当前推荐渠道/模型清除远程推荐默认，不修改客户端明确默认。

## 精度和生效规则

普通输入、输出、缓存读取、缓存写入分别是 `unknown(reason)` 或 `priced(unitTokens, mode:graduated, tiers)`。金额保持精确十进制文本：最多 18 位整数和 12 位小数，不经浮点转换；`0` 只表示明确公布的零价，空白不能变成零。币种为三个大写字母，单位为明确 Token 数。

阶梯 fromTokens 从 0 严格递增，按该分项的 Token 数分段累进；不是每个阶梯全量累加，也不把缓存读写重复计入普通输入。费用算法与官网回退归 T053，结算归 T054。此协议不猜测未声明的其他收费类别或缓存期限收费；后续扩展必须版本化并迁移消费者。

生效价格为该组合身份中 effectiveFrom 不晚于固定时间的最新版本；未来版本可查看但不参与当前价格。服务拒绝追溯发布时间（仅给即时提交 5 秒传输容差）、重复生效时间和重复价格 UUID。已发请求的价格引用随固定快照保存，后续发布不回写历史请求。

## 客户端缓存与固定选择

`packages/remote-catalog` 在 storage worker 中负责网络与缓存，renderer 不接触文件。每个本地身份独立缓存于 userData 的 `storage/remote-catalog/<identityId>.json`。保存来源不联网；切换来源是明确操作，不把旧源目录当作新源结果。GET 不发送用户源码、记忆或系统模型密钥，不跟随重定向；HTTPS 或本机 HTTP，禁止 URL 内凭据/查询/片段。

只有完整通过运行时、身份、版本、有效期校验的响应才 fsync 后原子替换缓存。拒绝未来格式、降版本、同版本内容改变、catalogId 变化、过期/异常时间、超过 1 MB 或坏 JSON。刷新超时 5 秒，可取消；失败保留原缓存，显示 `cached/stale`。重启后未确认网络也显示缓存状态，读取本地配置不会隐式联网。损坏缓存不阻断本地 Provider；明确重新保存来源时原文件复制为 `.preserved` 后才新建配置。

来源配置和刷新按身份互斥；跨身份请求拒绝，项目与用户默认继续存于既有 SQLite/CAS，远程目录只读投影。远程目录与本地 UUID 冲突或合并后超出容量时，远程部分标 unavailable；本地配置和移除/重配来源的界面仍可用。用户明确选择优先级是会话/Agent → 项目 → 用户 → 远程推荐。失效的明确默认拒绝解析，不静默切换渠道。远程刷新不写本地 Provider、用户/项目默认或运行中任务。

固定结果携带完整 Provider/Model 配置和可选 catalog pin（source、catalogId、catalogVersion、expiresAt、完整 PriceVersion）。Agent 会话快照及各次底层请求保留该字段；OpenAI/Anthropic 独立请求的持久记录也保存该 pin，旧无目录记录仍可读取。无价格保持缺失/unknown，不能据此显示 0 费用。

## 容量、失败与恢复

目录最多 100 渠道、200 模型、1000 价格版本，并受既有 JSON 深度/50000 项校验上限约束；无截断或假分页。客户端既有视图总量仍上限 200 Provider/Model，合并超限只拒绝远程部分，需扩展协议后继续。HTTP 管理输入 100 KB；客户端缓存/GET 响应读取上限 1 MB。目录版本不符、未来迁移、坏数据和数据库故障保留原库/缓存，使用兼容版本和明确重读；不改 checksum、不强降版本或删除账户数据。

标准复现：`pnpm verify:task -- T052`。测试用独立 SCRAM PostgreSQL 18.6、真实 Fastify HTTP、Electron/worker/SQLite 与 Edge；价格和登录证明是明确隔离输入，自定义模型 SSE 是协议样本，不冒充真实第三方模型或厂商收费。

实现依据：PostgreSQL [行锁](https://www.postgresql.org/docs/18/explicit-locking.html)与[一致读取隔离](https://www.postgresql.org/docs/18/transaction-iso.html)。当前服务端读取用 REPEATABLE READ，写入用行锁/CAS。三端首发范围和 T045/T066 的 all_done 发布门槛不变。
