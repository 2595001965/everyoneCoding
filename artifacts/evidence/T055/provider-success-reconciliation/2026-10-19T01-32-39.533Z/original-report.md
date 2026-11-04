# T055 执行报告

- 任务：实现平台模型网关、限流与用量结算；本次只推进 T055。
- PRD：V1.1，SHA256 `672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF`；需求与 Web/Android/iOS 同期首发范围未修改。
- 日期/环境：2026-10-14～19，Asia/Shanghai；Windows x64、PowerShell 7.6、Node 24.21.0、pnpm 12.6.0、TypeScript 6.0.3、Fastify 5.12.5、原生 PostgreSQL 18.6、Edge、锁定 Electron 44.7.0。JSON 证据使用 UTC。
- 基线：目录没有 Git 元数据，仓库及祖先没有适用 AGENTS.md。读取 coding README、通用执行指令、工程基线、ADR/支持矩阵、PRD、任务依赖及报告，核对前置实际代码。开工保存 764 份原源码/文档副本和哈希、33 份报告审阅、12131 份前序证据哈希。已有未报告的 T055 网关草稿和一次失败验证作为输入保留，没有把它算成已完成成果。
- 最终状态：**implemented**；服务端、共享客户端、门户及桌面入口已实现，可用环境中的本地契约和门户验收通过；锁定 Electron 原生启动与两个真实渠道未通过，不能标 done。
- contractReady：**true，限已实际验证的共享契约、服务端/HTTP、门户和账本消费者**。桌面 IPC 原生执行尚未验收，下游使用桌面入口时须继承该项，不能用类型编译替代运行证明。
- 最新复核：2026-10-19 09:22 真实轮次为 Responses **MISSING_CREATED** / Messages **HTTP 503**；提前错误分类修正后最新标准后台 **80/80**、门户 **3/3**，整体仍 incomplete。具体结果见文末；前面的 73/79 项及旧构建哈希均为各自注明的历史轮次，不能当成本轮新执行记录。

## 选择与实现结果

[依赖选择](../../../artifacts/evidence/T055/selection.json)计算出的前沿为 T028、T030、T055。选择已有网关草稿且前置契约可验证的 T055；直接 T013/T014 为 implemented/contractReady=true，T052/T053/T054 为 done/contractReady=true。核对并回归真实适配器、ModelRef、目录/固定价格、权限和账本。T011 的 T010 契约尚未就绪；T045/T066 不满足全部 done。没有按编号顺推、开展其他任务或派发额外 Agent。

1. [网关执行器](../../../apps/platform-api/src/modules/gateway/invoke.ts)在服务端解析平台会话、当前启用渠道与完整配置版本、端点/工具能力和服务器凭据。准入、限流、审计、意图及钱包/任务预算预占共享同一 PostgreSQL 事务与连接；每账户锁和 `(user_id,logical_id)` 唯一约束阻止并发重放。模型运营 request/day/month 预算也执行，日/月按 UTC。
2. [网关服务](../../../apps/platform-api/src/modules/gateway/service.ts)以服务端 AES-256-GCM 保存上游凭据，Provider ID 作 AAD；密钥独立注入，没有凭据读取接口。普通用户不能配置上游密钥，实时撤销运营权限在事务中生效；旧明文或解密失败明确拒绝，不自动重置库。请求日志只存身份/状态/哈希/上游关联，完整消息、文本增量、工具结果和错误正文不进网关日志。
3. 复用 T013 的 Chat/Responses 和 T014 的 Messages 实际 HTTP/SSE 适配器。每 HTTP attempt 发送前持久化意图，重试有独立 ID；只允许已配置的明确 429 拒绝重试，断流/超时/5xx/取消不盲重放。备用必须由用户给出完整固定 `fallbackModel`，上游调用前实际路由与价格来源可见；版本过期不能借备用规避。
4. [真实 SSE 路由](../../../apps/platform-api/src/server.ts)逐事件向客户端传送，而非等完整回复后返回聚合 JSON。正常请求体完成不取消；连接失联或背压超时取消上游。完整可信用量先持久写入不可变队列，再用 T054 固定价格和精确账本结算。缺终态、usage、互斥类别或上游 ID 保留预占与未知费用，不补零。完整 outcome 保留工具及端点上下文，下一轮可提交受控工具结果。
5. 原逻辑 ID 查询和结算恢复只读取/重放服务器已验证的用量；重建服务、重复通知不会重发模型或双扣。JSONB 重排通过规范化哈希处理。期限已过且无可信用量标记待核对；账本状态是资金权威，不能靠网关展示状态解除预占。
6. [共享可视化面板](../../../packages/ui/src/gateway-panel.tsx)接入平台门户与桌面“模型与渠道”。可读取目录、核对数据目标、选择备用、设置任务预算/预占、发送普通或高级工具消息、查看流式输出、Token/速率估算、原始用量/工具/结算、取消、按原 ID 查询与恢复。桌面通过已有受控 providers IPC 在主进程执行网络操作；凭据只在内存，账户/平台/本地范围变化清除视图。真实桌面运行证据仍未取得。
7. [版本化共享协议](../../../packages/providers/src/gateway/protocol.ts)由服务器、客户端、门户与桌面消费者统一使用，拒绝未知字段/版本；不新增第二套 Provider/对象身份。v1 草稿迁移 SQL/hash 保留，additive v2 加唯一索引、独立 HTTP 尝试、不可变用量和期限。修复草稿 PostgreSQL 正则超长重复计数的问题，保留失败库/日志。

必要集成涉及既有账本 reserve 的可选事务连接、API/门户/桌面入口、providers/ui 导出和工作区依赖/锁、检查命令及说明。前置账户回归原先仍断言 CLI 只有两版迁移，而已有 OAuth v3 已落地；改为精确断言 `[1,2,3]`，未来版本拒绝样本为 v4，保留原权限/迁移失败断言，没有削减测试。

运行、容量、凭据注入、预算与恢复见 [platform-gateway-v1](../../architecture/platform-gateway-v1.md)。没有新第三方依赖、生产发布、支付行为、用户项目写入或私人凭据读取。

## 验收证据

最终标准验证为 `node tooling/verify-task.mjs T055`（等同 `pnpm verify:task -- T055`），证据轮次 `2026-10-14T09-22-10.269Z`。静态/类型/构建通过，相关 Node 测试 **73/73，0 failed/cancelled/skipped**；门户 **3/3 组通过**。桌面原生启动 **not_run/未通过**，两个真实渠道 **not_run**。聚合明确 **localResult=incomplete、taskExternalResult=not_run、externalResult=incomplete、releaseReady=false**，非零退出；不把外部检查器退出 0 当成真实渠道验收通过。

