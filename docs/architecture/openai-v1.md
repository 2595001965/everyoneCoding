# OpenAI 两类端点与请求恢复（T013）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

2026-10-12；沿用 T004/T012、ADR-0001 和统一 ModelRef/StableId/Command。代码在 providers/src/openai，协议从 @everyonecode/providers/openai/protocol 导出；浏览器只加载 schema，不加载 fetch/文件/系统凭据模块。没有新数据库迁移、第三方库、Agent 或工具执行器。

## 调用与声明

`streamOpenAI(snapshot, input, credential, { logicalRequestId, signal, onAttempt, onEvent })` 是可信后台 API。snapshot 是 T012 pin/resolve 的完整配置，凭据只能由后台安全仓储解密。桌面主进程通过现有 providers IPC 调用，继续验证窗口、frame、URL、载荷和当前身份/项目。配置版本变化拒绝旧选择；每个请求使用读回时的固定快照。

只接受明确 supported 的流式模式；tools 未声明支持时拒绝携带工具，usage 未声明支持时 Chat 不发送 include_usage。unknown 不触发探测，目录成功不推断生成能力，端点按组合 ModelRef 单独选择。每轮观测结果不会把手工能力声明写成 verified-adapter。Responses 没有 usage 请求开关；实际收到的原始字段仍保留。

输入包括 schemaVersion=1、messages、tools、toolChoice。消息支持 system/user 文本、assistant 的 content/toolCalls 和 tool 的 callId/content；历史工具结果必须逐项配对，重复/未完成调用拒绝。工具参数定义为 object JSON Schema；返回参数必须为完整 JSON 对象、已声明工具且 ID 唯一。T013 验证结构与关联；调用方还须按具体工具的参数 schema 和执行策略校验，不能把任意参数直接执行。

Chat 请求使用 messages、嵌套 function tools、max_completion_tokens、reasoning_effort；Responses 使用 input/function_call/function_call_output、扁平工具定义、max_output_tokens、reasoning.effort、store=false。Responses reasoning/encrypted_content 可作为不执行的 responseContext 带回，Chat 拒绝这种上下文；opaque 上下文不解密/不解释。只支持文本、拒绝内容和 function tools；音频、图像、自定义/托管工具和其他输出明确拒绝，未将它们声明为已支持。

