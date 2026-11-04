# 平台模型网关（T055）

2026-10-20 验收状态：T055 自身验收已通过。gpt-6.1-sol / Responses 两轮平台结算 $0.009264/$0.009558，与此前 Claude Messages 两轮 $0.00055795/$0.0005337 已按各自真实凭证完成[独立聚合核验](../../artifacts/evidence/T055/route-repair/2026-10-20T05-10Z/acceptance.json)。当前后台 104/104、门户与安全原生桌面各 4/4 通过。前置外部待验、旧失败及未知费用继续保留，releaseReady=false；下文保留分阶段实现及历史验收边界。

2026-10-14，PRD V1.1。复用唯一 ModelRef、UsageRecord、价格与账本、T013 OpenAI Chat/Responses 和 T014 Anthropic Messages。直连 Provider 继续走原本的本地后台；不会被改送平台。

2026-10-20 错误处理补充：供应商在 SSE 中明确返回 error / response.failed 时分类为 upstream-error，仍保持未知结果、不自动重试或按零费用结算。畸形协议/生命周期错误继续与其区分。仅按封闭名单保留错误 code/type，分别记录，禁止保存 message/metadata/任意参数；验收 witness 采用相同规则。未完成上游的计费诊断为 UPSTREAM_NOT_COMPLETED，不能误称已进入计量或已精确扣费。真实失败 `2026-10-20T01-48-36.806Z` 发生在消费计量之前，原错误码未保存的字段不追溯猜填。

2026-10-20 HTTP/连接诊断修复：非 2xx 的 JSON 错误正文仅在内存读取，限制 8 KiB 和 1 秒；超限、非 JSON、畸形及超时内容丢弃，持久记录仍只有封闭名单的 code/type 与允许的声明状态，不保存 message、metadata 或原文。5xx 仍 unknown、不自动重发、费用继续待核对。连接失败仅保留已知 TLS/DNS/socket 原因代码，不记录原异常消息。门户/桌面的现有流式事件入口展示这些脱敏字段。验收 witness 仅观察适配器实际读取的字节；它不会额外读取 HTTP 错误正文或保存 JSON 前缀。

验收脚本在使用合聚凭据后，先对固定 HTTPS `/v1/models` 做只读预检，再启动数据库/预占/模型调用。仅保存所选模型 listed/not_listed 及固定失败代码，不保存其他模型或私有元数据；未列出或目录查询失败时 not_run、gatewayInvocations=0。目录可见仅是本次验收的必要条件，不证明工具/流式/计费能力，也不把未列出等同于供应商绝对不支持。实际路由切换必须使用独立配置和新的完整 ModelRef/官方价格，不修改旧请求。