| 任务验收/检查 | 实际执行与结果 | 证据 |
| --- | --- | --- |
| 验收1：两个真实渠道流式、工具结果和精确结算 | **not_run**：专用授权配置 `EVERYONECODE_GATEWAY_VERIFY_CONFIG` 未提供。严格外部检查器执行并报告两个渠道未配置；可在独立原生测试库通过平台会话/HTTP实际调用真实地址和核对费用，不扫描私人密钥 | [外部严格日志](../../../artifacts/evidence/T055/external-strict.log)、[标准外部结果](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-external.log)、[检查器](../../../tooling/verify-gateway-external.mjs) |
| 验收1的本地协议/费用子集 | **passed**：OpenAI Chat 与 Anthropic Messages 均完成完整工具调用、受控结果下一轮、实际适配器归一化及账本持久结算；明确协议样本费用分别 0.02 / 0.032 USD，固定价格/原始用量/流水追溯 | [最终专项结果](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/contracts/gateway-tests.json) |
| 验收2：并发/断流/超时/重复/恢复 | **passed（本地确定性条件）**：12 个并发同 ID 仅一份意图、一次请求；取消、部分 EOF、缺 usage、超时保留预占未知；429 独立 HTTP ID；故障注入结算失败后重建服务，12 次恢复只扣一次且模型请求数不增加 | 专项结果、[73 项完整回归日志](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-prerequisite-tests.log) |
| 验收3：会话/服务端凭据/数据范围 | **passed（HTTP/门户）**：上游凭据与加密主密钥未出现在响应或页面，库内为密文；普通账户配置密钥/跨账户查询被拒绝；没有客户端自报用量结算接口；只发送显式本次消息/工具，服务器无需项目上传。桌面原生消费者仍待验 | 专项结果、[门户结果](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-ui/gateway-smoke.json) |
| 可视化流式/恢复/失败 | **passed（门户）**：真实 Edge、Fastify、原生 PostgreSQL；上游尚未结束时可见文本/取消，重复请求保留草稿与原 ID，查询/对账不重发；取消后账本 reconciling/金额 null，页面刷新清除会话 | [流式截图](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-ui/portal-streaming.png)、[结算截图](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-ui/portal-settled.png)、[取消未知](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-ui/portal-cancelled-unknown.png) |
| 桌面原生运行/IPC | **not_run/未通过**：锁定 Electron 在不加载应用的 `--version` 即退出 `2147483651 (0x80000003)`；Node 模式仍输出 v24.21.0。原有 Provider UI 同样启动失败；基线安装路径、日志/禁 GPU/不附加控制台探测也失败，尚不能确定根因。没有降级版本、关闭 sandbox 或拿浏览器充当 Electron | [独立诊断](../../../artifacts/evidence/T055/electron-diagnostic.json)、[原有 Provider 失败](../../../artifacts/evidence/T055/existing-provider-ui.log)、[最终 UI 记录](../../../artifacts/evidence/T055/runs/2026-10-14T09-22-10.269Z/gateway-ui/gateway-smoke.json) |
| 静态/类型/构建、前置真实回归 | **passed**：ESLint/tsc/Vite；网关 7 子场景、账本、账户、目录/定价、OpenAI 两端点、Anthropic 与核心契约共 73 项。门户/UI、API与桌面制品哈希保存 | [最终聚合](../../../artifacts/evidence/T055/aggregate-attempt-3.log)、[verification.json](../../../artifacts/evidence/T055/verification.json) |

HTTP/SSE、数据库、账本、门户都真实执行；模型响应内容是清楚标记的协议样本，不能证明真实供应商模型或账单。本轮没有读取/使用真实用户密钥、发生支付或验证生产部署。Electron 没有实际通过的 UI 截图，门户证据不能替代桌面证据。

失败均保留：草稿原验证引用不存在的测试；首轮新增专项遇 PostgreSQL `{1,8192}` 正则限制，additive 迁移修复；第二轮工具历史漏保留 Anthropic 工具声明被契约拒绝，补齐声明并继续断言工具结果完整；门户首轮逻辑 ID 查询因 Fastify query 对象原型不符合 JSON 契约返回 400，转换为普通对象后通过。标准第一轮暴露已有账户测试的迁移版本断言过期，修正为当前精确序列和未来 v4 后 73/73。日志、早期失败截图、各轮聚合均保留，未删除或降低异常/金额/身份断言。

## 依赖与契约

T013/T014 的 implemented/contractReady=true 前置按普通任务政策使用；最终回归运行其全部现有协议专项，包含 Responses/Chat 工具与异常及 Anthropic 缓存子类。T052/T053/T054 的目录、价格和精确账本通过原生 PostgreSQL/HTTP 回归，reserve 的事务参数兼容既有调用。新增 gateway 协议被实际服务器与门户/共享客户端验证；桌面消费者只完成编译，其原生执行未通过，后续不得将这一点当作通过。

完整继承 T013/T014/T052/T053/T054 未通过的外部项：Flutter/Dart/JDK/Android SDK/设备、原生 analyze/test/run/build；认证 macOS/Xcode Runner、iOS 模拟器/设备/签名；真实邮件、Google/GitHub/微信应用/回调/身份；T013/T014 真实 Chat 兼容性及完整生成/流式/工具/缓存/用量、T019 的 Responses 不完整流与 Haiku 契约问题；Windows 安装/更新/签名；五类来源固定版本及授权样本；真实供应商权威计费/网关对账、生产部署、运维/备份恢复、支付商业输入、云 CI/新机器；T041 系统 Git 凭据/外部认证/真实 AI 提交建议及 T042 真实 AI 合并。T016 已通过的模型往返不替代这些专项。

本轮仅解除本地网关/账本/HTTP/门户子集。doctor 的 unavailable/configured 与原生 PostgreSQL 测试是不同范围，不据环境变量缺失否认已经实际执行的测试，也不据本地库成功推广生产环境。新增当前机器 Electron 启动待验及 T055 两个真实渠道待验，继承风险不消失。三端同期首发、T045/T066 all_done 和原有历史证据事故保持原事实。

