# Responses 消息相位与结构化输出

日期：2026-10-26；范围：windows-web-android-v1 / 1.0.0。此契约修复 T038 中进度前言与完整 JSON 被拼接后无法解析的问题，也适用于共享 Workflow、API、调试和记忆分类消费者。原失败记录保持在 `artifacts/evidence/windows-web-android-v1/runs/2026-10-26T10-08-32-328Z-implementation.model/model-receipt.json`，不修改模型输出补成通过。

官方依据为 [Reasoning models 的 phase 参数](https://developers.openai.com/api/docs/guides/reasoning?api-mode=chat#phase-parameter)和 [Create a model response](https://developers.openai.com/api/reference/resources/responses/methods/create)。assistant 输出消息可带 `commentary`、`final_answer` 或 null；手动重放历史须保留原相位，user 消息不带 phase。

## 输出契约

`outcome.text` 仍按实际输出顺序保留所有文本；refusal、原始用量、事件、工具与 encrypted reasoning 各自保留。新增可选 `responseMessages` 保存原 message ID、文本与原 phase；旧记录不要求补字段。完成的消息与终止响应须逐项核对身份、内容、状态及相位，未知相位、已确定相位变化、缺 message done 或未完成的消息不产生可采纳完成结果。

仅完整、无 refusal 且含明确相位的 Responses 输出产生可选 `finalText`，它严格等于所有 `final_answer` 消息的文本按顺序拼接。只有 commentary 时为明确空字符串。结构化消费者使用 `finalText ?? text`；不能用 `||` 将空最终答案退回进度文本，不能用正则去掉前缀或截取 JSON。全部相位均缺省或 null 时沿用原完整文本行为；未知相位值不会被视为缺省。

结果协议同时验证原消息文本之和等于完整 `text`，消息 ID 唯一，`finalText` 与原相位选择完全一致；未完成或拒绝结果不能声明 `finalText`。生产 Host 已通过原协议读取调用记录后再选择最终文本，原完整输出仍在 Provider 调用记录中。拒绝、非完整和未授权工具继续使结构化任务失败，不采纳内容。

## Agent 历史与容量

Agent 将 Responses 的各原消息分别保存，保留 `responseMessageId`／`phase`／完整内容；后续 Responses 请求逐条回传原 assistant phase 与内容。工具调用及工具结果保持成对和独立身份，多工具结果仍全部返回后才发下一轮。只有进度且没有工具或最终答案时，Agent 不把它当作任务完成。

新增相位只允许在 assistant 消息中出现；user／tool 上的 phase 被拒绝，Chat 路径不会静默丢弃 Responses 相位。冻结 Provider／Model 规则保持。

在保存拆分消息、排队工具前，计算已有消息、新消息、全部待产生工具结果和下一次请求固定前缀的容量。超过100条立即以已持久调用和实际用量失败，原工具零执行，不截断历史、不删除消息换空间。取消、refusal、incomplete、重复工具 ID 和未知调用结果各自保持原守卫。

Encrypted reasoning 内容仍逐字保存和回传；计数与来源 usage 保守上界继续使用[已有预算契约](responses-context-budget-v1.md)，不把未知计为0，不删密文换取下一回合。新增字段也纳入凭据回显检查及磁盘／UI遮盖；相位不提供任何工具执行授权。

## 验证边界

`openai-phase.test.mjs`、`agent-responses-phase.test.mjs`、`structured-host-phase.test.mjs`覆盖本机真实 HTTP/SSE、SQLite／文件工具、Host、容量、加密续轮、取消和拒绝，模型内容明确是协议夹具。完整旧 Provider／Agent／预算／流／记忆回归另存冻结收据。真实 T038、受影响 Workflow／API／调试／skill 和最终构建按当前消费者指纹重新验收；本契约和本机协议通过本身不等于真实模型通过或实际发布。


2026-10-26真实原流补证：[离线回放](../../artifacts/evidence/current/responses-phase-real-wire/2026-10-26T13-22-02-589Z/replay.json)对原SSE字节与SHA复核不变，正确保留commentary及完整raw、选择原final_answer JSON和实际usage，网络调用0。这不代替新的真实T038完整闭环。