当前 Node 环境若出现 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`，先核对管理员已信任的系统 CA；本机已用 `node --use-system-ca ...` 验证可访问合聚。该选项按 [Node 官方说明](https://nodejs.org/api/cli.html#--use-system-ca)使用系统受信任证书，同时保持服务器证书校验。不要设置 `NODE_TLS_REJECT_UNAUTHORIZED=0`。系统证书选项限实际需要的进程，不改全局环境或安装新证书；历史 HTTP 503 与本轮本机 TLS 失败是不同证据，不能混写原因。

Responses 允许两个明确的 Codex 附加事件 `codex.rate_limits`、`codex.response.metadata` 出现在 `response.created` 前；实际合聚协议诊断已观察到该顺序。[OpenAI Codex SSE 源码](https://github.com/openai/codex/blob/main/codex-rs/codex-api/src/sse/responses.rs)和[限流事件源码](https://github.com/openai/codex/blob/main/codex-rs/codex-api/src/rate_limits.rs)也识别这些事件。适配器精确跳过这两个事件的内容和独立序号，不持久保存账户额度、credits、headers 或私有元数据，不将它们作为 response ID、Token 或费用。每条流至多 32 个，继续受 SSE 总量/帧大小/超时约束；未知事件、错误事件、缺少真实创建、缺少终态或工具不完整仍拒绝。本改动不是把任意前导事件当作已创建响应。

工具结束后的 `response.metadata` 也只忽略元数据内容；它仍必须位于真实创建之后，经过主流序号及去重检查，不能替代 response.completed。实际成功 Responses 流直接包含缓存读/写计数，未使用 Chat 专属的消费日志计量补充。

独立验收配置 `artifacts/evidence/T055/authorized-channels.platform-sol.json` 明确使用当前目录列出的 `gpt-6.1-sol` + `openai-responses`。按 [OpenAI Docs](https://developers.openai.com/api/docs/models/gpt-6.1-sol)，该模型的工具调用要求 Responses，默认 medium 推理可用；不能沿用旧 Luna Chat 的 none 参数。新平台标准价格为每百万普通输入 $2、缓存读 $0.10、写 $2.50、输出 $10，超过 272000 输入采用相应长上下文档位，发布后再固定到新调用。旧 Luna/Responses/Chat 配置、价格、证据及未知资金状态保持；没有通过更换配置追溯修复旧账。

## 2026-10-20 合聚逐笔消费计量适配

按用户最新要求，不提交或追加任何工单，接口问题通过公开文档、源码和已有真实返回定位。合聚[用量说明](https://www.hejuapi.com/docs/quickstart/codex-token-saving)要求客户端用量不完整时核对本站日志；[New API 日志文档](https://docs.newapi.pro/zh/docs/guide/feature-guide/user/log)给出 API 密钥只读 `GET /api/log/token`。实际合聚接口已返回同请求 90/43 和显式 cache_tokens=0。不是把余额/额度/账单金额反推为 Token。

New API [text_quota.go](https://github.com/QuantumNous/new-api/blob/main/service/text_quota.go)仅在正数时写出 cache_write_tokens、cache_creation_tokens、cache_creation_tokens_5m/1h；[log_info_generate.go](https://github.com/QuantumNous/new-api/blob/main/service/log_info_generate.go)直接写出 cache_tokens。本适配明确采用这套消费日志序列化约定：省略的写入项表示该供应商日志未记录正数写入，而不是所有协议缺字段均为零。它是有来源的供应商已记账计量，不能声称原模型流补回了字段，亦不证明合聚部署与主分支逐字一致。该适配限于已配置的 `https://www.hejuapi.com/v1`、OpenAI Chat 和同一真实 HTTP 请求；不用于其他供应商、Responses 或未知模型协议。

网关优先保存实际 `x-oneapi-request-id`，将响应 ID、物理 attempt、逻辑请求保持区分。完整 live 流已返回实际总量但缺缓存分项时，后台使用已有加密凭据只发一次固定 HTTPS GET；禁重定向、15 秒和 2 MiB 上限。唯一 request_id、同 model_name、消费 type=2、创建时间与流的输入/输出总量都须匹配。读取数必须显式存在；写入总量和 TTL 的多个别名不得冲突或重复相加。明确的本地估算来源、非法/未知来源值、非法数量、超限、重复 ID、HTTP/网络失败及暂未入库均保留原始 unknown 和预占。没有把“首条请求”、90 小于缓存门槛、字段可选或供应商金额用作填零依据。

UsageRecord 新增可选 supplierUsage，固定 source/serialization、请求身份、实际日志时间、已记账数量、缺省写字段名单和证据哈希；rawUsage 保持原流。用量与价格消费者重新验证原流/日志总数及已知缓存数的一致性，分项费率、固定价格版本和严格验收守卫不变。新的网关迁移 v3 添加独立的不可变 platform_gateway_supplier_usage 表，v1/v2 SQL 和校验和保持；并发写入只采用第一份已校验凭证。原流凭证不覆盖，重启和并发对账复用同一份冻结计量，账本仍只扣一次。

“恢复网关结算”可以用当前仍匹配原完整 ModelRef 配置的同一渠道凭据重新只读查日志；配置或身份变化不借新渠道补旧账，不调用模型或执行工具。已冻结计量可脱离后续密钥/目录变化恢复。门户和桌面查询显示“供应商逐笔消费日志”来源、分项和原请求 ID，完整结果保留原流及供应商凭证。

旧只读 inspect CLI 仍 settlementEligible=false，它的输出不能经客户端提交为账本凭证。旧真实 Chat 的原流/响应来源和未知费用保持，不自动改写历史调用。修复后第二渠道的 live 工具往返及结算仍须实际运行；本地回环 HTTP、PostgreSQL、门户/桌面检查不替代真实供应商验收。

## 入口与配置

