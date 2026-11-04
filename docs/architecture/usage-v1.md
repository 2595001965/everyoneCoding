# 用量归一化与实时指标 v1

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

T015；2026-10-12。实现见 packages/usage；可视化入口为 `pnpm dev:desktop` → 模型与渠道 → 实际模型调用的“实时用量指标”和“用量汇总”。只读取实际调用和传入的上下文，不能由记忆存在推测缓存命中。

## 原始来源与分类

沿用唯一 UsageRecord、ModelRef、StorageScope、逻辑请求和 attempt UUID。新增可选 usageInfo.schemaVersion=1；旧 JSON 保留原状可读，新记录的 normalized.input/output 分别是普通输入和扣除已知推理后的输出，inclusive 总量在 usageInfo.totalInput/totalOutput 中。旧无 usageInfo 记录不能假定遵守此口径。UsageRecord 允许身份级或项目级范围；身份级真实诊断调用也持久化，所有查询仍验证范围。

| 协议 | 输入分类 | 输出分类 | 去重来源 |
| --- | --- | --- | --- |
| OpenAI Chat | prompt_tokens 减 cached_tokens 和明确返回的 cache_write_tokens；缓存读写单列 | completion_tokens 减 reasoning_tokens；推理另列 | identity + Provider + endpoint + 上游请求 ID；缺上游 ID 时 attempt |
| OpenAI Responses | input_tokens 减 cached_tokens 和明确返回的 cache_write_tokens | output_tokens 减 reasoning_tokens | 同上；响应 ID 不充当 HTTP 请求 ID |
| Anthropic Messages | input_tokens、cache_read_input_tokens、cache_creation_input_tokens 三项独立；相加才是全部输入 | 原生 output_tokens；当前适配器不支持 thinking 拆分，推理显示未知，不能再加到输出 | 同上；message_delta 是累计更新，最终 attempt 快照替代早先快照 |

不把缺失 cache_write_tokens、cache 或 reasoning 字段补成零。总输入已知而分类缺失时，显示输入总量和未知分类。TTL 项是 Anthropic cacheWrite 子集，不能额外加入总量。保留扩展 rawUsage；子类越界、TTL/总量矛盾给出问题，缓存率不可计算。总消耗只使用全部输入 + 全部输出，不把缓存/推理再加一遍。原始数据没有安全字段保障时仓储可拒绝保存，不丢弃原调用日志或伪造安全成功。

官方来源在本次实际打开核对：[OpenAI 缓存](https://developers.openai.com/api/docs/guides/prompt-caching)、[Chat 流式字段](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events)、[OpenAI 推理](https://developers.openai.com/api/docs/guides/reasoning)、[Anthropic 缓存](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)。仅保存产品归纳和链接；协议样本不是远程模型验收。

## 流式观测与上下文

输入估算使用实际校验后输入 JSON 的 UTF-8 字节数/4向上取整，包含此入口提供的 system/messages/tools/工具结果；输出估算使用收到的文本/拒绝/工具参数增量。均明确标 estimated，非模型分词器；没有读取其他文档、记忆或附件。加密 reasoning 上下文不能直接估算。收到 authoritative usage 后由实际总量替代估算；缺 usage 时保留估算及未知分类，不宣称零消耗。

首可见输出延迟使用 attempt 开始到首个输出事件的观测时间，含本地持久记录开销；分片到达时间近似 Token 时间，不能观测隐藏推理的首 Token。平均可见速率以首/末可见输出事件间隔和最终互斥普通输出量校准，隐藏推理不加入分子；缺少推理拆分字段时保留可见输出估算。单 Token、一个分片、时钟倒退或时间不足显示不可计算。当前速率按最近一秒增量估算，无新输出时为观察到的零速率；终止后不显示仍在输出。

上下文快照固定本次 model.contextLimit 和实际预留输出参数，预算 = 上限 - 预留。OpenAI 未配置预留或未知上限则占比未知，Anthropic 沿用实际 max_tokens（缺省1024）。上限/输入估算来源不会因用量实际化而变成权威。比例不夹到100%，超预算保持可见。会话累计消耗和这一次请求的上下文占用分别列示。

## 会话与恢复

start 可选 accounting(sessionId,parentSessionId,agentId)。未提供时每次诊断逻辑请求为独立会话；没有提前实现 T016 Agent 会话执行。父关系必须一致且无环。会话汇总从底层请求选择后聚合；全局不加入父汇总行。origin=historical 的公共 UsageRecord 默认排除实际消耗；此任务只验证消费契约，没有伪造五类导入器。费用/价格未知，余额不提供。

主进程只允许 renderer 发 usage-read；它从现有两类宿主读取完整的范围日志，不接受 renderer 上传“真实用量”。私有 usage-reconcile 经原存储 worker 的 UsageRepository 使用现有 SQLite CAS 和不可变历史保存 attempt 投影。日志是重建依据，读回不重发 HTTP。同一文件的主进程读取和原子写入共用队列，避免 Windows EPERM；文件、SQLite、HTTP不是单一事务。SQLite失败保留原日志，可重新读取重建。较旧 sourceSequence/observedAt 和 sending 快照不能覆盖已知终态；记录不变则不追加版本。

每个宿主当前范围最多100调用/每调用6 attempt（原约束）。投影最多1200条，LocalStore.scan上限2000；通用 JSON 深度/50000项和1百万字符保护仍执行，超限拒绝，不能返回截断总量。当前 UI读取受限于这些容量，不代表大规模统计验收。已有归档或同 attempt/模型/逻辑请求碰撞须先核对；不无提示覆盖。

## 验证与边界

`pnpm verify:task -- T015` 执行实际静态/类型/全套后台/构建、用量 UI及 Provider/存储/工作台/契约/工程消费者。`--strict-external` 会在继承外部未通过时退出2。本地三项任务卡验收可以通过；真实 Chat/Responses/Anthropic 用量、四种登录、原生移动、macOS Runner、账本及发布仍由原任务完成，T045/T066 all_done 不改变。

恢复先保留完整 userData（providers、storage、secrets），在兼容版本重新核对原请求 ID，不盲重试模型或删除记录。IPC/存储断连显示错误和旧结果未经重新核对。撤销实现仅移除本任务新包/面板/必要集成和任务索引三个字段，保留原始日志、SQLite与前序证据；回退旧客户端前另存新字段，旧严格schema不会自动丢弃新字段。
