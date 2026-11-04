# T010 执行报告

- 任务编号与标题：T010，实现微信登录与绑定；关联 AUTH-01、AUTH-03、AUTH-04、AUTH-05。
- PRD：软件需求文档 V1.1，SHA256 `672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF`（本轮实测重算，未修改原需求）。
- 实施日期、环境与代码基线：2026-10-14，Asia/Shanghai；Windows x64、Node 24.21.0、pnpm 12.6.0、TS 6.0.3。本目录不是 Git 仓库，无适用 AGENTS.md。开工读取 coding README、通用执行指令、执行顺序、工程基线、tasks.json、T010 任务卡及 T007/T008/T009/T024 报告，并逐个核对 `apps/platform-api/src/modules/auth/providers/wechat/`、`apps/portal/src/`、`packages/contracts/src/` 的实际代码，未初始化 Git、未覆盖用户项目。
- 最终状态：**implemented**（实现与本地契约验证完成；真实微信授权与依赖数据库的后台验证未执行）。
- contractReady：**false**（WechatAuthService 对真实 PostgreSQL 的行为本轮一次都未运行）。

## 任务选择

按依赖图计算可执行候选（前置全部 done 或 implemented+contractReady）：**T010、T029、T055**。T026/T028 因 T024 在 tasks.json 中仍为 `todo` 而不可执行（其报告自称 done，索引未同步，按任务包规则以索引为准），T030、T031、T032、T033～T044 均有未满足前置，T011 依赖 T010 本身。

选择 **T010** 的理由：它位于 S1 三端首发主链上，且是 T011（接通桌面登录）的直接前置，AC-01 四种真实登录中微信一项的全部阻塞点都在这里；T029 在本会话期间正在被另一执行方写入（`artifacts/evidence/T029/` 在 11:33～11:49 持续产生文件），T055 是 S3 且其 gateway 代码本身尚有 13 个 tsc / 6 个 lint 错误。因此不是按编号顺推，也没有启动其他任务或 Agent。T045/T066 的 all-done 门槛仍不满足。

## 实现结果

### 已有实现的核对

开工时微信实现已存在于共享工作区（client/service/migration + 门户面板 + 契约 + 路由），本次逐文件核对并确认其为真实微信开放平台**网站应用**链路，未发现需要重写的部分：使用 `open.weixin.qq.com/connect/qrconnect`、`api.weixin.qq.com/sns/oauth2/access_token`、`api.weixin.qq.com/sns/userinfo` 三个官方端点，`scope=snsapi_login`、`grant_type=authorization_code`、`#wechat_redirect` 片段；授权码只存 `code_fingerprint`（SHA256），一次性 `state` 只存哈希；unionid 优先、openid 兜底，昵称永不作为身份键；注册经 T007 `acceptVerifiedLogin` 自动开户，绑定经 `acceptVerifiedBinding`，冲突抛 `IdentityConflictError`，HTTP 层回中文恢复指引。

### 本次修复的四个实际缺陷

1. **契约会拒绝全部真实微信凭据（阻断级）**。[wechat-auth.ts](../../../packages/contracts/src/wechat-auth.ts) 的 `wechatAuthIdSchema` 最小长度为 20，而微信开放平台网站应用的 AppID 是 `wx` + 16 位十六进制共 **18** 字符（微信支付官方文档示例 `wx8888888888888888` 亦为 18 字符）。任何真实 AppID 在 `/v1/auth/wechat/start` 响应与内嵌参数处都会被 `INVALID_VALUE` 拒绝，登录链路 100% 不可用。已改为 `text(18, 64)` 并加注释说明来源。
2. **脱敏标记被百分号编码**。[client.ts](../../../apps/platform-api/src/modules/auth/providers/wechat/client.ts) 的 `redactWechatUrl` 经 `URLSearchParams.set` 后输出 `%5Bredacted%5D`，日志里不可读且不等于约定的 `[redacted]`。改为在序列化后还原可读标记。
3. **两个无人消费的契约**。`wechatStatusQuerySchema`、`wechatCancelSchema` 没有任何生产或测试引用，且其注释描述的“按 state 取消”与服务实际实现的“按 transactionId 取消”相矛盾，容易误导后续任务。已删除（全仓 grep 确认无消费者）。
4. **契约状态与服务不一致**。`wechatPendingStatusSchema` 允许 `confirmed`，但 `WechatTransactionStatus` 与数据库 CHECK 约束只有 pending/expired/cancelled/consumed。已删除 `confirmed`，使门户解析与服务返回值严格一致。

另修复：`service.ts` 的 `unbind` 原先一条 SQL 删除该用户全部微信身份（与 `bindings()` 最多返回 10 条自相矛盾），改为按 `verified_at` 只解除最近一条；门户面板删除一处声称“偏离契约”的错误注释与一个未使用的 `platformSessionSchema` 导入。

### 配置与文档

[.env.example](../../../.env.example) 此前只有 `WECHAT_APP_ID`，而实现要求四个变量同时具备。已补齐 `WECHAT_APP_SECRET`、`WECHAT_REDIRECT_URI`、`WECHAT_EMBEDDED_HREF` 并注明缺一即 503、密钥不出客户端。四个变量的缺失/空白/成组行为由测试覆盖。