`pnpm build` 后注入平台测试数据库 `PLATFORM_DATABASE_URL`，通过 `pnpm migrate:platform` 显式执行迁移，随后 `pnpm dev:platform`。门户的“平台模型网关”和桌面“模型与渠道 → 平台模型网关”使用相同的受校验客户端。桌面网络操作在主进程通过已有受控 providers IPC 执行，预览没有此能力。

平台会话由已有邮箱/第三方账户 API 取得，只在表单/客户端内存中保留；当前 T011 桌面账户整合仍未完成，本任务不推进它。连接或身份切换清除视图，窗口关闭取消调用。输入会话不写本地文件或浏览器存储。服务器只接收本次模型所需消息/工具结果，不需要项目、源码、文档或记忆上传。

运营用当前目录配置地址、端点、鉴权、能力、输出上限和重试策略。服务端密钥 `PLATFORM_GATEWAY_KEY` 是注入的 32 字节密钥（64 个十六进制字符），不得放入 renderer、公开目录或提交仓库。运营认证调用 `POST /v1/admin/gateway/secrets` 保存指定 Provider 上游凭据，响应仅有 configured；没有凭据读取接口。数据库保存 AES-256-GCM 密文，AAD 为 Provider ID，密钥不在库里；密钥遗失、认证失败或旧明文凭据均拒绝调用。旧明文需运营明确重新配置，不自动覆盖或重置。

## 调用与预算

`POST /v1/gateway/invoke` 接收 providers/gateway/protocol 的版本 1 契约：完整 ModelRef、逻辑请求 ID、任务预算 ID/上限、币种、最大预占及端点消息。未知字段/未来版本拒绝。先校验当前账户、启用渠道、端点/配置版本、能力、凭据及请求，再执行准入；错误发生在首个 SSE 事件前时返回实际 HTTP 错误。

每账户事务锁与唯一 `(user_id,logical_id)` 防止并发重放。准入、限流、网关意图、审计、钱包与预算预占共享一个 PostgreSQL 事务和连接。没有“已预占但调用索引尚未提交”的窗口，池容量不足不会因跨连接事务互相等待。固定调用开始时已生效价格；目录更新不改变历史费用。

每账户/组合模型每分钟最多 60 请求，运营声明更低上限时取较小值；同时最多 4 个未超过期限的请求。Token 准入按输入 UTF-8 字节数加输出上限、乘允许 HTTP 尝试次数的保守额度预占，使用声明的每分钟限制，未声明时平台限制 400000。这是限流额度，不能当作实际 Token 用量。服务端输出上限取渠道参数、模型声明和 16384 的最小值；渠道未设置时为 1024。

钱包/固定任务预算由 T054 精确事务检查，模型声明的 request/day/month 运营预算也在准入时检查；日/月边界为 UTC，未决调用按最大预占占额度，已结算按实际费用占额度。预占是账户允许的费用上限，不能保证第三方供应商遵循输出/计价限制；实际费用超过预占保持有凭证的待核对，不自动提高预算或负扣余额。

备用渠道必须是用户在请求中明确提供的完整 `fallbackModel`，UI 展示其地址、模型与身份；只在主渠道不可用时选择该固定目标。配置版本过期拒绝并要求重新读取；调用已经发送后不自动转向其他渠道。accepted 事件在上游发送前展示实际目标、是否备用、价格 ID/来源、预占、输出上限和重试配置。

## 流式、取消和结算

响应为实际 SSE，事件有 schemaVersion、单调 sequence、原逻辑 ID、账本调用 ID、kind 和校验后载荷。复用适配器的 UTF-8/SSE/工具生命周期和凭据回显防护；工具只作为数据返回，不执行任意模型命令。完整 outcome 保留 OpenAI responseContext 或 Anthropic content，支持下一轮明确工具结果输入。两种协议的消息格式不会混用。

HTTP attempt 在 fetch 前提交发送意图，记录独立 attempt ID、状态、HTTP 状态、上游请求及响应 ID；不存完整请求、文本增量、工具结果、错误正文或上游密钥。只有明确 429 且尚无流式输出可按运营配置重试（0～5）；每次尝试有独立 ID。超时、5xx、取消、断流、协议异常和进程中断不盲目重放。仅响应连接关闭或请求确实中止才取消，正常请求体读完不取消。

