# Anthropic Messages 适配（T014）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

日期：2026-10-12。复用 T012 ProviderRepository、固定组合 ModelRef 和 Windows SecretVault；共享 T013 的字节级 SSE 解码器，Messages 内容与用量有独立 schema/解析器，不套用 Chat 或 Responses 规则。没有新依赖、数据库迁移或工具执行器。

## 请求及可视化入口

`pnpm dev:desktop` → 模型与渠道 → 保存 Anthropic Messages Provider、Base URL、系统凭据和模型的能力声明 → 选择 Provider / Model → Anthropic 实际调用。Base URL 包含 API 前缀（如 `https://api.anthropic.com/v1`），实际 POST `/messages`。后台按鉴权配置发送 x-api-key 或 Bearer，每种鉴权均发送 anthropic-version，缺省版本为 2023-06-01。模型名称/别名保持所选渠道标识。max_tokens 使用 maxOutputTokens，缺省请求预算为 1024，不表示模型的输出上限；reasoningEffort 明确拒绝，不能把 OpenAI 参数静默丢弃。

JSON 输入 schemaVersion=1，支持顶层 system 文本块、交替 user/assistant 消息、text/tool_use/tool_result 内容块、tools 的 input_schema 和 toolChoice 的 auto/any/none/tool。只支持文本和客户端工具；图像、服务端工具、thinking、assistant 预填等未支持内容明确拒绝。响应中的 text.citations 元数据可以保留；citations_delta 未适配则拒绝完整输出。工具只是数据，实际执行仍由 T016 和执行策略负责。共享 validateAnthropicRequest 在宿主应答开始前核对配置、能力与输入；拒绝时不发送、不创建远程尝试，界面保留草稿和具体校验原因。

返还工具结果时把完整 `outcome.content` 按顺序放回 assistant.content，紧接一个 user 消息，其中每个 tool_result 用 tool_use_id 对应先前调用 ID，全部工具结果放在普通文本之前。多个工具不得漏项、重复或替换 ID。只提供 tools 列表不会执行任何本地代码。

高级输入可显式使用 cache_control（ephemeral，ttl 为 5m/1h），至多四个断点，只有明确声明缓存 supported 才发送；只检查真实缓存属性，不扫描工具 Schema 中同名的普通字段。没有自动加断点或更换渠道。本请求能力清单使用 request-observation：完整流、完整工具、实际用量及缓存字段分别标 observed/unknown。字段存在（含明确 0）不证明命中缓存，也不会自动改写渠道的 user-declared 能力。

