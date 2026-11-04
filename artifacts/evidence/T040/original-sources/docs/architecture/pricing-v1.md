# 价格来源与精确费用计算（T053）

桌面入口：`pnpm dev:desktop` → 模型与渠道 → 价格与费用核对。选择现有 Provider/Model 后，展开配置可保存自定义参考价格，或确认实际原厂身份后明确同步官网。已有调用通过“重新核对费用”从持久调用日志读取，不重发模型请求。逐项明细、原币种小计、未知原因、原厂文档摘要和版本均可展开。人工价格只向前生效；历史未知记录也保持原快照，后续录价不会偷偷重估历史。

运营入口：`pnpm dev:platform` → 官网价格同步与人工核验。使用已登录运营账户的访问凭据读取目录，选定组合模型，取得官方规则提案，核验原文/规则后追加价格版本。也可人工录入严格规则 JSON。发布通过 T052 的真实 PostgreSQL CAS、权限、审计和不可变价格历史；请求结果未知或版本冲突时保留草稿，先重新读取，不自动重放。

## 来源和计价状态

- 已有请求的 T052 `catalog.price` 固定快照优先，保留目录 URL、价格版本、币种和当次缓存到期时间。调用时缓存过期则总额待核对，展示固定规则的已知小计，不冒充最新价格。

服务端价格身份沿用 T052 的 `[providerId, modelId]`；请求端点/configVersion 是调用配置，不是第二个价格身份。调整调用配置后，原组合已生效价格仍可作为固定 pin 计价。本地人工价格和原厂映射则要求对应的调用配置版本，防止渠道路由修改后继续使用未经核验的原厂声明。
- 其他请求按调用开始时间、原有完整 ModelRef（渠道/模型/端点/配置版本）查找当时已生效的不可变本地价格；明确的本地规则优先于原厂参考价。原厂回退还要求当时已确认的绑定、相同原厂 ID/绑定版本和 24 小时内抓取的来源。兼容端点、别名、同名模型均不是身份确认依据。
- `calculated` 是实际 Token 按固定服务价格得出的未结算计价；`estimated` 是自定义/官网参考价。全部快照 `settlement=unsettled`。平台已结算金额和真实余额由 T054/T055 接入，当前明确显示未提供，未知 Token 或价格绝不作为 0 扣费。