SSE 消费者失联不阻止已获知用量的结算；背压超过 5 秒取消上游并保留待核对。客户端最多 2100 事件、100000 字符文本，复用 SSE 2 MiB 总量/256 Ki 字符单事件限制；超限保留原标识并查询服务器。实时输出 Token/速率是 T015 的 UTF-8 字节估算，明确显示 estimated；实际/缺失用量保留 Provider 原字段并用 T015 互斥类别归一化，不重复加缓存/推理。

只有完整校验终态、实际可归一化输入/输出及真实上游关联标识才能投递精确结算。优先使用实际 HTTP 请求 ID；兼容端点没有该请求头时，只能使用已完成响应自身的真实 ID。`UsageRecord.upstreamReference {schemaVersion:1,kind:http-request|response,id}` 明确来源，原 `upstreamRequestId` 保留为同值账单关联字段；两个字段不一致拒绝。HTTP attempt 的 `upstream_id` 仍保存原请求头（缺失保持 null），`response_id` 保存原响应 ID，不造请求头、不用客户端逻辑 ID/随机 ID 代替供应商标识。部分响应、未知终态不因收到一个响应 ID 就可结算。供应商重复/冲突 ID 仍被账本唯一约束拒绝，保留预占。

完整可信 UsageRecord 先写入不可变网关用量，再调用 T054 settle，原价格、用量、分项、金额和流水可追溯；即使关联标识不可用，也保留已收到的完整实际用量，费用继续待核对。JSON 规范化保证数据库 JSONB 重排不会破坏重放哈希。缺用量、缓存子类或任何真实上游关联标识时不填 0、不按免费处理。查询在身份校验后返回服务器已保存用量与类型化关联，现有门户/桌面结果与查询面板显示这些数据。

TTL 价格使用上游实际数量。若明确返回的某一 TTL 数量等于明确返回的全部缓存创建量，则全部创建量都可按该 TTL 计价，报价分项明确为 `cache-write-5m-all-created-tokens` 或 `cache-write-1h-all-created-tokens`；原始缺失字段保持缺失，不构造供应商未返回的 0。已知 TTL 未覆盖总量、数量矛盾、没有创建总量时仍未知；已知 TTL 超出总量也拒绝精确计价。这是对已返回数量的守恒核对，不是按缺省 TTL 猜价格。

上述 UsageRecord 扩展为可选、带 schemaVersion 的来源对象，新构建兼容旧记录；旧构建若不认识该字段会明确拒绝，消费者须随同一发布构建升级。契约、存储/worker、Provider/Agent、用量、价格、账本、API与门户/桌面统一编译并执行相关契约/集成回归；没有修改旧数据库迁移 SQL/checksum 或既有费用凭证。

## 读取与恢复

`GET /v1/gateway/calls?logicalRequestId=...` 按当前账户查询原请求；`GET /v1/gateway/calls/:attemptId` 仅允许本人或实时有效的运营角色。调用元数据和账本状态分别返回，账本为资金权威。通过已有账本 UI/receipts 接口展开完整价格与费用凭证。

`POST /v1/gateway/reconcile {schemaVersion:1,attemptId}` 使用服务器已经持久验证的用量；下述合聚适配还可只读取得同请求的供应商消费计量。不接受客户端自报 usage/金额。结算失败后重建服务或重复对账只结算一次，既不调用模型也不执行工具。没有可信用量且网关期限已过时把意图标记 reconciling；原预占保留，须通过供应商请求 ID 核验。取消、收到半份回复和 HTTP 401 等均采用保守预占策略；运营只有取得实际无费用依据后才能使用 T054 的审计释放。收到费用凭证不能通过释放抹去。

DB 不可用时保存最后已提交状态；禁止新逻辑 ID 盲重发。若在取得终态后、持久用量成功前数据库失效，该用量无法自动恢复，须查供应商原请求；不能假装远程服务与数据库天然原子。旧调用历史不自动清理，容量/归档由运维管理；本次没有实现完整生产保留策略、T056 用户门户或 T057 跨 Agent 预算统计。

## 验证与外部验收

`pnpm verify:task -- T055` 执行静态/类型/构建、原生 PostgreSQL 网关/账本及前置适配器契约、真实门户/Electron UI 和外部检查器。各轮保存在 `artifacts/evidence/T055/runs`，失败证据保留。`--strict-external` 在外部项不完整时退出 2，不用本地协议样本代表真实渠道。

