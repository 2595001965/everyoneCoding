# 邮箱认证 v1（T008）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

本任务沿用 T007 的 PostgreSQL/Fastify/平台账户与会话，增加独立邮箱凭据、一次性证明和邮件 outbox。T009/T010 的第三方授权、T011 桌面绑定、T056 完整门户仍由各自任务负责；三端同期首发范围不变。

## 用户入口和协议

`pnpm dev:platform` → 门户顶部 **邮箱账户**。注册填写邮箱和显示名称，邮件收件人打开链接后设置密码并确认，账户立即 active/user，无管理员审批。注册请求不接受密码、角色或目标 userId，也不先创建不可使用的用户。任何预注册者都不能替收件人设定最终密码。

| HTTP POST /v1/auth/email/ | 版本 1 请求 | 成功结果 |
| --- | --- | --- |
| register | email、displayName | 通用 accepted；符合条件时排队验证邮件 |
| resend | email | 通用 accepted；已申请且未注册的邮箱可重新申请验证邮件 |
| recover | email | 通用 accepted；已启用并有邮箱凭据的账户排队恢复邮件 |
| verify | token、password | 邮箱控制权验证、密码保存、账户/会话创建与令牌消费同一事务，返回 T007 PlatformSession |
| login | email、password | 相同邮箱账户的新会话 |
| reset | token、password | password_changed；全部旧会话/刷新凭据撤销，重新登录 |

请求均包含 `schemaVersion:1`，额外字段拒绝；公共契约在 `packages/contracts/src/email-auth.ts`，服务/API/门户共同消费。刷新、退出、自己的账户读取继续使用 T007 既有接口，随机 token 和权限体系不另建。

邮箱去首尾空格、全部转小写，v1 明确支持常用 ASCII mailbox/domain（本地段不超过 64 字符、地址不超过 254 字符）；不折叠 plus tag/dot、不猜测 Gmail 别名、不把相同邮箱的第三方账户静默合并。不支持的引号型/EAI mailbox 返回 400。密码按原样保留空格，15～128 字符、UTF-8 不超过 512 字节，拒绝 NUL；无强制符号拼凑规则。

验证链接 30 分钟、恢复链接 15 分钟，256 位随机 token，数据库仅存 SHA256；不同 purpose 不可互用。重发使此前同类未消费链接失效；恢复成功使其他未消费证明失效。Proof 再检查/消费在事务内，使用 T007 同一 email subject advisory lock。并发验证只成功一次；凭据写入失败不会留下用户、会话或已消费证明。

密码采用 Node 24 内置异步 scrypt：N=131072、r=8、p=1，16 字节随机 salt、64 字节派生值，算法参数随哈希保存，timingSafeEqual 比较。每进程最多两个 KDF 同时运行，超载 429；没有不受限的内存队列。不存在邮箱/错误密码执行同等 KDF；邮箱恢复/注册/重发返回相同状态、内容和冷却提示，SMTP 在响应之外处理，常见 DB 路径延迟补齐到至少 250ms。这不声称提供数据库在任意负载下的严格恒时保证。

申请邮件使用共享持久限流：每邮箱每分钟桶 1 次、每 IP 每分钟桶 10 次；登录每邮箱 10 次、每 IP 20 次，另继承 T007 的公共预算。429 与 Retry-After:60 可视化。限流不依赖是否存在账户，重建 API 不能重置计数。恢复不返回投递状态、账户 ID 或“不存在邮箱”。

邮件 URL 由服务端可信 `PLATFORM_EMAIL_PORTAL_URL` 生成，客户端不能传回调地址。Token 使用 fragment，GET 链接不消费证明；门户读入后立即移除 fragment，凭据/密码/会话只留页内内存，不写浏览器存储，no-referrer。页面刷新后可重新打开原邮件；取消等待只中止客户端等候，事务可能已提交，未知刷新结果应重新登录，不盲目重放旧 token。

## 可配置发送器和本地收件工具

新增锁定依赖 Nodemailer 10.1.0、@types/nodemailer 8.0.2，其余版本不升级。

1. 为已授权独立测试库注入 `PLATFORM_DATABASE_URL`，执行 `pnpm build`、`pnpm migrate:platform`。显式 CLI 校验 v1，新增邮箱 v2；启动不会自动迁移。v1 数据保留，v2 自身事务/锁/checksum 幂等，未来/篡改版本拒绝。旧 T007 运行时已兼容本版本 v2；不能回退到旧二进制并手改历史。v1/v2 是两次独立迁移，不能声称二者天然构成单次原子迁移。
2. 为 outbox 配置私有 `PLATFORM_EMAIL_KEY`（32 随机字节的 base64）。本机可执行 `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`，在本地 .env 保存，不提交。缺 key/非法模式使启动安全失败；未设置 mode 时签发邮件接口 503，已有邮箱的登录/verify/reset 可使用其存量证明及凭据。
3. 本地开发配置 `PLATFORM_MAIL_MODE=local`、`PLATFORM_EMAIL_PORTAL_URL=http://127.0.0.1:5174/`、`PLATFORM_MAIL_INBOX=artifacts/runtime/email-inbox`。运行 `pnpm dev:platform` 和 `pnpm dev:mail-inbox`，浏览器打开 `http://127.0.0.1:8025/`，完成真实文件投递、读取、链接验证。CLI 都读取根 .env；收件箱可刷新，监听固定 loopback，拒绝其他 Host、Origin 和路径，不作为平台公开 API。local mode/工具在 NODE_ENV=production 下拒绝启动。
4. 外部配置 `PLATFORM_MAIL_MODE=smtp`、可信 HTTPS portal URL、SMTP_HOST/PORT/USER/PASSWORD/FROM。465 使用 TLS，其他端口强制 STARTTLS、证书验证和 TLS1.2 以上，无明文降级；连接/握手 5 秒、socket 15 秒超时。实际 sender 发送文本邮件，检查 SMTP 接受收件人；没有把 verify() 或仅连上服务器当作收件箱验收。平台 API 本身保持 loopback；远程部署需要已授权 HTTPS 代理并另行验收。

