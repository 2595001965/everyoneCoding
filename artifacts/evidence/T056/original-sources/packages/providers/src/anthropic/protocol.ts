import { array, boolean, commandSchema, enumeration, fail, integer, jsonValue, literal, modelRefSchema, object, optional, refine, stableIdSchema, text, timestampSchema, union, usageContextSchema, usageAccountingSchema, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { createStableId } from '@everyonecode/domain';
import { catalogPinSchema } from '@everyonecode/contracts';
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
const name = text(1, 64, /^[a-zA-Z0-9_-]+$/);
const cache = object({ type: literal('ephemeral'), ttl: optional(enumeration(['5m', '1h'])) });
export const textBlockSchema = object({ type: literal('text'), text: text(0, 100000), cache_control: optional(cache), citations: optional(union(array(jsonValue, 100), literal(null))) });
export const toolUseSchema = object({ type: literal('tool_use'), id: text(1, 200), name, input: refine(jsonValue, (v, p) => { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_VALUE', p, 'tool_use.input 必须是 JSON 对象'); }) });
const toolResult = object({ type: literal('tool_result'), tool_use_id: text(1, 200), content: text(0, 100000), is_error: optional(boolean), cache_control: optional(cache) });
const toolSchema = object({ name, description: text(0, 2000), input_schema: refine(jsonValue, (v, p) => { if (!v || typeof v !== 'object' || Array.isArray(v) || v.type !== 'object') fail('INVALID_VALUE', p, 'input_schema 必须是 object JSON Schema'); }), cache_control: optional(cache) });
export const contentBlockSchema = union(textBlockSchema, toolUseSchema);
export const inputSchema = refine(object({ schemaVersion: literal(1), system: optional(array(textBlockSchema, 20)),
  messages: array(union(object({ role: literal('user'), content: array(union(textBlockSchema, toolResult), 100) }), object({ role: literal('assistant'), content: array(contentBlockSchema, 100) })), 100),
  tools: array(toolSchema, 32), toolChoice: union(object({ type: enumeration(['auto', 'any', 'none']) }), object({ type: literal('tool'), name })) }), (input, path) => {
  if (!input.messages.length || input.messages[0]?.role !== 'user' || input.messages.at(-1)?.role !== 'user') fail('CONFLICT', path, '消息须以 user 开始并以 user 结束；不支持 assistant 预填');
  const declared = new Set(input.tools.map(t => t.name)); if (declared.size !== input.tools.length) fail('CONFLICT', path, '工具名称重复');
  if (!input.tools.length && input.toolChoice.type !== 'none' || input.toolChoice.type === 'tool' && !declared.has(input.toolChoice.name)) fail('CONFLICT', path, 'toolChoice 与工具声明不匹配');
  let cacheCount = (input.system ?? []).filter(b => b.cache_control).length + input.tools.filter(t => t.cache_control).length;
  const seen = new Set<string>(); let pending = new Set<string>();
  for (const [index, message] of input.messages.entries()) {
    if (!message.content.length || index && message.role === input.messages[index - 1]?.role) fail('CONFLICT', path, '消息须交替且内容非空');
    if (message.role === 'assistant') {
      if (pending.size) fail('CONFLICT', path, '须先返回全部工具结果');
      for (const block of message.content) if (block.type === 'tool_use') { if (seen.has(block.id) || !declared.has(block.name)) fail('CONFLICT', path, '工具 ID 重复或名称未声明'); seen.add(block.id); pending.add(block.id); }
    } else {
      let textSeen = false; const next = new Set(pending);
      for (const block of message.content) {
        if (block.type === 'tool_result') { if (textSeen || !next.delete(block.tool_use_id)) fail('CONFLICT', path, 'tool_result 须在 user 文本之前且关联唯一调用'); }
        else textSeen = true;
      }
      if (next.size) fail('CONFLICT', path, '此 user 消息缺少工具结果'); pending = next;
    }
    cacheCount += message.content.filter(b => 'cache_control' in b && b.cache_control).length;
  }
  if (pending.size || cacheCount > 4) fail('CONFLICT', path, '工具结果未完成或缓存断点超过 4 个');
  if (JSON.stringify(input).length > 200000) fail('LIMIT_EXCEEDED', path, '请求超过 200000 字符');
});
export type AnthropicInput = Infer<typeof inputSchema>;
export type ContentBlock = Mutable<Infer<typeof contentBlockSchema>>;
export const usageSchema = object({ status: enumeration(['actual', 'unknown']), raw: optional(jsonValue), ordinaryInput: optional(integer()), cacheRead: optional(integer()), cacheWrite: optional(integer()), cacheWrite5m: optional(integer()), cacheWrite1h: optional(integer()), output: optional(integer()), totalInput: optional(integer()) });
export type AnthropicUsage = Mutable<Infer<typeof usageSchema>>;
export const eventSchema = object({ sequence: integer(1), logicalRequestId: stableIdSchema, attemptId: stableIdSchema, timestamp: timestampSchema,
  kind: enumeration(['attempt', 'response', 'block-start', 'text', 'tool-delta', 'block-stop', 'usage', 'complete', 'error', 'retry', 'diagnostic']), payload: jsonValue });
export type AnthropicEvent = Infer<typeof eventSchema>;
export const attemptSchema = object({ id: stableIdSchema, startedAt: timestampSchema, state: enumeration(['sending', 'rejected', 'completed', 'unknown']), httpStatus: optional(integer(100)), upstreamRequestId: optional(text(1, 200)), responseId: optional(text(1, 200)), usage: usageSchema });
export type AnthropicAttempt = Mutable<Infer<typeof attemptSchema>>;
const observation = enumeration(['observed', 'unknown']);
export const outcomeSchema = object({ state: enumeration(['completed', 'failed', 'cancelled', 'unknown', 'incomplete']), text: text(0, 100000), content: array(contentBlockSchema, 100), tools: array(toolUseSchema, 32), usage: usageSchema, stopReason: optional(text(1, 100)),
  capabilities: object({ source: literal('request-observation'), streaming: observation, tools: observation, usage: observation, cacheFields: observation }), reason: text(1, 1000) });
export type AnthropicOutcome = Infer<typeof outcomeSchema>;
export const recordSchema = object({ schemaVersion: literal(1), logicalRequestId: stableIdSchema, scope: scopeSchema, model: modelRefSchema, catalog: optional(catalogPinSchema), inputHash: text(64, 64, /^[a-f0-9]+$/),
  createdAt: timestampSchema, updatedAt: timestampSchema, state: enumeration(['running', 'completed', 'failed', 'cancelled', 'unknown', 'incomplete']), address: text(1, 2000), attempts: array(attemptSchema, 6), events: array(eventSchema, 2000), outcome: optional(outcomeSchema), message: text(1, 1000), recovered: boolean, usageContext: optional(usageContextSchema) });
export type AnthropicRecord = Mutable<Infer<typeof recordSchema>>;
export const anthropicRequestSchema = union(object({ action: literal('anthropic-start'), logicalRequestId: stableIdSchema, model: modelRefSchema, input: inputSchema, accounting: optional(usageAccountingSchema) }), object({ action: literal('anthropic-read'), logicalRequestId: optional(stableIdSchema) }), object({ action: literal('anthropic-cancel'), logicalRequestId: stableIdSchema }));
export const anthropicViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, records: array(recordSchema, 20) });
export function anthropicCommand(scope: Infer<typeof scopeSchema>, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'providers.execute', ...scope, issuedAt: new Date().toISOString(), payload: anthropicRequestSchema.parse(payload) }); }