2026-10-19 最新标准轮次 `2026-10-19T12-08-13.395Z` 已用现有 T024 运行时配置在 C 盘启动锁定的官方 Electron 44.7.0，门户与原生桌面各 3/3 组通过，实际 IPC/流式/取消/查询/恢复已有证据。测试记录真实 exe 哈希和窗口安全首选项：没有 no-sandbox，sandbox/contextIsolation/webSecurity 均 true、nodeIntegration=false。该运行时加载器和本机配置由已有 T024 工作提供，本次没有改动。直接绕过加载器执行 F 盘副本仍失败，历史失败保留；本地窗口通过不代表 Windows 安装/签名或三端发布验收通过。最新后台 84/84，本地结果 passed；真实渠道及继承外部项未通过，严格命令仍退出 2。

外部检查器 `node tooling/verify-gateway-external.mjs --strict` 使用用户明确配置的 `EVERYONECODE_GATEWAY_VERIFY_CONFIG` JSON 文件，也可用 `--config 文件路径` 指定。配置为两个不同端点的渠道对象，支持 OpenAI Chat、OpenAI Responses、Anthropic Messages：`endpointType/baseUrl/modelId/keyEnvironment/authentication/streamingToolsDeclared/price {verified,basis?,source,rules}`。`streamingToolsDeclared` 和 `price.verified` 必须明确为 true，输入/输出价格须为已核验来源的 USD 规则；未知价格和未声明能力在请求密钥/连接数据库/联网前拒绝。

按 PRD 4.16.2，平台按调用时有效的服务端 Provider/Model 价格结算。配置中的 `price.basis=platform-published` 明确是验收平台先发布的价格；兼容旧配置省略 basis 时，原先也执行相同的先发布流程。`supplier-invoice` 不能充当这个字段。官方参考规则可作为明确发布的平台定价，但不能据此宣称合聚实际扣费或现金成本相同。供应商成本差异和旧调用关联继续待核对，不再被误加为平台协议/结算验收的前置门槛。

每次实际调用必须同时证明：完整真实终态/live 用量、原调用和供应商关联、accepted 中的价格 ID/版本、账本固定价格、quote 的 server 来源与用量哈希一致、同币种精确金额等于已扣金额。成功渠道记录增加 `platformSettlement`（包含 supplierInvoiceVerified=false），汇总写明 pricingBasis/acceptanceScope。该核对不使用供应商页面的用量替代服务端原始用量。Responses 使用原始工具 ID、结果与不透明 reasoning/encrypted_content 上下文继续下一轮，不转成 Chat/Messages。

凭据从指定服务端环境变量读；文件不得含密钥。若只在以前聊天的当次进程使用过密钥，没有持久化时不能恢复成当前配置。`--stdin-key` 可在本地交互终端隐藏输入缺少的凭据，同名变量只询问一次；非 TTY 拒绝此模式，取消/EOF 恢复终端状态。密钥只保留在本次进程内存，不写配置、命令参数或环境变量，也不读取 CC Switch/其他客户端的凭据代用。当前平台定价入口：`node tooling/verify-gateway-external.mjs --config artifacts/evidence/T055/authorized-channels.platform-official.json --stdin-key --strict`。两个端点使用用户确认的同一个默认令牌，只提示一次；配置保留原地址、模型和鉴权，不修改供应商令牌。旧 draft 和 supplier-cost 待核对配置原样保留。价格 rate 结构见 contracts/catalog，按 `unitTokens` 和 `tiers` 输入已发布平台金额；缓存 TTL、附加费、倍率和舍入使用已有 `rules.billing`，缺失实际用量仍不补零。

检查器创建独立原生测试库，经平台会话和真实 HTTP/SSE 完成 echo 工具往返、实际用量、固定价格与结算核对；其中测试钱包入账不是支付行为。未配置时两个渠道均 not_run，真实异常或用量缺失使验收失败。前置真实模型记录、隐藏输入单元测试、协议费用样本都不能使本任务的两个真实渠道自动通过。

已保存一个渠道的真实成功证据后，可显式加 `--endpoint openai-responses` 或另一个已配置端点，仅探测所选渠道：

```powershell
node tooling/verify-gateway-external.mjs --config artifacts/evidence/T055/authorized-channels.platform-official.json --endpoint openai-responses --stdin-key --strict
```