本地 JSON 邮件包含可用链接，属于私有开发数据；保存在忽略的运行目录，不能进证据、导出或公共服务。POSIX mode 不代替 Windows ACL，应按部署环境保护运行目录/数据库备份。测试截图仅截门户，凭据输入掩码，避免收件箱原始链接进入证据。

## 投递失败和恢复

数据库 outbox 的 token 使用 AES-256-GCM 和 intent ID AAD 加密，与 intent/request ID 一起先提交，之后 dispatcher 用行锁/SKIP LOCKED 领取，pending→sending，然后实际发送并保存 sent/unknown 审计。SMTP 失败可能发生在收件服务器已接受之后，因此统一保留 unknown 而非假设未发送；sent/unknown 擦除 outbox 密文。到期、已消费、失效的 pending 标 superseded 并擦除密文。

中断后的 sending 表示外部结果尚未核对，重启不会自动重发；多个 API dispatcher 不会同时领取同一 pending。新申请创建新 token 并使旧 token 失效，不重放旧发送。运营可用 T007 审计界面的 email.delivery/SENT/UNKNOWN 核对 request ID，也可在受控数据库中核对 outbox intent/state/attempted_at。不要向未登录申请者开放按邮箱查询投递结果。

数据库断连、v2 未就绪、缺 sender、坏 JSON/额外字段、KDF 超载、重复/过期证明和禁用账户均安全失败；错误只包含 request ID、原因和恢复建议，不回显 token、SQL、地址正文或 SMTP 密钥。邮件失败仍返回账户存在性中立的申请结果，收件人可按界面冷却提示重新申请。审计不记录原密码/token/邮件正文。

回退代码前保存 PostgreSQL 原生备份、v1/v2 迁移记录、账户/身份/会话/凭据/intents/outbox/audit 和 key；无自动 down/删表。丢失 key 的 pending 不可恢复明文，保存未知事实并由用户重新申请；不得改 checksum、猜测已投递或自动重放。已交付数据库凭据不能转换为旧版明文密码格式。

## 实际检查和外部验收

`pnpm verify:task -- T008` 运行 lint/typecheck/build、真实原生 PostgreSQL 的邮箱/T007/共享契约回归、真实本地收件箱+Fastify+Edge 门户操作和前置 UI。`--strict-external` 必须因未通过继承项拒绝完整通过。本机 PostgreSQL SDK 默认使用 T007 的独立 18.6 缓存，也可指定 PLATFORM_TEST_POSTGRES_BIN；未安装时验证实际失败，没有 in-memory SQL 成功替代。

外部测试必须在明确指定的 SMTP 测试环境和由用户控制的收件身份进行：

1. 使用新的指定邮箱从门户发起注册，在实际收件箱收到验证邮件，保存脱敏邮件 Message-ID、接收时间、SMTP 服务/环境及服务端 request ID/outbox sent（不保存有效链接或密钥）。
2. 在门户打开实际邮件并确认，账户 active/user 可读取；退出后重登同一 ID。核对库中 scrypt 参数、密码/token 哈希，不导出凭据值。
3. 对过期、重复、旧重发链接实际核对 401；恢复存在与不存在邮箱的公共响应相同。对真实注册邮箱收到恢复邮件，完成重置；旧密码和所有旧会话失效，新密码登录相同账户。
4. 验证实际发送失败/断线及取消等待的报告与重新申请；只记录非敏感状态/ID。保留实际浏览器截图与邮件接收证据，不能以本地 inbox、协议服务器或 SMTP accepted 代替最后收件箱链路。

当前没有 SMTP 测试配置或指定外部收件身份，该项 **not_run**，T008 只能 implemented。所有 T007 继承的三端原生、其他登录、模型、签名、导入、部署/账本/恢复和云 CI 等外部项仍待验。T045/T066 前置全部 done 的门槛未解除。

实施依据于 2026-10-13 核对：[Node 24 scrypt](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback)、[OWASP 密码保存](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、[OWASP 密码恢复](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)、[Nodemailer SMTP](https://nodemailer.com/smtp)。这些来源用于密码/恢复和发送器策略，本地与外部验收仍以实际结果为准。
