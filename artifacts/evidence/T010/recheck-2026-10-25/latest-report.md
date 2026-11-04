# T010 执行报告（最新复核：2026-10-25）

- 任务：T010，实现微信登录与绑定；AUTH-01、AUTH-03、AUTH-04、AUTH-05。
- PRD：软件需求文档 V1.1，SHA256 `672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF`，需求未修改。
- 环境：2026-10-25，Asia/Shanghai；Windows x64、Node 24.21.0、pnpm 12.6.0、原生 PostgreSQL 18.6、实际 Edge 浏览器、实际 Electron。目录不是 Git 仓库；仓库及祖先未发现适用 AGENTS.md，未初始化 Git。
- 最终状态：**implemented、contractReady=true**。实现、本地数据库/HTTP/契约及实际浏览器检查已通过；真实微信身份授权仍为 **not_run**，不能标记 done。
- 本轮只推进 T010；未开始 T011、T045、T066 或其他任务，未创建额外 Agent。2026-10-14 原报告完整保留在本文后部，其 `contractReady=false` 与当时的环境限制是历史事实，不是本轮结论。

## 选择依据及前置核实

已读 coding README、通用执行指令、工程基线、任务索引、任务卡、PRD 及验收说明，并核对 ADR-0001、三端支持矩阵和 T000/T007/T008/T009/T010 报告及账户、迁移、微信服务、HTTP 路由、共享契约和门户的实际代码。

开工时全部尚未开始的普通任务均没有满足依赖：T011 被 **T010 implemented、contractReady=false** 阻断，T044/T056/T057/T065 又依赖 T011 或其下游；T045/T066 的 all_done 门槛不满足。因此选择前置 **T007 done** 的 T010 补完本地实现与验收，而不是按编号推断顺序或越过契约检查。

开工快照 [baseline.json](../../../artifacts/evidence/T010/recheck-2026-10-25/baseline.json) 记录 1,316 份现存文件哈希与任务索引。原生 PostgreSQL SDK 现已可运行，上次的 spawn EPERM 限制本轮没有重现。微信四项应用配置在进程与私有 `.env` 中均未提供；只记录配置存在性，没有输出凭据。

## 实际交付

1. **真实迁移入口补齐**：[migrate.ts](../../../apps/platform-api/src/accounts/migrate.ts) 原先只执行到 OAuth v3，完全未执行微信迁移，按旧报告步骤部署会持续 503。CLI 现在执行微信 v4/v5，账户/邮箱/OAuth 迁移读取器共用更新后的已知历史链；未来或篡改历史仍拒绝。
2. **兼容原库的数据修复**：[migration.ts](../../../apps/platform-api/src/modules/auth/providers/wechat/migration.ts) 保留 v4 原始 SQL 与 checksum，新增 v5。旧复合主键使 union_id 隐式 NOT NULL，合法的 openid-only 登录会 SQL 失败。v5 改为允许 NULL 的 `UNIQUE NULLS NOT DISTINCT`，保留已有身份观察并去重；同时增加交换/失败/未知/冲突状态、绑定会话关联和 code 指纹索引。[冻结 v4 样本](../../../tests/fixtures/wechat-v4.sql) 用真实原生数据库验证升级和数据保留。
3. **授权码认领先持久化再访问微信**：[service.ts](../../../apps/platform-api/src/modules/auth/providers/wechat/service.ts) 用行锁与 code 指纹锁认领并提交 `exchanging`，随后在数据库事务外交换令牌。超时保留 `unknown`；进程或落库中断保留认领记录，不回到可重试的 pending。重复回调、跨事务重放和服务对象重建均不会再次交换同一 code。过期查询不会把已开始交换的事务误判为 expired。
4. **绑定/解绑实际可用**：修复 HTTP 传入 Bearer 字符串、服务却按对象读取导致绑定查询必定失败的问题。绑定发起及落库均核对原会话仍有效；撤销或过期后不能继续绑定。解绑锁定账户行后再检查剩余登录方式，保护并发请求；仍复用 T007 的统一账户/身份/会话模型。
5. **冲突和安全错误**：[server.ts](../../../apps/platform-api/src/server.ts) 将微信身份冲突改为真实 HTTP **409**，返回共享 `wechatConflictSchema`，不暴露归属用户 ID。取消请求也作严格版本/字段校验。微信错误使用微信专属中文提示与恢复步骤，不再错误提示邮箱密码。新增状态同步到 [共享契约](../../../packages/contracts/src/wechat-auth.ts) 及全部实际消费者。
6. **浏览器可视化完整流程**：[WechatPanel / WechatCallbackLanding](../../../apps/portal/src/wechat-panel.tsx) 提供登录/注册、浏览器授权、同源回调自动返回、手动核验 code/state、独立状态轮询、取消/过期/刷新重建、绑定查询/解绑和可见失败恢复。[main.tsx](../../../apps/portal/src/main.tsx) 挂载 `/auth/wechat/callback`。浏览器跨站导航可能切断 opener，故采用同源、以随机 state 命名的 BroadcastChannel；地址栏立即清除查询参数，不写浏览器存储。前台写入与轮询分离；取消等待后不写回迟到会话，也不覆盖取消提示。
7. **协议客户端收紧**：[client.ts](../../../apps/platform-api/src/modules/auth/providers/wechat/client.ts) 保持现有官方微信端点；网络时限覆盖响应正文，拒绝异常 JSON、非法身份与不一致 unionid，配置限定 HTTPS，补齐孤立配置检查。日志脱敏包括 state，非法 URL 不回显原字符串。密钥及微信上游 token 不返回门户或写审计。
8. **可复现运行与交接**：[微信登录说明](../../engineering/wechat-auth.md)、README、`.env.example` 说明配置、HTTPS 反向代理、回调路径、迁移、状态、恢复和真实验收。`verify:task -- T010` 纳入实际浏览器与原生数据库/HTTP 回归，每轮使用独立证据目录，保护原有证据。

