# EveryoneCode 部署与运维交接

本说明对应 T065，基线为 [ADR-0001](../architecture/ADR-0001.md) 和锁文件。当前提供可运行的测试部署、私有备份/恢复、只读对账、静态门户与健康检查。生产环境、正式 Windows 签名及跨机器灾备须依当前有效证据独立验收。用户本轮已授权完成验收后实际发布；只完成本机健康检查不表示发布。

> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以[本次发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。

T045／T066 按当前子项有效证据聚合，所有纳入外验须清零；暂停 Apple 不算通过、不计本次阻塞。平台部署、门户、数据库恢复与发布后服务访问全部属于本次，不因缺 Mac 而免验。

## 入口与职责

| 入口 | 实际作用 |
| --- | --- |
| `node tooling/deploy/ops.mjs check --profile <配置>` | 校验环境隔离、密钥格式、回调同源及注入完整性；不连供应商、不输出秘密 |
| `node tooling/deploy/ops.mjs health --profile <配置>` | 实际 HTTP、完整模块迁移/校验值、只读账本对账、按当前范围排除暂停 Apple 探测；保留原恢复入口 |
| `http://127.0.0.1:5174/operations` | 可视化刷新门户、API 存活和账户库就绪，显示断连及恢复方向 |
| 平台门户 | 账户、目录、价格、账本、运营、请求、统计/预算等既有真实界面 |
| [恢复说明](recovery.md) | 一致快照、原生 pg_dump/pg_restore、恢复后全表摘要与账本核对 |
| [Windows 客户端](windows-client.md) | 安装包核验、私有升级副本、迁移、更新回退和诊断 |
| [环境输入与交付清单](../releases/environment-handoff.md) | 负责人所需输入、待验证项及发布限制 |

运维工具退出 0 表示本次操作通过；health 有缺失环境时退出 2，失败退出 1。配置检查通过只说明输入格式完整。现有 `/health/ready` 只验证账户迁移，不代表目录、网关、预算等全部就绪；因此完整运维检查另外逐项复用模块的 Ready 校验。健康检查不发起模型、邮件、资金或构建调用，Runner 能力通过也不代表原生构建通过。

## 从空环境部署测试平台

1. 准备独立授权主机/数据库，安装 Node **24.21.0**、pnpm **12.6.0**、PostgreSQL **18.6** 及同版本客户端工具。按锁文件执行 `pnpm install --frozen-lockfile`、`pnpm build`。门户运行编译产物，不使用 Vite 开发服务器提供生产服务。
2. 建立平台独占数据库和数据库角色；不连接用户项目业务数据库。可复用现有 `apps/platform-api/compose.yaml`：运行前注入 `PLATFORM_DB_PASSWORD`，执行 `docker compose -f apps/platform-api/compose.yaml up -d`。该配置只绑定 `127.0.0.1:5432`，PG18 数据卷为 `/var/lib/postgresql`，不得用 `down -v` 清除有用数据。没有 Docker 时使用原生 PG；T065 实测为原生隔离集群，未声称 Docker 已运行。
3. 复制 `tooling/deploy/platform.env.example` 到仓库外的私有文件（以下示例 `/etc/everyonecode/platform.env`）。将 `NODE_ENV=test`、`PLATFORM_PORT=4310`、独立 `PLATFORM_DATABASE_URL`、随机 `PLATFORM_GATEWAY_KEY` 注入文件。生成网关密钥可运行 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`，只写入私有保管位置；保留原密钥才能解密旧渠道凭据。生产和测试使用不同库、角色、密钥和域名。
4. 用 `tooling/deploy/profiles/test.json` 检查输入，再迁移和启动。以下命令在仓库根目录运行，Windows 将绝对路径改为本机私有路径即可。Node 的 `--env-file` 不覆盖父进程已有变量；启动前清理同名旧变量，不能混用生产 shell。脚本不会自动读取仓库 `.env`。

```sh
node --env-file=/etc/everyonecode/platform.env tooling/deploy/ops.mjs check --profile tooling/deploy/profiles/test.json
node --env-file=/etc/everyonecode/platform.env apps/platform-api/dist/accounts/migrate.js
node --env-file=/etc/everyonecode/platform.env apps/platform-api/dist/main.js
```

另开终端启动实际门户和检查：

```sh
node tooling/deploy/portal-server.mjs --profile tooling/deploy/profiles/test.json
node --env-file=/etc/everyonecode/platform.env tooling/deploy/ops.mjs health --profile tooling/deploy/profiles/test.json
```

5. 打开门户及 `/operations`，刷新健康；完整 health 的 API、代理、8 个迁移组及账本均须通过。Apple Runner 已在当前清单明确暂停，健康聚合须单列暂停并排除本次必验；平台／代理／迁移／账本等纳入项失败或未验仍非零。旧验证器若仍机械因 Runner 未配置阻断，应先同步范围消费者，不能关闭整个严格外验。默认不发送邮件；若需本地链接，可显式配置 `PLATFORM_MAIL_MODE=local`、`PLATFORM_EMAIL_KEY`（随机 32 字节 base64）、同源 `PLATFORM_EMAIL_PORTAL_URL` 和私有 `PLATFORM_MAIL_INBOX`。本地收件箱不等同真实邮件投递。
6. 平台运营身份不靠公开注册接口授予。首次通过真实已验证方式注册后，由有数据库管理授权的负责人按 `platform_users.id` 精确核对身份，在受审计管理窗口仅将该行 role 设置为 operator，记录工单与执行人。不得按邮箱相同合并账户或给所有用户升权。其余渠道/价格/凭据/入账操作均通过门户运营界面；测试信用入账不代表支付渠道接通。

迁移入口顺序为 accounts → email → catalog → ledger → gateway → budget → OAuth → WeChat；各模块有事务、已知版本及 SQL 校验值。重复运行应幂等，未来/篡改/部分历史会拒绝。入口整体并非跨模块单一事务：失败先备份并检查已提交模块，再重试已知版本，不能删迁移记录或修改 checksum。API 不会自动迁移数据库。

## 生产配置与后台托管

复制 `profiles/production.example.json` 到仓库外并替换 `.invalid` 域名；模板不是已分配的环境。设 `NODE_ENV=production`，完整配置真实 SMTP、Google、GitHub、微信网站应用、HTTPS 门户与回调。远程数据库使用 `sslmode=verify-full` 和正确 CA；数据库在同机 loopback 时可走本机通道。环境检查不会探测 OAuth 应用备案、SMTP 收件或真实授权，必须另按对应任务外验。

平台 API 固定监听 loopback。`tooling/deploy/systemd/` 的两个 unit 是 Linux 平台托管模板；专用 `everyonecode` 非 root 账户、`/opt/everyonecode/current`、Node 可执行路径及私有 env/profile 路径由环境负责人安装和核对。准备可写的日志/运行目录，env 文件 Unix 权限 0600、目录 0700；Windows 用仅授权账户可读的 ACL，不能仅依赖 POSIX mode。依次手工执行 `systemd-analyze verify <两个unit>`、安装 unit、`systemctl daemon-reload`、启动 API 与门户，再运行 health。模板不执行云资源创建、自动更新或迁移。

`nginx.conf.example` 提供门户、独立 API origin（桌面使用）和 Runner 三个 TLS server；Runner block 属保留模板，本次不安装／启用；只有明确恢复 Apple 范围后才配置。替换域名/证书路径，运行 `nginx -t` 后再经环境变更流程加载。保留 SSE 的 `proxy_buffering off`、`proxy_request_buffering off`、读超时和禁止代理重试；Node 门户流式代理不会缓冲整个响应、不会自动重发。HTTP、API/DB、Runner各自超时不等于取消上游已经发生的费用。

门户公开 origin 如 `https://portal.<已配置域>`，桌面 API origin 如 `https://api.<已配置域>`，不能把门户 `/api` 子路径当桌面 origin。门户同源 `/api/` 由静态服务转发到平台。生产模板仅允许本机访问 `/operations`，运维可使用授权隧道；公开门户不含密钥和用户项目源码。`/auth/desktop`、`/auth/wechat/callback` 返回实际门户 SPA，未知静态资源、dotfile、路径穿越返回 404。普通 Google/GitHub 网页回调目前使用门户根路径，桌面回调使用 `/auth/desktop`，微信网页使用 `/auth/wechat/callback`，应用需配置对应注册值。

API 的 `trustProxy=false` 沿用现有边界；门户与外部代理流量的按 IP 限流会聚合在 loopback，账户/网关预算仍单独校验。扩大流量前应另行配置和测试精确可信代理网段，不应无条件信任来访的转发头。当前 T065 不改变账户鉴权或限流契约。

## macOS Runner（当前暂停，保留恢复说明）

以下部署、launchd、能力探测、设备运行、构建和签名步骤本次不执行，也不要求提供 Apple 设备。仅在用户明确恢复范围并且授权环境就绪后使用；已有根目录、日志、任务及制品保留，unknown 不重放。

Apple 环境须按 [远程构建](../architecture/remote-build-v1.md) 和 [iOS 运行](../architecture/ios-runtime-v1.md) 配置锁定 Flutter/Dart、Xcode、iOS Simulator、CocoaPods及许可，使用专用开发账户与持久工作目录。在真实 Apple 主机安装工作区依赖并构建，复制 `runner.env.example` 到该账户私有目录，注入随机 Token（至少16字符；建议32随机字节）、绝对工具路径及独立根目录。签名证书/provisioning 留在该账户 Keychain，不进入 env、源码快照或交付包。

```sh
node --env-file=/Users/everyonecode/.config/everyonecode/runner.env apps/build-runner/dist/server.js
```

`launchd/com.everyonecode.runner.plist` 是专用登录用户的 LaunchAgent 模板，以便访问授权的模拟器/Keychain。改成实际路径，预建日志目录，执行 `plutil -lint`，安装到该用户 `~/Library/LaunchAgents/`，按本机 `launchctl` 的 bootstrap/bootout 流程加载/卸载；不把它当 root LaunchDaemon。Apple 主机与 launchd 演练当前 not_run。生产构建服务始终保持 macOSOnly=true，禁止拿 Windows 测试进程假装 Apple。

平台 health 的 `runnerOrigin` 与 `MACOS_RUNNER_TOKEN` 仅发起认证 `/v1/capabilities`。需要实际 macOS、Xcode、Flutter及至少一种构建能力才记能力检查通过；随后仍须从 Windows 远程构建界面提交授权样本，保留原 clientJobId、日志、制品 SHA256，再单独验证真实 iOS 运行、映射和签名。服务重启的 queued/running 记录按现有协议变为 unknown；按原 ID 查询核对，不自动复制任务。Runner 资料根备份须先停止/静止构建与设备会话，保留整个 store、源码快照、日志与制品；签名 Keychain 另走负责人私有备份，不能发到客户端。

## 日志、故障与升级

API 不记录请求正文、authorization、邮箱链接或供应商原始错误；审计由现有 PostgreSQL 结构化 action/code/requestId 保存。Node 门户仅输出启动/失败事件，不记录请求 URL。代理 access log 仅时间、method、status、耗时；error log 为 crit，禁止调试级 HTTP 转储。系统日志仍按私有资料管理并设置容量/轮换，不将 journal、DB、env、Runner root 放进公开包。

连接失败先看 `/health/live`，再看 `/health/ready` 和完整 health 的具体模块；503/403/429/未知费用不应通过重启或重复调用“修复”。账本不一致暂停新调用，保存库并按恢复说明调查。价格刷新通过门户“价格来源/同步”和“目录运营”发布新版本，先读当前目录 expectedVersion、核对来源/币种/Token单位/生效时间，再提交；冲突重新读取，历史价格和已钉住账单不改写。SMTP/OAuth/上游加密密钥轮换需保留解密旧资料的密钥；当前不提供自动多版本重加密，不直接换 `PLATFORM_GATEWAY_KEY` 导致旧渠道不可读。

服务升级先停止入口新调用、等待／核对在途网关和邮件；暂停 Runner 的旧任务只按原 ID 核对，不触发新 Apple 执行，再备份；将新制品安装到独立版本目录，执行对应迁移和健康/恢复演练后切换版本。回退应用必须匹配旧格式备份；禁止旧二进制直连新格式后强行降 schema。Windows 的安装、项目资料与本地身份/系统密钥恢复详见客户端运维文档，公开完整导出与私有灾备的用途见恢复说明。

官方依据（核对日期 2026-10-26）：[PostgreSQL 18 pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) 的一致快照、[pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html) 的单事务恢复；[Nginx 代理模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) 的流式缓冲/超时；[Apple launchd](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) 的用户 Agent。模板保留平台限定，未把文档核对当作这些主机已经部署。