已完成的 T024/T026 生成、组件/分析桥子集不被重新判为未实现；上述移动继承项指尚未完成的设备/远程 Apple 端到端运行及首发门槛。收尾检测到范围外 Flutter 源码/说明/工具及缓存文件和 `artifacts/evidence/T024/verification.json` 在本轮期间变化。它们由本次 T055 编辑/测试之外的活动产生，已原样保留，未回退或纳入 T055 交付；本次不能声称全部工作区/前序证据字节始终不变。交接记录逐项保存前后哈希，12130 份其他前序证据保持原字节。

## 未完成项与恢复

- T055 两个真实渠道仍需已授权地址、模型、明确工具/流式支持、服务端环境凭据及已核验同币种价格；按架构说明的专用 JSON 配置运行严格外部检查器，核对真实请求、用量/固定价格/实际供应商账单。缺用量不会造出精确结算。
- 桌面原生启动需修复当前锁定 Electron 环境，然后重跑完整 gateway-smoke 的三组桌面操作及原有 Provider 回归；任何探测/编译结果都不替代这一步。当前记录的是独立原生崩溃事实，未证明 Windows/驱动/安装包的具体根因。
- 未知结果先用原逻辑请求查询；可信用量已经保存时可重放结算，尚未保存时须查原上游请求。不能新 ID 盲发、把取消当成无费用、或用界面结果改写资金权威。超预占/预算有凭证的费用保持待核对；只有实际无费用依据可做审计释放。
- 持久用量前若数据库失效，远程结果可能无法自动恢复；保留意图与预占，人工核对。密钥丢失、旧明文或迁移异常保存数据库，不清空/降级。回退前备份库、服务端密钥与 userData，对照开工副本仅撤销本任务集成，不覆盖用户后续改动或删除用户项目/账本。
- 两次 Playwright 原生启动异常退出遗留的本轮独立 PostgreSQL 测试实例已校验绝对路径及 postmaster 数据目录后优雅停止，数据保留；未停止用户服务。

## 验收结论

T055 **implemented、contractReady=true（已验证 API/共享契约范围，桌面原生待验）**，report=`docs/coding/reports/T055.md`。交付平台会话网关、服务端加密凭据、真实 SSE、准入/限流/预算、可信用量持久化/幂等结算与恢复、两个可视化入口。静态/类型/构建、73/73 相关后台测试和门户 3/3 组通过；桌面原生启动与两个真实渠道未通过，**不宣称任务全部验收完成**。

tasks.json 仅更新 T055 的 status/contractReady/report，其余 66 项记录及需求/依赖保持。最终 [交接核对](../../../artifacts/evidence/T055/handoff.json)记录本任务 19 份旧文件集成差异、范围外编辑和前序证据变动、88 份最终制品哈希及严格 all_done 依赖门槛；范围外字节不被本次恢复覆盖。现有 `verify:task T045/T066` 尚无验收 manifest，实际命令非零退出；本次另逐边核对全部前置状态，两个发布门槛均未通过，不把 unsupported 命令当成实际发布回归。**externalResult=incomplete、releaseReady=false**。

## 后续完成性审计（2026-10-14 17:40）

继续只处理已选 T055，没有重新选择任务或开展 T024。上一轮是实际进展；本轮重新核对任务卡、索引、当前环境及已有证据，原生 Electron 仍在应用初始化前退出，专用真实渠道配置仍未提供。

新增 [锁定归档核验工具](../../../tooling/verify-gateway-electron-archive.mjs)只读取官方依赖缓存中的 `electron-v44.7.0-win32-x64.zip`，按锁定 npm 包自带 SHA256 验证，再解压到本任务独立 runtime 目录。**归档校验通过，73 个文件与当前安装逐个 SHA256 完全一致；重新解压的原生 `--version` 仍退出 2147483651，Node 模式退出 0 / v24.21.0。** 因此没有“覆盖当前安装即可修复”的证据，保留所有现有安装/缓存与系统策略，没有更换版本或关闭 sandbox。实际结果见 [归档与新目录运行记录](../../../artifacts/evidence/T055/continuations/2026-10-14T09-38-46.981Z/electron-archive.json)。该证据仍不能确定 Windows/策略/驱动等具体根因。

[逐项完成性审计](../../../artifacts/evidence/T055/continuations/2026-10-14T09-40-41.540Z/completion-audit.json)将每项要求关联到实际证据，确认剩余两项：原生桌面/IPC操作验收、两个真实渠道的流式/受控工具结果/精确费用验收。已向用户请求已授权配置文件路径及凭据环境变量名，不索取密钥文本；未收到配置前不进行真实调用，不以缺配置默认成功。新增诊断/审计工具通过定向 ESLint，产品代码和已通过的 73 项/门户验证结果未修改。T055 保持 implemented；目标尚未完成，三端发布门槛不变。

## 连续阻塞审计（2026-10-14 17:44）

第三个连续目标回合再次实际运行锁定 Electron 的原生/Node 对照，并读取当前配置状态：原生退出 2147483651、Node 模式正常，`EVERYONECODE_GATEWAY_VERIFY_CONFIG` 未配置，用户尚未提供请求的授权配置路径。上一轮属于有进展的归档排查，但相同两项阻塞从首轮一直存在；官方校验后重新解压也无法运行，现有产品代码与通过证据完整保留，没有可独立推进的剩余必验项。

[第三轮审计](../../../artifacts/evidence/T055/continuations/2026-10-14T09-44-05.243Z/completion-audit.json)明确 goalAchieved=false、nativeReady=false、configurationPresent=false，满足连续三轮阻塞阈值。**目标记录为 blocked，T055 任务状态仍为 implemented / contractReady=true（已验证 API 范围）**，不启动第二个任务、不标 done。恢复条件是锁定原生 Electron 可运行并补齐桌面实际操作证据，以及提供已授权真实渠道配置后完成流式/工具往返/用量/精确费用验证；恢复目标后须重新审计，而非将本轮阻塞记录当成通过。

## 用户配置说明后的恢复回合（2026-10-14，恢复后第 1 回合）

用户回复“已配置，但不知道在哪里”，随后确认“曾在聊天中提供合聚 API 配置”。本回合目标已恢复 active，继续处理同一个 T055，没有启动第二任务。检查项目配置文件、进程/用户/机器环境变量和桌面已声明的 userData，未找到专用网关配置或可复用的合聚凭据。T016 的 [真实往返审计](../../../artifacts/evidence/T016/real-authorized/roundtrip-audit.json)保留 `https://www.hejuapi.com/v1`、Responses/gpt-6-luna 与 Messages/claude-haiku-4-5-20251001 成功记录，同时明确 `credentialStorage=process-memory-only`；T019 也记录隐藏 stdin 输入、没有保存密钥。历史成功记录不能恢复当时已结束进程的密钥，也不能证明本次网关费用验收。