完整配置仍须有两个不同端点且均通过价格/能力校验；未知、未配置、重复或缺值的选择在凭据输入和运行时启动前拒绝。只询问所选渠道的凭据，只安装其传输观察；未选渠道明确为 not_run，不自动导入先前证据。`selection.result=passed` 仅代表本轮所选渠道通过，单渠道轮次的总 `result` 仍为 incomplete，严格退出 2。完整任务必须另行核对两个渠道的实际成功证据及源码/价格/契约，不能把一条成功结果当作全部通过。

2026-10-19T12:58:38.125Z 真实轮次中，Messages 已完成工具往返与两笔平台结算（$0.00055795、$0.0005337），原始 live 用量、价格和回执保存在该目录。Responses HTTP 200 后缺创建事件；2026-10-20 以响应头中的同一 `x-oneapi-request-id` 精确查到合聚后台错误记录为 500/server overloaded。后台展示零用量/零费用不是可信用量凭证，原 reconciling 保持；未知 SSE 名称未持久化，也没有据此放宽创建/终态或宣称解析器已修复。单渠道新探测使用新标识，不重发该原未知逻辑请求。

后续 Responses 单渠道真实轮次 `2026-10-19T23-52-22.845Z` 仍 MISSING_CREATED/other；当前供应商 UI 未见其新返回 ID，不把前一轮过载原因套用到此轮。已另备 `authorized-channels.platform-chat.json --endpoint openai-chat`：相同合聚主机、gpt-6-luna、鉴权/凭据环境名和平台 rules，独立显式选 Chat，现有 CLI 按官方模型要求发送 reasoning_effort=none。原 Responses 配置/失败和未知费用保留；合聚的 Chat 真流/工具/用量/平台结算仍 not_run，不把官方支持或配置校验当作实际通过。T055 卡片允许两个实际成功的渠道；选择 Chat+Messages 须逐份核对真实成功证据，并继承 Responses 未通过的前置外部验证，不自动更改 T013 状态或发布条件。

后续 Chat 真实轮次 `2026-10-20T00-16-02.323Z` 已实际完成第一轮流和 echo 工具调用，收到 prompt_tokens=90、completion_tokens=43、total_tokens=133，但整个 prompt_tokens_details 未返回。当前官方分项平台费率下，缺 cached_tokens/cache_write_tokens 无法区分普通/缓存读/缓存写；账本正确保留 reconciling，验收未继续第二轮工具结果请求。以返回头同一 ID 精确查到合聚后台成功消费记录，但页面普通输入/费用不导入为流式用量或平台结算依据。

CLI 的 channel 记录及失败摘要现在增加只读 `billingDiagnostics`。它只用服务器已持久化的同请求 live/completed 用量和固定价格重算诊断，输出固定码、缺失字段、未知计费类别、实际总量与已知小计。此轮为 MISSING_BILLING_BREAKDOWN，缺 prompt_tokens_details.cached_tokens 与 prompt_tokens_details.cache_write_tokens；knownSubtotal=0.0000215 USD 仅为全部输出费用，exactTotalAvailable=false。缺少 reasoning 子类不是该输出费用的阻塞，因为价格计算一直使用包含推理的实际输出总量，子类不另加。

诊断既不补零、改变费率/分层/舍入或严格验收，也不写账本、自动重发模型、继续工具循环或释放预占；历史记录原字节保持。缺数据时下一步是供应商返回可核验的完整缓存计量或另一个明确授权且能提供分项的渠道，不是再次输入相同密钥重复调用。用户已经选择官方分项计价，本次不为验收改成全输入统一收费。已准备的脱敏供应商核对文本位于 artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/provider-usage-request.md，仅供审阅/转交，尚未发送。

2026-10-19 只读核对合聚已登录后台，看到当天两条邻近验收时间的 GPT K12/gpt-6-luna 消费记录（各 4472 输入、43 输出、扣费 $0.000474），未看到当天 Claude 记录。后台供应商 ID 未与本地 X-Client-Request-Id 关联，不能据此导入用量或结算旧调用。GPT K12 的普通/长上下文输出价和此前官方参考不同；充值折算价、账户额度价与现金支付成本不能混用。用户进一步确认两端点使用同一默认令牌，当前只读配置显示优先级 1 为 auto，不能猜定 Claude 内部实际路由或 503 根因。