本轮选用任务卡允许的**浏览器扫码授权路径**；没有伪造二维码、微信登录、用户资格或桌面授权完成。API 保留已有 embedded 参数契约；门户通过真实浏览器入口操作。桌面四种方式接入、本地身份切换及统一账户设置仍由 T011 完成。

## 实际验证与证据

最终执行：设置 `EVERYONECODE_TASK_EVIDENCE_DIR=artifacts/evidence/T010/recheck-2026-10-25/aggregate` 后运行 **`pnpm verify:task -- T010 --strict-external`**。

结果：**9/9 本地步骤 passed，严格模式退出 2（外部验收 incomplete），releaseReady=false**。[聚合结果](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/verification.json)、[完整聚合日志](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate.log)。每个本地子命令退出 0；未把严格模式退出 2 或外部未验收解释为全部成功。

| 验收/检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 验收 1：真实微信首次注册与再次登录 | **not_run**；本机缺网站应用四项配置与已授权微信测试身份，不使用替身冒充 | [外部环境记录](../../../artifacts/evidence/T010/recheck-2026-10-25/external-wechat.json) |
| 验收 2：重放、冲突、超时 | **本地 passed**：真实 HTTP + 原生 PostgreSQL 验证一次性 code/state、过期/取消、409、原归属不变、openid-only、未知结果持久化、并发认领/解绑与撤销会话拒绝；微信上游为明确的协议替身，真实微信错误场景仍待验 | [微信 HTTP/SQL 结果](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/contracts/wechat-http.json)、[45 项日志](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/wechat-tests.log) |
| 验收 3：AppSecret 仅服务端 | **passed（实现及本地检查）**：授权 URL/身份/会话/错误/审计不回显密钥，上游 token 不进入浏览器，非法/错身份响应拒绝 | [协议记录](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/contracts/wechat-protocol.json)、同上测试日志 |
| 原生库与共享服务回归 | **45/45 passed，0 failed/skipped**；包含微信原有/扩展/协议、T007 账户、T008 邮箱及 T009 OAuth 的实际数据库/HTTP 检查。CLI 已验证迁移至 v5，冻结 v4 升级保留数据与 checksum | 同上 45 项日志及 HTTP/SQL 结果 |
| 实际微信门户操作 | **8/8 passed**：浏览器返回/state 隔离/Bearer 绑定、取消、过期、409、未知结果、超过轮询周期的慢请求、取消等待后的迟到响应和缺应用配置 | [UI 结果](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/wechat-ui/wechat-ui.json)、[绑定](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/wechat-ui/wechat-browser-return-and-bindings.png)、[冲突](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/wechat-ui/wechat-bind-conflict.png)、[未知](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/wechat-ui/wechat-unknown.png)、[取消等待](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/wechat-ui/wechat-cancelled-wait.png) |
| 门户装配 / 账户 UI / 契约 UI / 工程 UI | **4/4、7/7、4/4、4/4 passed**；账户实际 HTTP 与 Electron/受控 IPC/安全失败路径均回归 | [装配日志](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/oauth-wechat-smoke.log)、[账户](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/platform-accounts-ui/platform-smoke.json)、[契约](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/contracts-ui/smoke.json)、[工程](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/engineering-ui/smoke.json) |
| 全仓 lint / typecheck / build | **passed，各退出 0** | [lint](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/lint.log)、[类型](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/typecheck.log)、[构建与制品哈希](../../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/verification.json) |
| 改动与任务边界 | **passed**；仅更新 T010 的 contractReady，保留 status=implemented/report；其他任务、前置依赖与需求分配保持 | [交接核对](../../../artifacts/evidence/T010/recheck-2026-10-25/handoff.json) |