协议依据执行时打开的 [Messages 请求](https://platform.claude.com/docs/en/api/messages/create)、[工具结果](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)。输入范围及容量是本适配器的明确支持边界。

## 生命周期及用量

解析 message_start → 有序 content_block_start/delta/stop → message_delta → message_stop。文本和多个工具按内容块 index 保存；每个工具的 input_json_delta 拼成完整 JSON 对象，ID/名称必须匹配声明。只有完整生命周期、合法 stop_reason 与完整参数才交付 content/tools。EOF、损坏 UTF-8、块缺失/乱序、错误事件、参数损坏或未知停止原因返回 unknown，工具清空。max_tokens/pause_turn/refusal/model_context_window_exceeded 返回 incomplete，保留文本/用量且不交付工具。未知扩展事件有 diagnostic，不产生内容或终止状态；未知内容/delta 不假装支持。

保留 usage 原始扩展与每次快照；message_delta 的输出计数按累计值覆盖，不累加。ordinaryInput=input_tokens、cacheWrite=cache_creation_input_tokens、cacheRead=cache_read_input_tokens 是互不重叠的输入类别；三项都存在才计算 totalInput。TTL 写入分项是 cacheWrite 子集，不能重复相加。output 单独记录；任一缺失字段保持 unknown，缺缓存不能假设为零。实际归一化 UsageRecord、费用与统计归 T015。

依据 [Streaming Messages](https://platform.claude.com/docs/en/build-with-claude/streaming) 和 [缓存用量](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)。本地 HTTP/SSE 样本仅验证协议处理。

## 失败、持久化与恢复

每个逻辑请求、HTTP attempt、上游 request-id、响应 message.id 分别记录。HTTP429 明确拒绝且流未开始时，按 Provider retries 受控重试，等待可取消；408/5xx/529、SSE overload、断流、超时、取消和连接失败都不自动重做。鉴权、HTTP、连接、超时、取消和协议事件分别分类；错误正文不读取/保存，重定向不跟随。输入和输出含已知凭据则拒绝或脱敏，跨分片回显也不能拼入持久/UI输出。

AnthropicHost 沿用 T013 的写意图/恢复纪律：userData/providers/anthropic-calls/identityId/projectId（身份级为 identity）中保存固定模型、输入哈希、events/attempts/结果。发送及每个事件先写 pending、fsync、原子替换，文件与远程服务不是单一事务。同逻辑 ID/输入读取原记录，不重发；同 ID 不同输入拒绝。关闭/取消只 abort 原请求，其他窗口不能取消。崩溃后 running/sending 变 unknown，保留最后提交事件和 ID，用户先核对上游实际结果。密钥仅由宿主解密，不进入 renderer/输入日志。

界面显示目标、输入、进度、文本、缓存分项、能力观测、工具/内容/事件、取消和历史核对。草稿/活跃调用阻止配置与范围切换；IPC 丢失保留输入/原请求 ID，不自动创建新 ID 重发。未提交草稿在强制退出后不保证恢复。

容量：请求 200000 字符、100 消息/内容块、32 工具、system 20 块；文本/工具参数各 100000 字符；SSE 总 2 MiB，事件/行 256 Ki 字符；每请求 2000 事件/6 attempts；记录 1000000 字符，每范围100记录、界面最近20。超限或日志损坏/不可写时停止/拒绝，保留最后已提交记录、pending 和源码。备份整个 userData（SQLite/journal、secrets/providers、providers/calls 与 anthropic-calls）后核对；不删记录、用户项目或强行降级数据库。恢复资料不撤销远程消费。

## 验收入口与外部门槛

`pnpm verify:task -- T014` 运行静态/类型/生产构建、Anthropic/共享SSE/Provider/用量/Agent/网关相关契约与消费者，以及真实 Electron Anthropic、Provider、Agent 三套界面。每轮独立保存到 `artifacts/evidence/T014/runs`，记录源码冻结、前置报告和编译制品哈希；入口不覆盖旧轮次。完整产品回归由各自任务负责。`--strict-external` 在外部待验时退出2。

`node tooling/verify-anthropic-external.mjs --strict` 需要专用环境 EVERYONECODE_ANTHROPIC_BASE_URL/MODEL/KEY/TOOLS_SUPPORTED（后者=1），可选 AUTHENTICATION（api-key/bearer）、VERSION。必须注入已授权真实服务，后台凭据不要贴入仓库/报告。首轮要求 echo 回传随机参数，校验完整调用及实际用量后才生成 executionReceipt；通过原生 user.tool_result 返回，第二轮须读回这份首轮提示中不存在的回执。每轮逻辑ID/attempt独立，retries=0；不确定结果保留原记录，不重放。根目录 `anthropic-external.json` 保持消费者契约，详细调用/工具收据另存唯一 `calls` 子目录。缺环境写 not_run；字段缺失或往返失败写 failed，不能用 fixture 或复述提示替代。缓存字段为零如实记录，不声称产生缓存命中。

缓存创建的任一已知 TTL 分项不能大于 cache_creation_input_tokens；两个分项均已知时必须与总量相等。缺失的另一分项仍为 unknown，不反推为零。解析器在完整校验后才提交该次用量；无效更新保留上一份已验证用量/原始快照及部分文本，结果为 unknown、工具不可交付。桌面结果区直接显示错误分类和原请求核对提示。此约束按[官方缓存计数语义](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)推导；分项错误不冒充合法实际用量。

T014 真实端点尚未通过时只能 implemented；前置契约通过可 contractReady=true。完整继承上游外部待验项；Web/Android/iOS 同期首发及 T045/T066 全部前置 done 的门槛保持。
