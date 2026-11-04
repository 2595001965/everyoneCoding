import { array, enumeration, fail, integer, literal, object, optional, refine, text, union, type Infer } from './validation.js';
const bounded = (min: number, max: number) => refine(integer(min), (value, path) => { if (value > max) fail('INVALID_VALUE', path, 'Value exceeds supported limit'); });
export const providerUrlSchema = refine(text(1, 2000), (value, path) => {
  let url: URL; try { url = new URL(value); } catch { fail('INVALID_VALUE', path, '地址层：Base URL 无效'); }
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) fail('INVALID_VALUE', path, '地址层：禁止 URL 内凭据、查询、片段和非 HTTP 协议');
  if (url.protocol === 'http:' && !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) fail('INVALID_VALUE', path, '地址层：明文 HTTP 仅限本机 loopback');
});
export const providerSettingsSchema = object({ schemaVersion: literal(1), baseUrl: providerUrlSchema, authentication: enumeration(['none', 'bearer', 'api-key']),
  timeoutMs: bounded(100, 120000), retries: bounded(0, 5),
  parameters: object({ maxOutputTokens: optional(integer(1)), reasoningEffort: optional(enumeration(['none', 'minimal', 'low', 'medium', 'high', 'xhigh'])), anthropicVersion: optional(text(10, 10, /^\d{4}-\d{2}-\d{2}$/)) }) });
export type ProviderSettings = Infer<typeof providerSettingsSchema>;
export const modelCapabilitiesSchema = object({ streaming: enumeration(['unknown', 'supported', 'unavailable']), tools: enumeration(['unknown', 'supported', 'unavailable']),
  usage: enumeration(['unknown', 'supported', 'unavailable']), cache: enumeration(['unknown', 'supported', 'unavailable']), source: enumeration(['unknown', 'user-declared', 'verified-adapter']) });
export const unknownCapabilities = () => modelCapabilitiesSchema.parse({ streaming: 'unknown', tools: 'unknown', usage: 'unknown', cache: 'unknown', source: 'unknown' });
const limit = union(object({ status: literal('unknown'), reason: text(1, 500) }), object({ status: literal('declared'), value: integer(1) }));
export const modelSettingsSchema = object({ schemaVersion: literal(1), capabilities: modelCapabilitiesSchema, outputLimit: limit, requestsPerMinute: limit, tokensPerMinute: limit,
  budget: union(object({ status: literal('unknown'), reason: text(1, 500) }), object({ status: literal('declared'), amount: text(1, 30, /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/), currency: text(3, 3, /^[A-Z]{3}$/), period: enumeration(['request', 'day', 'month']) })) });
export type ModelSettings = Infer<typeof modelSettingsSchema>;
export const defaultModelSettings = () => modelSettingsSchema.parse({ schemaVersion: 1, capabilities: unknownCapabilities(), outputLimit: { status: 'unknown', reason: '未声明输出上限' },
  requestsPerMinute: { status: 'unknown', reason: '未声明请求限额' }, tokensPerMinute: { status: 'unknown', reason: '未声明 Token 限额' }, budget: { status: 'unknown', reason: '未设置预算；此元数据不代替账本或预算执行' } });
export const modelIdsSchema = array(text(1, 200), 200);