按用户授权查找配置时，仅提取配置位置、渠道地址、字段名与凭据存在标志，未在报告/证据/工具输出导出密钥或使用其他客户端的凭据。Claude 配置实际指向当前运行的 CC Switch 本地代理；其数据库以 SQLite readOnly 打开，未查询请求日志/聊天文本、写入或切换供应商，也没有找到配置到合聚的匹配渠道。本地模型价格表只是参考，不作为合聚账单。CC Switch 的配置位置与只读查询范围依据其 [官方配置说明](https://github.com/farion1231/cc-switch/blob/main/docs/user-manual/en/5-faq/5.1-config-files.md)，实际发现另存 [配置位置审计](../../../artifacts/evidence/T055/config-recovery/config-location.json)。这补充了此前“未读取私人配置”的历史记录：本恢复回合实际读取了用户授权查找范围中的配置元数据，未用于真实模型调用。

交付可编辑的 [不含密钥验收草稿](../../../artifacts/evidence/T055/authorized-channels.draft.json)，带入上述历史地址/模型及 `EVERYONECODE_HEJU_VERIFY_KEY` 引用。`streamingToolsDeclared=true` 继承 T016 实际工具往返证明，仍需本次真正调用验收；`price.verified=false`、所有价格 unknown，不得将草稿直接当成已核验价格。需补齐当前合聚实际 USD 价格（包括倍率、缓存、附加费和舍入）。沿用用户已经授权的流式/工具验收，不再次索要授权；没有填入假价格或将 Anthropic 官网参考价冒充转售渠道费用。

补齐 [真实检查器](../../../tooling/verify-gateway-external.mjs)的 Responses 路径，沿用 T013 适配器，将原始工具 ID、实际结果和 reasoning/encrypted_content 上下文传回第二轮；保留 Chat 和 Messages 原能力。[配置/输入模块](../../../tooling/gateway-verification-input.mjs)要求两渠道、明确工具/流式声明和已核验价格，在请求密钥/启动数据库/联网之前检查。新增 `--config 文件路径 --stdin-key`：本地交互终端隐藏输入，同名凭据只询问一次，仅保留进程内存；拒绝非 TTY，取消/EOF 恢复终端状态；不写密钥到文件、命令参数或环境变量。

实际验证：定向 ESLint 退出 0；[新增输入安全契约](../../../tests/contracts/gateway-verification.test.mjs)及完整网关专项在原生 PostgreSQL/HTTP 上 **12/12 passed，0 failed/cancelled/skipped**，见 [最后专项日志](../../../artifacts/evidence/T055/config-recovery/tests-attempt-3.log)和 [网关专项结果](../../../artifacts/evidence/T055/config-recovery/attempt-3/gateway-tests.json)。Responses 两轮均按显式协议样本实际用量结算 0.02 USD，核对请求端点、原始 usage、工具结果、不透明上下文和固定费用；仍是协议样本，不能算合聚验收。两次新增测试的早期失败分别是复用了过期 Provider 版本、创建了重复模型身份，按真实目录版本/身份规则修正测试准备，没有放松目录约束，失败日志保留。生产代码/制品未变，先前 73/73 和门户 3/3 证据保留；没有把两个不同轮次的测试数相加当作一次完整标准验证。

实际运行草稿的严格检查，[预检查日志](../../../artifacts/evidence/T055/config-recovery/draft-preflight-attempt-2.log)明确 `credentialPrompts=0、databaseStarted=false、gatewayInvocations=0`，因未核验能力/价格而非零退出，未发生模型请求。[恢复交接](../../../artifacts/evidence/T055/config-recovery/handoff.json)核对状态、文件与本轮证据。T055 仍 **implemented / contractReady=true（API 范围）**；两个真实渠道、原生桌面验收仍缺，`releaseReady=false`。当前目标恢复后的第一轮有实质配置查找/验收工具进展，不沿用之前 blocked 阈值直接标完成或重新阻塞；后续若相同阻塞连续三轮且无可独立推进工作，再记录 blocked。

本回合又实际运行原生/Node 对照，[新原生探测](../../../artifacts/evidence/T055/config-recovery/native-probe.json)仍为原生退出 2147483651、Node 模式 v24.21.0 / 退出 0；未发生桌面 UI 验收。交接逐个重新核对原标准轮次的 **88 份构建制品哈希均一致**，本回合只修改验收工具、测试、配置说明与报告，没有混用旧构建与新的产品代码。

本地执行入口：先补齐草稿内已核验能力/价格，然后运行 `node tooling/verify-gateway-external.mjs --config artifacts/evidence/T055/authorized-channels.draft.json --stdin-key --strict`。在隐藏提示处输入密钥，不需要再在聊天中发送密钥。成功真实流/工具/费用证据与原生桌面操作证据补齐后再按 T055 标准验收更新结论；当前继承外部验证及 T045/T066 all_done 门槛全部保留。

## 同一恢复回合内的官方计价配置

用户继续明确“按 OpenAI 官方计价计费”，并确认第二渠道“Claude 按 Anthropic 官方价格”。按这两个实际计费规则准备 [已核价配置](../../../artifacts/evidence/T055/authorized-channels.official.json)，保持原来两个明确模型/端点及未核价草稿，不静默换模型或渠道。逐项读取当天 [GPT-6 Luna 模型/价格文档](https://developers.openai.com/api/docs/models/gpt-6-luna)、[OpenAI API 价格页](https://developers.openai.com/api/docs/pricing)及 [Anthropic API 价格页](https://platform.claude.com/docs/en/about-claude/pricing)。Standard/global、每百万 Token USD：Luna 输入 0.10、输出 0.50、缓存读 0.01、缓存写 0.125；超过 272000 输入 Token 时，全量输入/缓存价格 2 倍、输出 1.5 倍。Haiku 4.5 输入 1、输出 5、缓存读 0.10，5m/1h 缓存写分别 1.25/2。受控 echo 是客户端工具，不申请官网另收费的内置工具、Fast/Batch/Flex 或地域高级档位。

[官方价与精确算例](../../../artifacts/evidence/T055/config-recovery/official-price-verification.json)保存来源、抓取核对时间、用户计费声明、配置及 **5/5 精确算例 passed**：含缓存/推理的短请求、272000 边界、273000 长上下文全量档位、两类 TTL 缓存写、TTL 缺失保持费用 unknown。明确使用人工核验后的真实价格与显式算例用量，不把算例当作合聚请求、余额或供应商账单。

另外实际尝试复用 T053 官方导出同步器，当前导出端点因不可用/响应类型变化而拒绝，证据 [official-verification.json](../../../artifacts/evidence/T055/config-recovery/official-anthropic/official-verification.json)保留 failed，没有改动 T053 或降级其防护；随后经可读的当前官网页面逐项人工核验价格作为本任务输入。官网同步器的本次外部失败仍需继承，不据人工录价声称同步器已经重新通过。

已在真实本地交互 PTY 中运行完整 CLI，到隐藏密钥提示后用显式 synthetic 测试文本 + Ctrl+C 验证取消，终端输出没有回显测试文本；[实际交互失败处理记录](../../../artifacts/evidence/T055/external/2026-10-14T10-26-15.903Z/gateway-external.json)为 `phase=credential-input、databaseStarted=false、gatewayInvocations=0`，未启动数据库或发送模型请求。该取消测试不算真实渠道验收。

**当前可直接使用的入口**：`node tooling/verify-gateway-external.mjs --config artifacts/evidence/T055/authorized-channels.official.json --stdin-key --strict`。两渠道价格已合法核验，用户无需再次填写价格或确认授权；只需在本地隐藏提示处重新输入未持久保存的合聚密钥，完成后可读取输出的真实渠道证据。配置与终端已请求在当前聊天的 Codex 面板展示，工具返回 queued，尚未据此声称用户已经输入或实际调用已经发生。T055 仍 implemented、contractReady=true（API 范围），真实渠道 not_run、原生桌面仍 not_run，目标尚未完成。更新后的交接分别记录价格准备通过、真实模型验收缺少凭据、原生桌面运行失败，避免继续使用“价格仍未提供”的过期结论。

## 首次真实调用后的修复与复验（2026-10-15，恢复后第 2 回合）

上一回合在配置查找、验收入口和价格核验上有实际进展，不是空等。用户随后回复“已执行”，[真实验收结果](../../../artifacts/evidence/T055/external/2026-10-14T10-29-08.321Z/gateway-external.json)证明两个渠道确实发送了真实请求，但均未通过完整验收：Responses 返回 HTTP **503**、结果 unknown，未重试；Messages 返回 HTTP **200**、完整工具调用及 actual 用量，但没有 HTTP 请求 ID，网关未保存该完整用量、不能结算，保留 reconciling。首轮在第一轮费用检查失败后停止该渠道的后续工具结果回合，不能宣称工具往返完成或已精确结算。

### 真实故障修复

- 对完整供应商响应的真实 ID 增加明确来源。`UsageRecord` 的可选 `upstreamReference {schemaVersion:1,kind:http-request|response,id}` 与原账单关联字段必须同值；优先 HTTP 请求 ID，缺请求头时只接受**完整终态**的供应商响应 ID。不用逻辑/随机/工具调用 ID 冒充供应商 ID，也不把响应 ID 声称为 HTTP 请求头。原 HTTP attempt 的 `upstream_id=null` 仍保留，真实响应值保存在 `response_id`。账本原有唯一性、终态/身份校验和不可变完整凭证哈希没有放松。
- 完整实际用量先持久保存，再尝试结算；即便没有任何可追溯标识也保留可信用量并继续待核对。授权查询返回已保存用量与类型化来源，现有门户/桌面结果面板显示；没有新增接收客户端自报用量/金额的收费接口。旧 JSON 无该可选来源对象仍可读取、按原哈希重放，旧费用凭证不被补写。
- 当某个**已返回的实际 TTL 数量等于全部实际缓存创建量**时，全部创建量已得到该 TTL 的解释，按该实际数量计价，分项标注 all-created-tokens。原始缺失字段保持缺失，不造一个供应商返回的 0。还有未解释余量、数量矛盾或缺创建总量时仍未知；已知 TTL 超过总量也拒绝精确计价。原真实 Messages 返回 `17 input + 39 cache-read + 251 cache-write(5m) + 7 output`，理论金额 0.00036965 USD 作为明确回归输入通过；**没有据此把旧失败调用改成已结算**。
- 验收工具每轮使用新的受控输入；第一轮工具调用完成后才生成本地执行回执并传回，第二轮必须输出此前未知回执。不能只抄初始提示通过，也不重放前一轮 503 的逻辑请求。新增保存实际错误/HTTP/响应/路由元数据和服务端查询快照；仍不保存密钥、项目或错误正文。Chat 验收按 GPT-6 Luna 官方工具条件明确 reasoningEffort=none；本次既有两个模型/端点未改变。

这是同一个 T055 的必要共享契约/价格/账本消费者集成修复，没有启动 T053/T054 等第二任务。修改公共契约的消费者包括 storage/worker、Provider/Agent、usage、pricing、ledger、API 和共享 UI；已统一编译。新构建向后读取旧记录；旧二进制若不认识新字段会明确拒绝，须随同发布升级。网关和账本架构说明已同步，未修改旧 SQL/checksum 或三端首发要求。

### 实际复验

最新完整标准命令 `node tooling/verify-task.mjs T055`，轮次 **2026-10-14T22-18-06.733Z（本地 10-15）**。静态、类型、全工作区构建 passed；相关后台/前置 **79/79 passed，0 failed/cancelled/skipped**；真实 Edge 门户 **3/3 passed**。原生 Electron 仍在应用初始化前退出 2147483651，桌面 not_run。标准进程没有前一已退出 CLI 的内存密钥，所以该次外部阶段仅确认两渠道缺凭据，**真实验收 not_run**，不是通过；首轮真实失败证据继续保留。标准聚合仍 **incomplete / 非零退出 2 / releaseReady=false**。

证据：[标准汇总日志](../../../artifacts/evidence/T055/real-channel-fix/standard-attempt-1.log)、[本轮 verification](../../../artifacts/evidence/T055/runs/2026-10-14T22-18-06.733Z/verification.json)、[79 项完整日志](../../../artifacts/evidence/T055/runs/2026-10-14T22-18-06.733Z/gateway-prerequisite-tests.log)、[网关专项](../../../artifacts/evidence/T055/runs/2026-10-14T22-18-06.733Z/contracts/gateway-tests.json)、[门户/原生结果](../../../artifacts/evidence/T055/runs/2026-10-14T22-18-06.733Z/gateway-ui/gateway-smoke.json)。结算截图已实际打开查看；[截图](../../../artifacts/evidence/T055/runs/2026-10-14T22-18-06.733Z/gateway-ui/portal-settled.png)明确显示协议样本来源，不能充当真实合聚证据。

新增用例覆盖无 HTTP 请求头时的真实响应标识来源、原始头仍 null、保存 actual 用量、全量 TTL 精确费用、12 次对账仅扣一次且不请求模型、TTL 未解释余量、矛盾数量和部分输出继续未知。早于最后矛盾数量保护的一轮专项 42/42 记录在 [专项日志](../../../artifacts/evidence/T055/real-channel-fix/tests-attempt-1.log)，最终 79 项已覆盖最新保护，未把两轮数量相加。

原标准 manifest 覆盖 89 份制品；补充 [最终构建清单](../../../artifacts/evidence/T055/real-channel-fix/final-build-manifest.json)核对 **129** 份制品，包含此前未纳入哈希清单的 pricing、共享 UI 与桌面输出。已核验原 89 份字节未在测试后改变，增加的是证据覆盖范围，不把制品存在当成桌面已运行。后续标准命令的 manifest 同步包含这三类输出，元数据工具另经定向 ESLint。

并发范围外的认证迁移/历史校验与相关测试在此期间变化，曾使旧轮次 auth/migration.js 哈希不一致，交接当时明确失败；没有覆盖或恢复这些变动。当前完整标准轮次已对现有源代码重新构建/回归。变化见 [并发核对](../../../artifacts/evidence/T055/config-recovery/concurrent-build-audit.json)；platform-accounts 测试路径同时含本任务早期断言修复和后续外部编辑，不能将整文件的后续差异全部归为 T055。

### 旧调用与剩余项

读取原隔离数据库时，首次控制用了管道，Windows 后台继承句柄导致控制等待；实际启动/停止证据分别保留在 [启动日志](../../../artifacts/evidence/T055/real-channel-fix/old-cluster-read.log)、[控制结果](../../../artifacts/evidence/T055/real-channel-fix/original-cluster-audit.json)、[核验 PID 后的停止日志](../../../artifacts/evidence/T055/real-channel-fix/old-cluster-stop.log)。已优雅停止本次启动的实例，不操作用户服务。随后按 PostgreSQL 官方单用户方法，在已确认关闭的同一隔离库用 `default_transaction_read_only=on` 仅查询原两条调用/attempt 元数据，不运行迁移、不查询/解密密钥、不导入客户端文件自报用量。最初输出解析因多行 JSON 失败，原日志保留，只修正日志解析，没有重复模型请求。

[原库真实元数据](../../../artifacts/evidence/T055/real-channel-fix/original-real-calls.json)确认：503 attempt 没有上游 ID；Messages 的真实供应商响应 ID 为 `msg_d3aqcpm37selaEpUs8P2AHPz`，HTTP 头 ID 仍 null。旧两调用仍 reconciling、charged=null、最大预占各 1，trusted_usage_saved=false，未被重发、扣费或按免费释放。服务端日志确有真实响应关联值，修复使用的不是编造标识；旧流程丢失的可信用量不能以客户端记录回填为已结算。原数据保留，单用户会话已退出。

新 [运行会话核对](../../../artifacts/evidence/T055/real-channel-fix/native-context.json)显示 shell 与 Codex 都在 Windows Session 1、UserInteractive=true，指定范围的 Application 事件查询无匹配；没有证明具体 Electron 根因，不以会话猜测修复、不修改 OS 安全策略、不降级锁定运行时。官方价格当天再次读取，规则未变，[核对记录](../../../artifacts/evidence/T055/real-channel-fix/official-price-recheck.json)保存当前来源与规则；T053 导出同步器的前次失败仍继承。

用户授权真实调用与官方计价持续有效。已请求用同一命令在本地隐藏输入密钥，再进行修复后的新验收；再次输入是因为上次 CLI 已退出、密钥按约定未保存，不是重新申请授权。当前 **T055 implemented / contractReady=true（已验证 API 范围）**；修复后的两渠道真实流/工具回执/费用仍待执行，原生桌面仍未通过，不能标 done。目标保留 active，本回合有代码修复与新的 79 项/门户证据；不复用恢复前 blocked 阈值。当前 [修复交接](../../../artifacts/evidence/T055/real-channel-fix/handoff.json)保存最新边界、制品、文件哈希及外部未完成项，T045/T066 继续严格 all_done。

## 恢复后第三回合的阻塞审计（2026-10-15）

上一回合分类为 progress：已根据实际供应商失败修复代码，并完成新的 79/79 后台及门户 3/3 验证。本回合重新核对任务卡、索引、构建和外部状态，129 份制品及 10 份关联源码仍匹配修复清单。当前本机 Node 进程查询没有匹配的真实验收 CLI，默认外部证据目录没有比首次失败更新的结果；进程、用户、机器三级的 `EVERYONECODE_HEJU_VERIFY_KEY` 均不可用。价格及渠道文件已经合法准备，不把“配置不存在”当成当前原因，也不据先前“已执行”的对话推断有活跃进程或已通过结果。

再次实际探测原生 Electron：版本模式退出 2147483651，Node 模式退出 0 / v24.21.0，仍在应用初始化前失败。这一原生运行阻塞在恢复后第 1、2、3 回合均有独立证据；当前没有可独立推进的必需实现或检查能代替实际桌面环境与真实渠道输入。没有重跑已绿的整套检查凑进展，没有启动其他任务，没有关闭 sandbox、改变 OS 安全策略或降低三端首发门槛。

[逐项完成性/连续阻塞审计](../../../artifacts/evidence/T055/real-channel-fix/resumed-turn-3-audit.json)明确 goalAchieved=false、nativeBlockRepeatedAcrossThreeResumedGoalTurns=true、blockedAuditThresholdMet=true。**目标标记 blocked，T055 索引仍为 implemented / contractReady=true（已验证 API 范围）**，不标 done。恢复前的 blocked 次数没有沿用；本次使用的是三个恢复回合中持续存在的原生运行阻塞，缺少修复后真实渠道输入是当前额外限制。

恢复条件：在本地隐藏输入密钥完成修复后的两个真实渠道验收，同时修复锁定原生运行环境并完成桌面真实操作/IPC 验收。源码、79 项通过证据、门户 3/3、官方计价、真实失败与旧调用原预占全部保留；原发布及继承外部验证保持 incomplete，releaseReady=false。


## 2026-10-19 真实复验与流式错误诊断

收到“已执行”后，先检查默认目录与当前进程，当时没有新的记录；经用户重新执行，确认新进程启动并等待其实际完成，没有另开真实请求。新轮次 [gateway-external.json](../../../artifacts/evidence/T055/external/2026-10-19T01-01-50.638Z/gateway-external.json) 为 **incomplete**：隐藏输入一次、原生数据库实际启动、仅两次网关调用；两个渠道各在第一轮失败后停止，没有工具结果第二轮，也没有自动重试/切换。

| 渠道 | 实际观察 | 资金/工具状态 |
| --- | --- | --- |
| Responses / gpt-6-luna | HTTP 200 后 protocol-or-stream，错误码 UNKNOWN；未解析出请求/响应 ID | usage unknown、工具 0、reconciling、charged=null |
| Messages / claude-haiku-4-5-20251001 | HTTP 503，无请求/响应 ID | usage unknown、工具 0、reconciling、charged=null |

[Responses 原记录](../../../artifacts/evidence/T055/external/2026-10-19T01-01-50.638Z/channel-0.json)和 [Messages 原记录](../../../artifacts/evidence/T055/external/2026-10-19T01-01-50.638Z/channel-1.json)保存平台会话后的路由、价格、逻辑/物理 ID、HTTP、未知用量及账本查询回执。两调用分别为 5b786d5d-29a1-483f-8876-87df2db0ee67、7d882ddf-7129-44aa-b487-56a1809627c0；没有收到可信用量，不扣成精确金额，也不按免费释放。10 月 14 日的旧失败调用同样未重发或改写。仅 HTTP 200 不能证明协议成功，现有脱敏元数据不足以给此次 UNKNOWN 猜定根因。

### 同任务范围内的诊断修复

本轮在修改前另存 [当前源码/任务索引快照](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/start.json)。OpenAI 适配器现在保留契约校验码，并给自身解析检查及共享 SSE 截断/容量错误提供固定本地代码，区分 EXPECTED_SSE、INVALID_EVENT_JSON、MISSING_CREATED、SSE_TYPE_MISMATCH、STREAM_INCOMPLETE 等失败。既有共享事件和门户/桌面“流式事件与实时用量”直接呈现代码，未新增正文日志或把任意供应商错误文本/事件名作为诊断值。JSON 原始解析异常消息不出服务器。没有放宽响应终态、顺序、工具参数、用量、费用或自动重试条件。

新增真实本地 HTTP/SQLite 回归针对九类 HTTP 200 错误，要求即使配置 retries=2 也每项只发一次、不返回可执行工具、保持 unknown，并验证错误正文/凭据不进入结果或事件。这些都是明确协议样本，不能代替真实合聚功能验收。

首轮标准验证 [2026-10-19T01-07-33.177Z](../../../artifacts/evidence/T055/runs/2026-10-19T01-07-33.177Z/verification.json)保留 failed：80 项中 78 passed、2 failed（同一 Responses 子用例及父套件），新增九类诊断全部通过。单独重跑网关 10/10，通过但未稳定复现原失败；不倒推为已经确认供应商或解析器根因。检查发现测试的故意超时场景把渠道 deadline 设为 100ms 后没有恢复，后续无关往返也沿用；按正常配置恢复、通过新合法版本保存，并把后续固定版本改为实际版本递增。仍用原 100ms 测超时，新增明确 timeout 事件断言，没有改生产超时或降低协议/费用断言。[首次失败分析](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/first-regression-analysis.json)及 [独立复现日志](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/gateway-repro.log)分别保存，不与最终轮次数量相加。

最终重新执行完整标准命令 node tooling/verify-task.mjs T055，轮次 [2026-10-19T01-11-42.411Z](../../../artifacts/evidence/T055/runs/2026-10-19T01-11-42.411Z/verification.json)。lint/typecheck/全工作区构建 passed；相关后台 **80/80 passed，0 failed/cancelled/skipped**；真实 Edge 门户 **3/3 passed**，已打开核对 [结算截图](../../../artifacts/evidence/T055/runs/2026-10-19T01-11-42.411Z/gateway-ui/portal-settled.png)，页面明确是协议样本。原生桌面 not_run，启动仍退出 2147483651。标准进程没有已结束 CLI 的内存密钥，外部子阶段 **gatewayInvocations=0、acceptanceResult=not_run**；检查器退出 0 只说明正确报告缺输入，不能覆盖前述另行真实复验的 failed，也不能证明诊断更新后真实渠道已通过。聚合 **localResult=incomplete、externalResult=incomplete、releaseReady=false，退出 2**。[完整标准日志](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/standard-attempt-2.log)、[80 项日志](../../../artifacts/evidence/T055/runs/2026-10-19T01-11-42.411Z/gateway-prerequisite-tests.log)、[UI 汇总](../../../artifacts/evidence/T055/runs/2026-10-19T01-11-42.411Z/gateway-ui/gateway-smoke.json)保留实际结果。

### 当前环境与范围保留

[本轮实际审计](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/actual-run-audit.json)再次直接探测锁定 Electron：默认原生退出 2147483651，Node 模式退出 0 / v24.21.0；未修改 sandbox 或系统策略，桌面实际安全运行仍未通过。读取其他工作已有的 T028 报告只用于核对当前集成，不将其带 --no-sandbox 的诊断交互作为 T055 安全验收。

复核还发现 T028 已被工作区其他活动更新，并重建桌面，旧 T055 清单 129 份中 124 份仍匹配、5 份桌面输出变化/缺失。旧清单不能代表当前桌面。保留当前 Android/桌面集成和 T028 状态；本回合没有实施第二任务，任务索引各项相对本回合开工快照未变，T055 仍 implemented / contractReady=true（已验证范围）。本次诊断改动前的 10 份原修复关键源码仍与其已验证哈希一致，后续修改单独留证。

当天实际重新读取 [OpenAI 模型说明](https://developers.openai.com/api/docs/models/gpt-6-luna)、[OpenAI 定价](https://developers.openai.com/api/docs/pricing)、[Anthropic 定价](https://platform.claude.com/docs/en/about-claude/pricing)，本次两个指定模型的 Standard/global 规则与已配价格一致；供应商按官网计费仍依据用户确认。配置不含密钥，未改历史固定价格，未把人工读价当作 T053 导出同步器已恢复。三端首发与 T045/T066 all_done 门槛、前置未完成的真实外部验证继续继承，releaseReady=false。

[当前范围核对](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/scope-preservation.json)相对 T028 最新原源码清单逐项检查 605 份：600 份不变，5 份变化仅为本轮适配器/测试，另新增内部错误类；其他源码变动为 0，任务索引各项相对本回合开工快照保持。当前 [交接](../../../artifacts/evidence/T055/stream-diagnostics/2026-10-19T01-03-47.087Z/handoff.json)验证最新 131 份构建制品，区分真实失败轮次、修复后无凭据标准阶段及历史证据。**T055 仍 implemented / contractReady=true（已验证范围），不标 done**。下一次真实复验可沿用已给命令，通过隐藏输入提供仅存内存的密钥；固定错误码将帮助确认新请求的具体失败位置，旧 UNKNOWN 记录不补造根因。最终仍须两真实渠道完成工具回执和精确结算，并补齐默认安全桌面操作验收。


## 2026-10-19 09:22 新真实轮次与提前错误分类

用户提供新的 [真实轮次汇总](../../../artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/gateway-external.json)，已逐项读取两渠道记录而非沿用上轮输出。该轮隐藏输入一次、实际原生数据库/平台会话/HTTP 执行两次模型请求，两渠道均在第一轮失败，未进入工具结果第二轮。Responses 返回 HTTP 200，具体错误 **MISSING_CREATED**，没有文本、工具、实际用量或请求/响应 ID；Messages 返回 **HTTP 503**，同样没有用量。两调用 f35899c2-4169-41fb-8fa8-fa0bcbaf7af3 / 0c8f66a4-9266-4384-bf97-9b4d1456fe23 均 reconciling、charged=null、quote=null、savedUsage=null，预占保持待核对，不能解读为未发生供应商费用或零元结算。[Responses](../../../artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/channel-0.json)、[Messages](../../../artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/channel-1.json)与 [本轮脱敏审计](../../../artifacts/evidence/T055/early-stream-error/2026-10-19T01-25-09.130Z/actual-run-audit.json)均保留。没有额外重发该未知调用，也没有改写先前失败证据。

### 发现与修正

MISSING_CREATED 只能证明解析器在收到 response.created 前遇到了其他类型的事件；原记录没有保留那个具体事件类型，不能据此断言供应商遗漏成功开始事件。核对 [OpenAI 官方事件定义](https://developers.openai.com/api/reference/resources/responses/streaming-events)及实际代码，发现解析器在处理 error / response.failed 前先要求 created，因此提前到达的上游错误也会被误分类。这是确定的本地失败分类缺陷，但还不能倒推这次合聚的原事件一定是 error。

本轮先保存 [修改前源码及索引](../../../artifacts/evidence/T055/early-stream-error/2026-10-19T01-25-09.130Z/start.json)，再将两种明确错误事件移到 created 保护之前，只让它们结束为未知失败。成功输出、工具、完整用量及结算仍要求原生命周期，未合成 response.created、放宽成功断言或增加重试。错误元数据新增 protocolEvent，仅能输出固定本地白名单或 other；不回传任意供应商事件名、错误消息、参数或正文。历史 MISSING_CREATED 不重新标成已经确认的 UPSTREAM_FAILED。现有门户/桌面事件面板和外部证据直接消费可选诊断元数据，公共请求/事件版本、领域身份及账本契约未改变。

在原九场景上补四个场景，实际 HTTP 验证：提前 error、提前 response.failed 均明确 UPSTREAM_FAILED，失败仍 unknown；没有 created 的 completed 即便自报零用量也不能成功；任意含敏感标记的未知事件只显示 other。全部场景都要求配置 retries=2 时只发一次、没有可执行工具、错误正文/凭据不进入结果或事件，既有错误/费用断言保留。这是 13 个协议诊断场景，不是 13 次供应商成功请求。

### 最终回归与剩余条件

最新完整标准命令 node tooling/verify-task.mjs T055，轮次 [2026-10-19T01-25-32.517Z](../../../artifacts/evidence/T055/runs/2026-10-19T01-25-32.517Z/verification.json)：lint/typecheck/全工作区 build passed；后台 **80/80 passed，0 failed/cancelled/skipped**（13 个诊断场景在同一 Node 用例内，不虚增总数）；门户 **3/3 passed**。桌面默认安全启动仍退出 2147483651，桌面操作 not_run。该标准子进程没有已结束 CLI 的内存密钥，真实渠道子阶段为 not_run、gatewayInvocations=0，不能替代 09:22 的真实失败或证明本轮分类修正后供应商已恢复。聚合 **localResult=incomplete、externalResult=incomplete、releaseReady=false，退出 2**。证据：[标准日志](../../../artifacts/evidence/T055/early-stream-error/2026-10-19T01-25-09.130Z/standard.log)、[80 项日志](../../../artifacts/evidence/T055/runs/2026-10-19T01-25-32.517Z/gateway-prerequisite-tests.log)、[13 场景及原适配器结果](../../../artifacts/evidence/T055/runs/2026-10-19T01-25-32.517Z/contracts/openai-tests.json)、[门户/桌面汇总](../../../artifacts/evidence/T055/runs/2026-10-19T01-25-32.517Z/gateway-ui/gateway-smoke.json)。

只读检索 [合聚公开主页](https://www.hejuapi.com/)可见其 Responses 地址和模型广场/文档入口，未从可读公开页面取得这两个确切模型的可用性或本次错误原因；不凭广告实测页或其他中转商文档宣称当前渠道可用。已请求用户查看合聚后台 09:22–09:23 的脱敏错误码/说明，以区分账户、路由、容量和早期错误事件；没有发送支持消息、读取/恢复内存密钥或再要求盲重跑模型来碰运气。

[最新交接](../../../artifacts/evidence/T055/early-stream-error/2026-10-19T01-25-09.130Z/handoff.json)关联本轮真实失败、修改、检查和 131 份新制品。T055 索引继续 **implemented / contractReady=true（已验证 API/共享契约/门户/账本范围）**，其他任务记录及 T028 集成原样保留。两真实渠道完整工具回执/精确结算、默认安全桌面实际操作及所有继承外部项仍须通过；三端首发与 T045/T066 all_done 门槛保持，不能标 done 或声称目标完成。
