# 合聚 Chat 用量分项核对文本

本文件只是待用户审阅/转交的脱敏文本，尚未提交工单或发送给供应商。不含令牌、账户身份、项目、消息正文或工具参数。

请核对下面这次真实流式调用的用量返回：

- Request ID：`202610200016521575885968268d9d67URiKBit`
- 本地时间：2026-10-20 08:16，Asia/Shanghai。
- 请求：`POST https://www.hejuapi.com/v1/chat/completions`，模型 `gpt-6-luna`，`stream_options.include_usage=true`，`reasoning_effort=none`。
- 响应已正常结束并返回一个工具调用。流中的 usage 只有 `prompt_tokens=90`、`completion_tokens=43`、`total_tokens=133`。
- 缺少 `prompt_tokens_details.cached_tokens` 与 `prompt_tokens_details.cache_write_tokens`，整个 `prompt_tokens_details` 未返回。

应用分别按普通输入、缓存读取、缓存写入的已发布费率计价；只有总输入量不能区分这三类。请确认此路由是否能原样返回这两个实际计数。数量若确实为零，请在上游 usage 中明确返回数值 0；客户端不会将缺失值当作 0。

如果兼容转换会丢弃分项，请说明可保留分项的明确接入配置，或提供按该请求 ID 查询完整、可信用量的官方接口/凭据权限要求。我们需要对应同一请求的真实计量，不能用客户端估算、邻近时间账单、价格倍率或新请求数据替代。

该调用当前在本地保持待核对，未精确扣款，也没有重发。供应商实际账户消费与本平台发布价格各自核算；本次重点是流中用量字段缺失，不要求两种账单金额相等。
