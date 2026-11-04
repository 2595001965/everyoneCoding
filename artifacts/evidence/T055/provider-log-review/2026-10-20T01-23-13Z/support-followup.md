谢谢，已通过 GET /api/log/token 查询同一条消费记录：

Request ID：202610200016521575885968268d9d67URiKBit
请求：/v1/chat/completions，gpt-6-luna。
接口原字段：prompt_tokens=90、completion_tokens=43、other.cache_tokens=0。
other.cache_write_tokens、other.cache_creation_tokens、other.cache_creation_tokens_5m/1h 均未返回，usage_billing_path/local_count_tokens 来源标记也未返回。

请确认此路由省略缓存写入字段时，含义是数量为 0、不适用，还是该接口无法提供？如为 0 或不适用，请提供接口约定；也请说明 cache_tokens=0 是本次上游实际计量，还是日志默认值。如需其他逐笔用量接口，请提供路径或文档。

我们不要求请求命中缓存，只按接口实值计量，不从首条请求、账单金额或倍率推算 Token。谢谢。