### 可视化入口

配置四项环境变量 → `pnpm build` → `pnpm migrate:platform`（v4）→ `pnpm dev:platform` → 门户 **微信登录与绑定** 面板（[wechat-panel.tsx](../../../apps/portal/src/wechat-panel.tsx)，已在 [main.tsx](../../../apps/portal/src/main.tsx) 挂载）。面板提供扫码/内嵌两种方式、创建事务后的等待轮询、查询状态、取消事务、提交回调、查看/解除绑定、取消等待，以及超时、取消、未知结果（“不要重复提交旧回调，先查状态或重新发起”）与中文失败原因。面板只展示授权链接供浏览器打开，不在门户内渲染二维码图片，也未声称渲染成功。

## 验收证据

| 验收项 | 实际命令/操作 | 环境 | 结果 | 日志/制品 |
| --- | --- | --- | --- | --- |
| 验收 3：AppSecret 仅在服务端，客户端响应与日志不含密钥 | 协议测试断言密钥只出现在发往 `api.weixin.qq.com` 的服务端请求中；pending/result/错误体/脱敏 URL 均无密钥；门户与路由源码断言 | Windows/Node 24.21.0 | **passed** | [contract-tests.log](../../../artifacts/evidence/T010/contract-tests.log)、[wechat-protocol.json](../../../artifacts/evidence/T010/contracts/wechat-protocol.json) |
| 本地契约与装配检查（免 spawn） | `node artifacts/evidence/T010/contract-check.mjs` | 同上 | **passed 9/9** | [contract-check.log](../../../artifacts/evidence/T010/contract-check.log) |
| 微信协议/契约/HTTP 降级测试 | `node --test --test-isolation=none tests/contracts/wechat-protocol.test.mjs` | 同上 | **passed 5/5** | [contract-tests.log](../../../artifacts/evidence/T010/contract-tests.log) |
| 前置消费者回归 | 同上并跑 `core.test.mjs` + `providers.test.mjs` | 同上 | **passed 17/17，0 failed/skipped** | [contract-tests.log](../../../artifacts/evidence/T010/contract-tests.log) |
| 门户 OAuth/微信装配 smoke | `node tests/e2e/oauth-wechat-smoke.mjs` | 同上 | **passed 4/4** | [oauth-wechat-smoke.log](../../../artifacts/evidence/T010/oauth-wechat-smoke.log) |
| 微信作用域 lint | `eslint apps packages templates tooling tests` 中 T010 范围 | 同上 | **passed（0 问题）** | [lint.log](../../../artifacts/evidence/T010/lint.log) |
| 契约与门户 typecheck | `tsc --noEmit packages/contracts`、`tsc --noEmit apps/portal` | 同上 | **passed（退出 0）** | 本轮命令输出 |
| 产物构建 | `tsc -p packages/{contracts,usage,providers,remote-catalog,remote-build,pricing}` 全部退出 0；`tsc -p apps/platform-api` 产出 `dist/.../wechat/{client,service,migration}.js` | 同上 | **微信产物 emitted** | `apps/platform-api/dist/modules/auth/providers/wechat/` |
| 验收 2：授权码重放、身份冲突、超时 | 实现路径已核对；协议层对 errcode/超时/重放的断言通过 | 同上 | **implemented（协议层 passed，后台未运行）** | [contract-tests.log](../../../artifacts/evidence/T010/contract-tests.log) |
| 验收 1：真实微信注册与再次登录 | 未执行。无已注册的微信开放平台网站应用（AppID/AppSecret/已备案回调域）与测试者控制的微信身份 | — | **not_run** | [environment.json](../../../artifacts/evidence/T010/environment.json) |
| 后台行为测试 T010-B（真实 PostgreSQL） | `node --test --test-isolation=none tests/integration/wechat.test.mjs` | 同上 | **not_run（环境阻断，非用例失败）** | [wechat-db-tests.log](../../../artifacts/evidence/T010/wechat-db-tests.log) |
| `pnpm verify:task -- T010` 八步聚合 | 未执行 | 同上 | **not_run** | [environment.json](../../../artifacts/evidence/T010/environment.json) |
| 门户真实浏览器 UI / Electron smoke | 未执行 | 同上 | **not_run** | 同上 |
| 桌面客户端微信登录（AC-01 的一半） | 属 T011 范围，本任务未开始 | — | **not_run** | — |

## 依赖与契约

直接前置 **T007 done、contractReady=true**；身份、账户、会话、`acceptVerifiedLogin`/`acceptVerifiedBinding`、`IdentityConflictError`、审计、限流与迁移校验链均直接复用，未新建第二套身份或 Provider 身份。v4 迁移以 `pg_advisory_xact_lock` + checksum 链要求 v1～v4 完整，未来/篡改历史拒绝，未迁移时服务返回 UNAVAILABLE 而非伪造登录。