实际查看了绑定、冲突、未知结果和取消等待的页面截图。UI 自动化只在独立测试浏览器和隔离原生库执行，未控制用户已有浏览器或修改用户库。`engineering-smoke` 中的 ECONNREFUSED 是故意关闭 API 后验证不可达界面的预期场景，该步骤实际退出 0。

保留本轮失败证据：[扩展测试首次](../../../artifacts/evidence/T010/recheck-2026-10-25/expanded-tests-attempt-1.log) 中一条测试查询漏写测试数据自身的 `unionid-` 前缀，修正后身份归属断言通过；[浏览器首次](../../../artifacts/evidence/T010/recheck-2026-10-25/ui-attempt-1.log) 发现 opener 被切断，已改用同源 state 通道；[浏览器第三次](../../../artifacts/evidence/T010/recheck-2026-10-25/ui-attempt-3.log) 捕获取消提示被外层迟到处理覆盖，修复请求序号检查后通过。没有删除失败用例或降低断言。

官方微信文档本轮工具访问失败，已记录具体 URL 和失败结果；没有把第三方文章当成官方核验。本轮保留既有官方端点和参数，并用协议检查覆盖，不宣称已验证目标网站应用的真实行为。

## 契约与继承外部项

直接前置 T007 为 done。其真实 PostgreSQL 账户/会话/权限/迁移服务已在本轮再次运行；微信 HTTP、共享响应校验及门户实际消费均通过，故 **contractReady=true**。服务参数变更 `bindings(accessToken)` 已同步 HTTP 路由及直接测试；新增状态和冲突 schema 已同步服务/路由/门户/协议检查。v5 已同步账户历史读取器、迁移 CLI、原有迁移测试和说明，不存在两套身份模型或两套默认协议。

继承 T007 及既有报告仍未通过的外部验证项：真实邮件投递、Google/GitHub 与微信的真实应用/回调/身份授权、认证 macOS/Xcode Runner 与 iOS 原生/签名、Windows 安装/升级/签名、外部 Git 认证和真实 AI 建议、五类来源实际版本与合法样本、生产部署/备份恢复及商业支付输入；其他移动/Provider 项目以所属任务后续真实报告为准，本轮未代它们完成或清除待验项。通用 doctor 的 inherited 清单是保守的环境提醒，不会推翻其他任务已保存的后续原生证据；配置存在也不是验证通过。

Web、Android、iOS 同期首发要求、T045/T066 的全部前置 **done** 门槛没有修改。当前仍不满足联合首发或完整产品验收条件。

## 未完成项与恢复

- **真实微信验收仍未完成**：最少需要已审核的网站应用 AppID/AppSecret、登记的回调域/同源 HTTPS 回调地址、嵌入样式 HTTPS 地址，以及测试者控制的微信身份。通过私有 `.env` 或进程环境注入，不在聊天、仓库或证据中公开密钥。
- 按微信登录说明，在实际 HTTPS 门户执行首次注册/再次登录、取消/过期、绑定/冲突和唯一方式保护，保存脱敏请求 ID、用户 ID 对照、实际截图后再评估 done。首次注册后的 active 与重复 subject 复用已在原生库验证，上游替身不证明真实微信授权。
- 代码回退必须保留平台数据库及迁移备份。v5 不做破坏性 down；旧二进制应拒绝未知版本。保留交换意图、code 指纹和审计，unknown/exchanging 不自动重放旧请求，拿不到会话时重新授权。
- T010 本地契约阻塞已解除，T011 成为后续可执行候选；它必须继承本报告的真实微信未验及 T008/T009 外部项。**本轮没有启动 T011**。

## 本轮验收结论

**T010 implemented、contractReady=true**，report=`docs/coding/reports/T010.md`。实际交付可运行浏览器授权与绑定流程、不可重放的持久认领、兼容迁移、失败恢复和验证证据；本地 9 步/45 项测试/8 项微信浏览器操作通过，真实微信授权 not_run。任务没有被标为 done，发布门槛保持未通过。

---

## 2026-10-14 历史执行报告（原文保留）

以下内容反映当时环境与证据，不覆盖上方 2026-10-25 最新结论。