依据实际打开的 [Chat 流式事件](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events)、[Responses 流式事件](https://developers.openai.com/api/reference/resources/responses/streaming-events)、[工具调用指南](https://developers.openai.com/api/docs/guides/function-calling)、[Responses 创建协议](https://developers.openai.com/api/reference/resources/responses/methods/create)。查询日期 2026-10-12。官方协议是格式依据，本地样本不是上游模型验收。

## 流、用量与重试

SSE 按增量 UTF-8 严格解码，支持 LF/CRLF/CR、多行 data、注释；坏 UTF-8、事件截断、错误事件、缺终止、工具 ID/参数变化或最终内容不一致均拒绝完整结果。Chat 要有合法 finish_reason 和 [DONE]；Responses 要有 created、对应输出映射、final arguments 和 completed/incomplete。Responses 带 sequence_number 的相同重放去重，冲突/逆序拒绝；未带序号的兼容渠道不能声称具备事件去重。工具只在完整 completed 后出现在 outcome.tools；增量是不可执行资料。length/content_filter/incomplete 保留文本与用量，工具清空。

每轮使用一个逻辑请求 ID，每次 HTTP 尝试另建 StableId attempt，并发送 X-Client-Request-Id。x-request-id 与响应对象 id 分开记录，均可 unknown。原始 usage 保留 input/prompt、output/completion、total、cached_tokens 和 reasoning_tokens 及扩展字段；缺字段不补零。缓存读取是输入子集，推理是输出子集，不能额外相加。T015 负责共享 UsageRecord、归一化与统计；此处不编造费用、Token 速率或余额。

只在尚未开始流、明确 HTTP 429 限流拒绝时按配置 0～5 次重试。各 attempt 独立保存 unknown 用量；退避 0～30 秒并可取消。HTTP 408/5xx 可能发生在网关已转发请求之后，保存 unknown，不自动重试。不跟随重定向、不在 DNS/TLS/连接失败、超时、断流或工具参数收到后自动重试，不执行工具。非成功 HTTP 的 JSON 正文仅在内存受限读取 8KiB/1秒，持久化封闭 code/type 及允许的 HTTP 状态，正文不保存；其他内容直接取消。已知凭据回显拒绝，输出和持久记录脱敏。超时沿用 T012 的 100～120000ms，每次 attempt 独立计时，包含读取与事件持久化时间。

## 桌面、日志与恢复

入口：`pnpm dev:desktop` → 模型与渠道 → 读取目录 → 保存 Provider/系统凭据和模型的端点、流式声明 → 选择 Provider / Model → OpenAI 实际调用。高级 JSON 可提供工具定义和明确结果；这里只有数据往返，Agent 执行归 T016。UI 显示目标、输入、进度、输出、用量、工具/事件、取消、错误与核对入口；请求及输入草稿阻止范围切换/配置写入。未提交输入草稿在进程强制退出后不保证恢复。

主进程 `OpenAIHost` 在 userData/providers/calls/identityId/projectId（身份级为 identity）保存记录。输入保存 SHA256，不将全量项目或全部资料发送/写入此日志；记录包括固定 ModelRef/地址、逻辑 ID、attempt/HTTP/上游/响应 ID、事件、部分输出/用量与最终结果。文件系统日志和远程调用不是一个事务。请求初始记录、每次发送意图和收到事件均先写 pending、fsync、原子 rename 后才继续；写入串行，不由 renderer 指定路径。

重复 start 的同逻辑 ID/输入哈希读回原记录，不重新请求；不同输入同 ID 拒绝。IPC 应答丢失先按原 ID 核对；不自动换 ID 重做。取消/关闭只 abort 自己的请求句柄，不声称上游停止计费。强制中断后的 running 在读取时变 unknown、attempt sending→unknown，保留 ID/最后成功提交事件，等待人工核对；没有自动恢复远程调用。日志损坏/权限/容量失败保留原文件，拒绝读取/写入或停止调用，不删除/覆盖用户库和源项目。文件最后 pending 可能比已提交 JSON 更新，手工核对前先备份整个目录；不把未提交 pending 当作成功。

容量：请求 200000 字符/100 消息，最多32工具，输出/单个参数100000字符；SSE总2MiB/单事件与行256Ki字符；事件2000、attempt6；每记录1000000字符、每范围100记录，最近20份可在界面读取。超限拒绝/unknown并保留最后已提交状态。记录没有自动删除策略；保留数据后由运维在关闭应用时迁移完整 userData，不递归删除用户资料。

## 实际验证

`pnpm verify:task -- T013 [--strict-external]` 执行静态、类型、构建、OpenAI/Provider/用量/Agent/网关相关契约和消费者、OpenAI/模型/Agent真实桌面回归。每轮写入独立 `artifacts/evidence/T013/runs/`，保存验证输入冻结摘要、退出码、前置报告哈希和制品摘要；`current-verification.json` 仅指向该轮，旧证据不覆盖。未完成外验时严格模式退出2。

外部入口 `node tooling/verify-openai-external.mjs --strict`：两类端点各需要专用环境 `EVERYONECODE_OPENAI_CHAT_BASE_URL/MODEL/KEY/TOOLS_SUPPORTED` 与 `EVERYONECODE_OPENAI_RESPONSES_BASE_URL/MODEL/KEY/TOOLS_SUPPORTED`（TOOLS_SUPPORTED=1）；地址/模型/后台密钥须为已授权真实服务。先校验模型返回的 echo 参数，再本地生成初始提示中不存在的随机 executionReceipt，通过真实工具结果回传，第二轮必须返回该回执且无工具，单纯复述初始提示不能通过。每轮/逻辑请求独立保存，不自动重试未知结果；缺环境写 not_run，严格模式退出2。详细记录在唯一子目录，既有消费者仍读取指定证据根的 `openai-external.json` 摘要。不将 loopback协议样本、目录诊断或配置存在当作外部通过。

2026-10-26 工具结束校验：Responses 的 function_call 必须收到 arguments.done、唯一 output_item.done 与一致的 completed 输出；done/final 中显式非 completed 状态、重复 done、缺少 done、结束后参数变化均不得交付工具，结果 unknown 并保留原请求。字段缺失仍沿用兼容协议，不推断显式 incomplete 已完成。顶层 response.incomplete 保留文本/实际用量，工具仍清空。桌面直接显示安全错误分类/代码、原请求核对与恢复提示。依据重新核对的[官方流式事件](https://developers.openai.com/api/reference/resources/responses/streaming-events)及[工具调用指南](https://developers.openai.com/api/docs/guides/function-calling)；不是全新真实模型通过声明。

Web/Android/iOS 同期首发、全部继承外部项与 T045/T066 all_done 保持。T013 缺真实两端点时只能 implemented，contractReady 由本地真实消费者/契约验证判定。
