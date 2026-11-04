import { array, boolean, commandSchema, enumeration, fail, integer, jsonValue, literal, modelRefSchema, object, optional, refine, stableIdSchema, text, timestampSchema, union, usageContextSchema, usageAccountingSchema, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { createStableId } from '@everyonecode/domain';
import { catalogPinSchema } from '@everyonecode/contracts';
const name = text(1, 64, /^[a-zA-Z0-9_-]+$/);
export type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export const toolCallSchema = object({ id: text(1, 200), name, arguments: text(0, 100000) });
const messageSchema = union(
  object({ role: enumeration(['system', 'user']), content: text(1, 100000) }),
  object({ role: literal('assistant'), content: text(0, 100000), toolCalls: optional(array(toolCallSchema, 32)) }),
  object({ role: literal('tool'), callId: text(1, 200), content: text(0, 100000) })
);
export const inputSchema = refine(object({ schemaVersion: literal(1), messages: array(messageSchema, 100),
  tools: array(object({ name, description: text(0, 2000), parameters: jsonValue }), 32),
  toolChoice: enumeration(['auto', 'required', 'none']), responseContext: optional(array(jsonValue, 100)) }), (input, path) => {
  if (!input.messages.length || new Set(input.tools.map(t => t.name)).size !== input.tools.length) fail('CONFLICT', path, '消息为空或工具名称重复');
  if (!input.tools.length && input.toolChoice !== 'none') fail('CONFLICT', path, '无工具时须选择 none');
  for (const tool of input.tools) { if (!tool.parameters || typeof tool.parameters !== 'object' || Array.isArray(tool.parameters) || tool.parameters.type !== 'object') fail('INVALID_VALUE', path, '工具参数须为 object JSON Schema'); }
  const seen = new Set<string>(); const pending = new Set<string>();
  for (const message of input.messages) {
    if (message.role === 'tool') { if (!pending.delete(message.callId)) fail('CONFLICT', path, '工具结果没有对应调用或重复'); }
    else {
      if (pending.size) fail('CONFLICT', path, '先补齐上一轮全部工具结果');
      if (message.role === 'assistant') for (const call of message.toolCalls ?? []) { if (seen.has(call.id)) fail('CONFLICT', path, '工具调用 ID 重复'); seen.add(call.id); pending.add(call.id); parseArguments(call.arguments); }
    }
  }
  if (pending.size) fail('CONFLICT', path, '尚有未返回结果的工具调用');
  if (JSON.stringify(input).length > 200000) fail('LIMIT_EXCEEDED', path, '请求超过 200000 字符');
  // Opaque reasoning items from a completed Responses call may be carried back.
  for (const item of input.responseContext ?? []) { if (!item || typeof item !== 'object' || Array.isArray(item) || item.type !== 'reasoning' || typeof item.id !== 'string' || typeof item.encrypted_content !== 'string') fail('UNSUPPORTED_FEATURE', path, 'responseContext 仅接受完整 reasoning/encrypted_content 项'); }
  if (input.responseContext?.length && !input.messages.some(message => message.role === 'assistant')) fail('CONFLICT', path, 'reasoning 上下文须关联上一轮 assistant 消息');
});
export function parseArguments(value: string) {
  let parsed: unknown; try { parsed = JSON.parse(value); } catch { fail('INVALID_JSON', '$.arguments', '工具参数不是完整 JSON'); }
  const result = jsonValue.parse(parsed); if (!result || typeof result !== 'object' || Array.isArray(result)) fail('INVALID_VALUE', '$.arguments', '工具参数须为对象'); return result;
}
export type OpenAIInput = Infer<typeof inputSchema>;
export type ToolCall = Mutable<Infer<typeof toolCallSchema>>;
export const usageSchema = object({ status: enumeration(['actual', 'unknown']), raw: optional(jsonValue), input: optional(integer()), output: optional(integer()), total: optional(integer()), cacheRead: optional(integer()), reasoning: optional(integer()) });
export type OpenAIUsage = Mutable<Infer<typeof usageSchema>>;
export const eventSchema = object({ sequence: integer(1), logicalRequestId: stableIdSchema, attemptId: stableIdSchema, timestamp: timestampSchema,
  kind: enumeration(['attempt', 'response', 'text', 'refusal', 'tool-delta', 'usage', 'complete', 'error', 'retry']), payload: jsonValue });
export type OpenAIEvent = Infer<typeof eventSchema>;
export const attemptSchema = object({ id: stableIdSchema, startedAt: timestampSchema, state: enumeration(['sending', 'rejected', 'completed', 'unknown']),
  httpStatus: optional(integer(100)), upstreamRequestId: optional(text(1, 200)), responseId: optional(text(1, 200)), usage: usageSchema });
export type OpenAIAttempt = Mutable<Infer<typeof attemptSchema>>;
export const outcomeSchema = object({ state: enumeration(['completed', 'failed', 'cancelled', 'unknown', 'incomplete']), text: text(0, 100000), refusal: text(0, 100000),
  tools: array(toolCallSchema, 32), responseContext: array(jsonValue, 100), usage: usageSchema, reason: text(1, 1000) });
export type OpenAIOutcome = Infer<typeof outcomeSchema>;
export const recordSchema = object({ schemaVersion: literal(1), logicalRequestId: stableIdSchema, scope: scopeSchema, model: modelRefSchema, catalog: optional(catalogPinSchema), inputHash: text(64, 64, /^[a-f0-9]+$/),
  createdAt: timestampSchema, updatedAt: timestampSchema, state: enumeration(['running', 'completed', 'failed', 'cancelled', 'unknown', 'incomplete']),
  address: text(1, 2000), attempts: array(attemptSchema, 6), events: array(eventSchema, 2000), outcome: optional(outcomeSchema), message: text(1, 1000), recovered: boolean, usageContext: optional(usageContextSchema) });
export type OpenAIRecord = Mutable<Infer<typeof recordSchema>>;
export const openAIRequestSchema = union(
  object({ action: literal('openai-start'), logicalRequestId: stableIdSchema, model: modelRefSchema, input: inputSchema, accounting: optional(usageAccountingSchema) }),
  object({ action: literal('openai-read'), logicalRequestId: optional(stableIdSchema) }),
  object({ action: literal('openai-cancel'), logicalRequestId: stableIdSchema })
);
export const openAIViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, records: array(recordSchema, 20) });
export function openAICommand(scope: Infer<typeof scopeSchema>, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'providers.execute', ...scope, issuedAt: new Date().toISOString(), payload: openAIRequestSchema.parse(payload) }); }