旧 `artifacts/evidence/T055/authorized-channels.official.json` 保留原参考规则和 `price.verified=false`，作为供应商成本待核对记录，旧命令仍拒绝。新 `authorized-channels.platform-official.json` 单独标注平台已发布价格，采用用户此前选择且再次核验的官方文本规则，明确 supplierInvoiceVerified=false。两种用途不会被混写，历史价格/费用凭证不修改。平台结算验证可继续；供应商实际成本核账仍需要完整计价/舍入及精确请求关联。

每个验收轮次使用新的受控输入标记。第一轮返回合法工具后，才在本地生成执行回执并作为真实工具结果传回；第二轮必须输出该此前未知回执，不能靠抄初始提示过关。HTTP 503/超时/断流不自动重发，不自动换模型；前一轮未知调用保持原状态。修复后的新验收探测与旧调用重放分开，保存逻辑/物理 ID、HTTP 状态、响应来源、可信用量和结算证据，不删除失败轮次。

HTTP 200 不代表流式成功。OpenAI 适配器的 `error.payload.failureCode` 返回本地协议检查的固定代码，例如 `EXPECTED_SSE`、`INVALID_EVENT_JSON`、`MISSING_CREATED`、`SSE_TYPE_MISMATCH`、`STREAM_INCOMPLETE`；契约校验保留已定义的错误码。代码不拼接供应商正文、任意事件名/headers、JSON 解析器原始消息或凭据。SSE 容量/截断错误同样带固定代码，Messages 和共享网关客户端沿用该读取器。诊断信息不放宽终态、工具、用量或结算条件；旧 `UNKNOWN` 失败记录不能事后猜填具体根因。

Responses 的 `error` / `response.failed` 可在响应尚未创建时被识别为失败，不能先被 `MISSING_CREATED` 遮盖；仍返回 unknown、禁止执行工具/自动重试，不能据该失败标识结算。成功输出继续要求真实 `response.created`。这两类错误和缺少创建事件的诊断额外提供 `protocolEvent`：只接受固定的本地事件名白名单，其余显示 `other`，不原样回传任意事件名或错误正文。历史 `MISSING_CREATED` 未保留具体事件，不据新修复倒推为已确认上游错误。

验收 CLI 另写 `transport.json`，用于关联供应商后台成功记录和本地接收结果。该包装器只在隔离验收进程内安装，严格匹配配置中的两个 POST 地址；不安装到产品 API，也不保存请求正文、鉴权、响应正文、工具内容或任意错误消息。只观察实际适配器已经拉取的字节，不另发请求、tee、提前读取、补读尾部或重试；非 2xx 响应被适配器直接 cancel 时仍不读取正文。每次最多观察 8 个请求，各在内存保留最多 64 KiB 前缀，复用现有 SSE 读取器提取最多 12 帧的固定类型/结构、合法序号、响应状态及去已知凭据的受限 ID；内存原字节不序列化。`requestHeaders` 仅指返回响应中的允许请求 ID 头（request-id、x-request-id、x-oneapi-request-id、x-client-request-id），不是完整请求 headers，也不自动成为收费凭证。

传输记录的 `cancelled` 只表示本地读取器结束消费（也包括已读到成功终态后的正常退出），不表示供应商取消成功或免费；`invalid-or-truncated-prefix` 可由观察上限截断而来，不能据此判远程流断裂。传输记录不放宽工具/终态/可信 usage/账本条件，不导入为服务器收费记录；供应商后台成功仍需与同一实际请求的响应与用量关联。CLI 的失败摘要同时列出实际 HTTP 状态和固定错误码；原失败轮次保持原文件，不给历史流猜填首帧。