实际厂商规则来源：[Anthropic 价格](https://platform.claude.com/docs/en/about-claude/pricing)、[缓存用量](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)、[官方文档索引](https://platform.claude.com/llms.txt)。同步器使用官方公开的 `https://platform.claude.com/llms-full.txt`，在有界流中仅提取 canonical URL 完全匹配的 Pricing 文档。页面入口的地域跳转不是价格正文，不能跟随或当成功；公开文档导出提供同一文档的可读取表示。

自动同步 v1 仅支持代码中明确列出的六个 Anthropic 标准全球文本模型；从真实表头/唯一行读取全部五个 USD/百万 Token 单价，不根据记忆或倍率生成“最新价”。不支持的模型、价格表/单位变化、未知服务档位/地域/速度均待人工核验；其他厂商由人工入口明确提供规则。同步不会调用模型、访问账户或扣费。TLS 使用 Node 捆绑及系统信任库，不关闭证书验证，不跟随重定向；15 秒超时，可取消。导出扫描上限 16 MB、提取文档 256 KiB，来源摘要对提取的完整 Pricing 文档计算，保存 canonical/export URL、抓取时间和 SHA256。

## 单一公开价格契约与数学

继续使用 `packages/contracts/src/catalog.ts` 的 PriceVersion/ModelRef；未新建第二套渠道或价格身份。v1 `rules.billing` 是可选且带 `schemaVersion=1` 的计费扩展，旧无扩展价格仍可读。服务端、目录缓存、Provider pin、调用日志、Agent、门户和桌面共同消费新 schema。旧客户端不认识扩展会严格拒绝，应同时升级兼容消费者，不静默丢字段。原账户/邮箱/目录 SQL 迁移及 checksum 未修改。

基础 `input/output/cacheRead/cacheWrite` 每项保留 unknown 或 `priced(unitTokens, mode=graduated, tiers)`。金额是最多 18 位整数/12 位小数的十进制文本。每项 Token 按自身数量分段累进，费用用 BigInt 约分有理数相加，全部分项相加后才按明确位数与 half-up/ceil/floor 舍入；逐行显示金额也有舍入，精确分子/分母可核对。

可选 billing 含：

- `rounding`：`decimalPlaces` 0～12 和 `mode`。
- `cacheWriteTtl`：`fiveMinutes/oneHour` 独立 priceRate。只依据原始 `cache_creation.ephemeral_5m_input_tokens/ephemeral_1h_input_tokens`，不把 TTL 和总创建量重复相加；缺期限或总量矛盾时未知。明确的总创建量 0 无需假造 TTL。
- `contextBands`：严格递增 `aboveInputTokens`；实际全部输入（包含缓存）严格超过阈值时，该档 `rates` 对整个请求计价，与类别内分段阶梯分开。档位 TTL 必须明确声明；总输入缺失则总额未知。
- `tokenMultiplier`、`requestFee`：明确倍率和每请求固定附加费。
- `extras`：具名 `name/unitQuantity/amount`，只计实际 `rawUsage.server_tool_use[name]` 数量，未声明非零收费项保持待核对。不把实际 output 中的 reasoning 子类再次加费。

人工 billing 示例（这是验收规则示例，不是厂商现价）：

```json
{
  "schemaVersion": 1,
  "rounding": { "decimalPlaces": 6, "mode": "half-up" },
  "tokenMultiplier": "1.1",
  "requestFee": "0.02",
  "extras": [{ "name": "web_search_requests", "unitQuantity": 1000, "amount": "10" }]
}
```

不同币种分别汇总，底层上游请求去重，未知总额另列数量。参考汇率换算只在用户明确输入 base/quote/rate/asOf/fetchedAt/source/version 后计算；时间必须可核对且 24 小时内。结果同时保留原金额、原币种和完整汇率来源，不能改写原费用或当成真实结算。

## 持久化、边界与恢复

后台 storage worker 在隔离 userData 的 `storage/pricing/<identityId>/<projectId或identity>/pricing-v1.json` 保存原厂绑定历史、价格版本与费用快照；身份/项目由窗口当前范围和 SQLite 验证。受控主进程从 OpenAI/Anthropic/Agent 真实调用日志生成用量，并将价格 pin 送入私有 `pricing.execute`。公共 renderer schema 不接受原始用量、已结算金额或私有 reconcile；用户预览没有产品 IPC。

同一 worker 的读写按范围排队，原生文件 fsync 后原子替换，人工修改带 CAS。目录或模型版本变化、并发编辑、JSON 损坏、容量/磁盘失败保留现存文件；不把损坏数据重置为空。历史第一次终态核对时固定；相同上游请求不重复保存。后续原用量变化会显示待核对问题，保持旧费用，不能覆盖历史。活动流不冻结为最终费用，失败/未知请求保留实际收到的用量和未知金额。

目前单文件 4 MB，并受通用 JSON 50000 项/深度校验和明示集合限额保护，超限明确失败而不截断历史。文件存储的一致性范围是一个桌面后台 worker；不声称与远程账本/其他系统存在原子事务。重启/读取不隐式同步官网或调用模型。回退先保存完整 userData/SQLite/调用日志/价格文件，比较 T053 原源码副本，只回退本次变更，不删除项目、不强降账户库。

复现：`pnpm install --frozen-lockfile`、`pnpm verify:task -- T053`。`--strict-external` 会因继承的未通过外部检查退出 2；本任务通过不代表三端首发或完整产品发布通过。