公共契约变更及消费者检查：`wechatAuthIdSchema` 长度 20→18、`wechatPendingStatusSchema` 删除 `confirmed`、删除 `wechatStatusQuerySchema`/`wechatCancelSchema`。全仓 grep 确认前两项的消费者只有门户面板（自动接受更宽的 AppID 与更严的四态），后两项无任何消费者；`oauth-wechat-smoke.mjs`、`core.test.mjs`、`providers.test.mjs` 全部通过，未留下两个版本并存。

**contractReady=false 的原因**：WechatAuthService 的注册/重复登录/绑定冲突/解绑/重放/过期路径全部经由 PostgreSQL，本轮沙箱无法启动任何原生 PostgreSQL（`tests/fixtures/platform-database.mjs` 的探测即 `spawn EPERM`，且本机无 PostgreSQL SDK 二进制），因此这些路径一次都未在真实数据库上运行。协议层与 HTTP 降级层已验证，不足以证明服务行为。

继承尚未通过的外部验证（全部保持 incomplete，不因本任务而消解）：真实邮件链路（T008 not_run）、Google/GitHub 真实应用与回调（T009 not_run）、**微信真实网站应用与真实身份授权（本任务）**、Flutter/Dart 之外的 JDK/Android SDK/设备与原生 analyze/test/build/run、认证 macOS/Xcode Runner 与 iOS 模拟器/设备/签名、真实 OpenAI Chat/Responses 与 Anthropic、Windows 安装/更新/签名、五类工具真实版本与合法脱敏样本、账本生产部署/运维/备份恢复、支付商业输入、云 CI/新机器。配置存在不等于验证通过，unknown 不补 0。

## 未完成项与恢复

**沙箱限制（本轮可复现，非代码问题）**：本执行环境禁止以管道 stdio 派生子进程（`spawn EPERM`；`stdio: ignore/inherit` 允许）。因此 `pnpm lint/typecheck/build`（`tooling/process.mjs` 的 `run()` 使用管道）、`node --test` 默认按文件隔离、`tests/e2e/*.mjs`（Electron）、vite 构建、`tooling/doctor.mjs`、以及依赖原生 PostgreSQL 的集成测试全部无法运行。本轮以直接调用 `eslint`/`tsc` 与 `node --test --test-isolation=none` 取得等价证据，已记录于 [environment.json](../../../artifacts/evidence/T010/environment.json)。恢复派生能力后应首先执行 `pnpm verify:task -- T010`。

**工作区既有阻塞（非本任务引入）**：`apps/platform-api/src/modules/gateway/{invoke,upstream}.ts`（T055 进行中，最后写入 10:13～10:25，早于本会话）产生 13 个 tsc 错误与 6 个 lint 错误，导致全仓 `typecheck`/`build`/`lint` 退出非零。T010 范围内 0 错误。未修改该文件以免与并行写入冲突；T055 完成前全仓聚合验证无法通过。

**真实微信验收所需最少输入**：一个已通过微信开放平台审核的**网站应用** AppID 与 AppSecret、已备案的授权回调域名与 `WECHAT_EMBEDDED_HREF` 样式地址、以及测试者控制的真实微信账号。凭据注入本地环境或私有 `.env`，不写入报告与仓库。按门户流程完成真实首次登录、再次登录、取消、超时、绑定与绑定冲突，保存脱敏 request ID 与截图，之后才能重新评估 done。

**继续方式**：其余任务不受本任务阻塞（T029、T055 仍可执行；T026/T028/T030 仍等 T024 在 tasks.json 中转为 done）。回退时仅需还原 `packages/contracts/src/wechat-auth.ts`、`apps/platform-api/src/modules/auth/providers/wechat/client.ts`、`apps/platform-api/src/modules/auth/providers/wechat/service.ts`、`apps/portal/src/wechat-panel.tsx`、`.env.example` 与两个测试文件；v4 迁移为纯新增表，保留 `platform_wechat_transactions`/`platform_wechat_logins` 及迁移 checksum，不做破坏性回滚。用户与并行任务的改动未被覆盖。

## 验收结论

T010 **implemented、contractReady=false**，report=`docs/coding/reports/T010.md`。

交付真实微信开放平台网站应用登录的完整实现（服务端协议客户端、一次性 state 事务、注册/复用/绑定/解绑、门户等待/取消/超时/刷新/失败处理）与一个此前必然阻断线上登录的契约缺陷修复（AppID 长度 20→18）。本地契约与装配检查 9/9、微信协议/契约/HTTP 测试 5/5、前置消费者回归 17/17、门户 smoke 4/4、T010 作用域 lint 与 contracts/portal typecheck 均通过。

**未通过/未执行项**：真实微信授权三项验收中的第一项 not_run，第二项仅协议层 passed 而后台未在真实数据库运行；`tests/integration/wechat.test.mjs`、`pnpm verify:task -- T010`、浏览器/Electron UI 均 not_run（沙箱阻断，原因为 `spawn EPERM`）；全仓 lint/typecheck 被 T055 既有 gateway 错误阻断。三端同期首发要求与 T045/T066 全部前置 **done** 的门槛保留，不能以 implemented、配置存在或跳过检查替代。

仅更新 tasks.json 的 T010 记录（status/contractReady/report），其他 66 个任务的状态、依赖与需求分配未改动。