2026-10-14 的 `authorized-channels.official.json` 是历史准备记录，随后因实际成本差异暂停；当前平台复验使用上面的新文件。2026-10-19 再次核验 [GPT-6 Luna 官方价格](https://developers.openai.com/api/docs/models/gpt-6-luna)与 [Haiku 4.5 官方价格](https://platform.claude.com/docs/en/models/haiku-4-5/overview)。平台配置包含前者输入/输出/缓存读写及 >272000 输入的上下文档位，后者包含输入/输出/缓存读和 5m/1h 缓存写；12 位小数 half-up 是平台规则，不宣称是合聚舍入。缺少实际 TTL 分项时不推断成 0。配置准备和本地测试仍不表示真实模型或供应商账单已验收。

协议核对来源：[OpenAI Streaming](https://developers.openai.com/api/docs/guides/streaming-responses)、[Chat stream usage](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)（2026-10-14 实际读取；断流可能无末尾 usage）；Anthropic 继续使用 T014 已验证的版本化协议与支持边界。

### 供应商逐笔用量的只读检索

`node tooling/inspect-gateway-provider-usage.mjs --config artifacts/evidence/T055/authorized-channels.platform-chat.json --request-id <供应商请求ID> [--stdin-key]` 只检索现有请求，不发模型请求、启动测试库、修改价格或写账。它从已授权配置选择 Heju Chat 的同一令牌环境名，严格限定 HTTPS 主机/基址，固定向 `https://www.hejuapi.com/api/log/token` 发一次 GET；禁止跟随重定向，不把密钥放进 URL、文件或输出。缺令牌时 not_run/退出 2，隐藏输入复用既有受控读取器。返回流限 2 MiB/15 秒，无自动重试。

接口依据是合聚页面链接的 New API [官方日志说明](https://docs.newapi.pro/zh/docs/guide/feature-guide/user/log)及其路由/控制器：`/api/log/self` 使用账户认证并可按 request_id 筛选；`/api/log/token` 使用只读 API 令牌认证，返回该令牌最近至多 1000 条日志。2026-10-20 对合聚两个地址的浏览器只读访问分别实际返回“未提供 New-Api-User”和“未提供令牌”；这仅核对了认证入口，不代表已取得有效令牌下的完整返回样本或确认 fork 的所有字段契约。

检索器只保存唯一、同 request_id、同 model_name 且消费类型为 2 的记录中的白名单数字字段，保留原字段路径；重复 ID、错误/退款类型、模型冲突、非法数字或元数据拒绝，未在窗口内找到不等于从未调用。用户名、IP、消息、任意错误/计费表达式和其他记录不保存。数字为 0 时原样保留，缺失字段保持不存在；other 下的别名未经实际语义核对，不转换成 OpenAI 用量。输出始终 settlementEligible=false，不调用归一化器或价格计算，不生成可结算 UsageRecord；拿到真实返回后仍需核对同请求关联、分项含义及来源，再进入已有受控对账流程。

合聚 [余额与消耗 API](https://www.hejuapi.com/docs/quickstart/token-balance-api) 的 `/api/usage/token/` 返回累计计费额度，`/api/usage/account` 返回账户余额；两者都不用于反推某次调用的输入/输出/缓存 Token。实际 Chat 流中的 usage 由适配器原样保留；缓存分项在 [OpenAI streaming schema](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events) 中是可选字段，缺失不代表协议失败，也不能按零结算。T055 两渠道验收不要求命中缓存，只要求当前价格所需的可信计量足以精确结算。

2026-10-20 真实日志已返回同请求 90 输入、43 输出和 `other.cache_tokens=0`。后续核对 New API 源码发现诊断器 v1 未覆盖当前 `other.cache_write_tokens`、`other.cache_creation_tokens_5m/1h` 及 `other.input_tokens_total`，因此 v1 输出不能证明这些字段没有返回。诊断器现输出 inspectionVersion=2 和各固定候选字段的 fieldCoverage（present/absent/invalid），保留原候选路径并补齐源码实际字段；旧证据不回填。另仅保留 usage_billing_path 固定枚举和 local_count_tokens 布尔值作为来源提示，不复制任意 admin_info 或错误文本，也不自动据此结算。

New API [写入日志实现](https://github.com/QuantumNous/new-api/blob/main/service/text_quota.go)按条件记录缓存写入字段，而 [cache_tokens 日志生成](https://github.com/QuantumNous/new-api/blob/main/service/log_info_generate.go)及[计量路径标记](https://github.com/QuantumNous/new-api/blob/main/service/billing_usage.go)有各自语义。它们解释基础项目字段，不证明合聚部署版本/分支相同，不将日志字段默认值或省略条件变成原流实际计量。实际返回字段及来源仍须单独核对，价格、归一化器和账本守卫不因诊断扩展而放宽。

回退前备份平台数据库与服务端加密密钥、桌面 userData。保留 v1 原迁移/checksum，v2 additive 迁移拒绝未来/篡改历史，修复原 SQL 中 PostgreSQL 不支持的超长正则重复计数；若原调用有重复逻辑 ID，则迁移失败并保留库，先调查，不静默删记录。停止新调用后仅回退对应代码与 T055 状态字段，不降级或删除账本/历史数据，不覆盖用户后续修改。
