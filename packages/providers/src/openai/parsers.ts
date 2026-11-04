import { integer, jsonValue, type JsonValue } from '@everyonecode/contracts';
import { parseArguments, toolCallSchema, usageSchema, type OpenAIInput, type OpenAIUsage, type ToolCall, type ResponseMessage } from './protocol.js';
import { StreamProtocolError } from './stream-error.js';
import { createHash } from 'node:crypto';
export function record(value: unknown): Record<string, JsonValue> { const item = jsonValue.parse(value); if (!item || typeof item !== 'object' || Array.isArray(item)) throw new StreamProtocolError('EXPECTED_OBJECT'); return item; }
export function string(value: unknown, max = 100000): string { if (typeof value !== 'string' || value.length > max) throw new StreamProtocolError('EXPECTED_BOUNDED_STRING'); return value; }
function list(value: unknown, max = 100): JsonValue[] { if (!Array.isArray(value) || value.length > max) throw new StreamProtocolError('EXPECTED_BOUNDED_ARRAY'); return value; }
function id(value: unknown) { const result = string(value, 200); if (!result.length || /[\r\n\0]/.test(result)) throw new StreamProtocolError('INVALID_ID'); return result; }
function phase(item: Record<string, JsonValue>) { const value = item.phase; if (value !== undefined && value !== null && value !== 'commentary' && value !== 'final_answer') throw new StreamProtocolError('UNKNOWN_MESSAGE_PHASE'); return value as ResponseMessage['phase']; }
function messageContent(item: Record<string, JsonValue>) { let text = '', refusal = ''; if (item.role !== 'assistant') throw new StreamProtocolError('INVALID_MESSAGE_ROLE'); phase(item); for (const raw of list(item.content)) { const part = record(raw); if (part.type === 'output_text') text += string(part.text); else if (part.type === 'refusal') refusal += string(part.refusal); else throw new StreamProtocolError('UNSUPPORTED_CONTENT'); } return { text, refusal }; }
export function readUsage(value: unknown, endpoint: string): OpenAIUsage {
  if (value === undefined || value === null) return { status: 'unknown' };
  const raw = record(value); const chat = endpoint === 'openai-chat'; const input = raw[chat ? 'prompt_tokens' : 'input_tokens']; const output = raw[chat ? 'completion_tokens' : 'output_tokens'];
  const result: OpenAIUsage = { status: 'actual', raw };
  if (input != null) result.input = integer().parse(input); if (output != null) result.output = integer().parse(output); if (raw.total_tokens != null) result.total = integer().parse(raw.total_tokens);
  const details = raw[chat ? 'prompt_tokens_details' : 'input_tokens_details']; const outputDetails = raw[chat ? 'completion_tokens_details' : 'output_tokens_details'];
  if (details != null) { const detail = record(details); if (detail.cached_tokens != null) result.cacheRead = integer().parse(detail.cached_tokens); }
  if (outputDetails != null) { const detail = record(outputDetails); if (detail.reasoning_tokens != null) result.reasoning = integer().parse(detail.reasoning_tokens); }
  if (result.cacheRead !== undefined && result.input !== undefined && result.cacheRead > result.input || result.reasoning !== undefined && result.output !== undefined && result.reasoning > result.output) throw new StreamProtocolError('INVALID_USAGE_SUBSETS');
  if (result.input === undefined && result.output === undefined) result.status = 'unknown';
  return usageSchema.parse(result);
}
type Emit = (kind: 'response' | 'text' | 'refusal' | 'tool-delta' | 'usage', payload: JsonValue) => Promise<void>;
export class OpenAIParser {
  text = ''; refusal = ''; responseId?: string; usage: OpenAIUsage = { status: 'unknown' }; terminal = false; incomplete = false;
  tools: ToolCall[] = []; responseContext: JsonValue[] = [];
  responseMessages?: ResponseMessage[]; finalText?: string;
  #chatTools = new Map<number, ToolCall>(); #finish?: string; #items = new Map<number, Record<string, JsonValue>>(); #parts = new Map<string, string>(); #argumentsDone = new Set<string>(); #toolsDone = new Map<string, Record<string, JsonValue>>();
  #sequences = new Map<number, string>(); #lastSequence = -1; #created = false; #metadataEvents = 0;
  #messagesDone = new Map<number, Record<string, JsonValue>>();
  constructor(readonly endpoint: 'openai-chat' | 'openai-responses', readonly input: OpenAIInput, readonly emit: Emit) {}
  async accept(source: string, event: string) {
    if (this.terminal) throw new StreamProtocolError('EVENT_AFTER_TERMINAL');
    if (source === '[DONE]') { if (this.endpoint !== 'openai-chat' || !this.#finish) throw new StreamProtocolError('PREMATURE_DONE'); const calls = [...this.#chatTools.entries()].sort((a, b) => a[0] - b[0]); if (calls.some(([index], order) => index !== order)) throw new StreamProtocolError('MISSING_TOOL_INDEX'); this.#completeTools(calls.map(([, call]) => call)); this.terminal = true; return; }
    let parsed: unknown;
    try { parsed = JSON.parse(source); } catch { throw new StreamProtocolError('INVALID_EVENT_JSON'); }
    const value = record(parsed); if (value.error) throw new StreamProtocolError('UPSTREAM_ERROR_EVENT', undefined, value.error);
    if (this.endpoint === 'openai-chat') await this.#chat(value); else await this.#responses(value, event);
  }
  async #identity(value: unknown) { const next = id(value); if (this.responseId && next !== this.responseId) throw new StreamProtocolError('RESPONSE_ID_CHANGED'); if (!this.responseId) { this.responseId = next; await this.emit('response', { responseId: next }); } }
  async #append(kind: 'text' | 'refusal', value: unknown) { const delta = string(value); if (kind === 'text') this.text += delta; else this.refusal += delta; if (this.text.length + this.refusal.length > 100000) throw new StreamProtocolError('OUTPUT_LIMIT'); if (delta) await this.emit(kind, { delta }); }
  #completeTools(calls: ToolCall[]) {
    if (this.incomplete) { this.tools = []; return; }
    if (calls.length && this.input.toolChoice === 'none') throw new StreamProtocolError('UNDECLARED_TOOL_CAPABILITY');
    const ids = new Set<string>();
    for (const call of calls) { toolCallSchema.parse(call); parseArguments(call.arguments); if (!call.id || ids.has(call.id) || !this.input.tools.some(tool => tool.name === call.name)) throw new StreamProtocolError('INVALID_TOOL_IDENTITY'); ids.add(call.id); }
    this.tools = calls;
  }
  async #chat(value: Record<string, JsonValue>) {
    await this.#identity(value.id);
    if (value.usage != null) { const usage = readUsage(value.usage, this.endpoint); if (this.usage.raw && JSON.stringify(this.usage.raw) !== JSON.stringify(usage.raw)) throw new StreamProtocolError('USAGE_CHANGED'); this.usage = usage; await this.emit('usage', jsonValue.parse(this.usage)); }
    for (const raw of list(value.choices, 1)) {
      const choice = record(raw); if (choice.index !== 0) throw new StreamProtocolError('ONLY_ONE_CHOICE_SUPPORTED');
      const delta = record(choice.delta); if (this.#finish && Object.keys(delta).length) throw new StreamProtocolError('DELTA_AFTER_FINISH');
      if (delta.role != null && delta.role !== 'assistant' || delta.function_call != null || delta.audio != null) throw new StreamProtocolError('UNSUPPORTED_CHAT_OUTPUT');
      if (delta.content != null) await this.#append('text', delta.content); if (delta.refusal != null) await this.#append('refusal', delta.refusal);
      if (delta.tool_calls != null) for (const rawCall of list(delta.tool_calls, 32)) {
        const call = record(rawCall); const index = integer().parse(call.index); if (index > 31 || call.type != null && call.type !== 'function') throw new StreamProtocolError('UNSUPPORTED_TOOL');
        const target = this.#chatTools.get(index) ?? { id: '', name: '', arguments: '' }; this.#chatTools.set(index, target);
        if (call.id != null) { const next = id(call.id); if (target.id && next !== target.id) throw new StreamProtocolError('TOOL_ID_CHANGED'); target.id = next; }
        if (call.function != null) { const fn = record(call.function); if (fn.name != null) target.name += string(fn.name, 64); if (fn.arguments != null) { const part = string(fn.arguments); target.arguments += part; await this.emit('tool-delta', { index, delta: part }); } }
        if (target.arguments.length > 100000 || target.name.length > 64) throw new StreamProtocolError('TOOL_LIMIT');
      }
      if (choice.finish_reason != null) {
        if (this.#finish) throw new StreamProtocolError('DUPLICATE_FINISH'); this.#finish = string(choice.finish_reason, 100);
        if (!['stop', 'tool_calls', 'length', 'content_filter'].includes(this.#finish)) throw new StreamProtocolError('UNSUPPORTED_FINISH');
        this.incomplete = ['length', 'content_filter'].includes(this.#finish);
        if (!this.incomplete && (this.#finish === 'tool_calls') !== Boolean(this.#chatTools.size)) throw new StreamProtocolError('TOOL_FINISH_MISMATCH');
      }
    }
  }
  async #responses(value: Record<string, JsonValue>, event: string) {
    const type = string(value.type, 200); if (event && event !== type) throw new StreamProtocolError('SSE_TYPE_MISMATCH');
    // OpenAI Codex SSE can precede response.created with these two sideband
    // events. Their account limits/headers are neither response lifecycle nor
    // billable usage. Ignore their payload and independent sequence entirely.
    // Sources: openai/codex codex-api/src/{rate_limits.rs,sse/responses.rs}.
    // The authorized relay also emits an independent websocket timing sideband.
    // Its timing/token estimates never establish completion, tools or usage;
    // only the ordinary response lifecycle below can do so. Observed wire proof:
    // docs/coding/reports/T013.md, 2026-10-26 current-scope continuation.
    if (type === 'codex.rate_limits' || type === 'codex.response.metadata' || type === 'responsesapi.websocket_timing') { if (++this.#metadataEvents > 32) throw new StreamProtocolError('SIDEBAND_EVENT_LIMIT'); return; }
    if (value.sequence_number != null) { const sequence = integer().parse(value.sequence_number); const previous = this.#sequences.get(sequence); const encoded = createHash('sha256').update(JSON.stringify(value)).digest('hex'); if (previous) { if (previous !== encoded) throw new StreamProtocolError('SEQUENCE_CONFLICT'); return; } if (sequence <= this.#lastSequence) throw new StreamProtocolError('OUT_OF_ORDER_SEQUENCE'); this.#lastSequence = sequence; this.#sequences.set(sequence, encoded); if (this.#sequences.size > 20000) throw new StreamProtocolError('EVENT_LIMIT'); }
    if (type === 'response.created') { if (this.#created) throw new StreamProtocolError('DUPLICATE_CREATED'); this.#created = true; await this.#identity(record(value.response).id); return; }
    // Error events can terminate a failed request before a response is created.
    // This never allows successful output to bypass the created lifecycle.
    if (type === 'error' || type === 'response.failed') { let detail: unknown = value; if (value.response) { const response = record(value.response); detail = response.error; await this.#identity(response.id); this.usage = readUsage(response.usage, this.endpoint); await this.emit('usage', jsonValue.parse(this.usage)); } throw new StreamProtocolError('UPSTREAM_FAILED', type, detail); }
    if (!this.#created) throw new StreamProtocolError('MISSING_CREATED', type);
    if (type === 'response.output_item.added') {
      const index = integer().parse(value.output_index); if (index > 99 || this.#items.has(index)) throw new StreamProtocolError('INVALID_OUTPUT_INDEX');
      const item = record(value.item); if (!['message', 'function_call', 'reasoning'].includes(string(item.type, 200))) throw new StreamProtocolError('UNSUPPORTED_HOSTED_OUTPUT'); id(item.id);
      if (item.type === 'function_call') { id(item.call_id); string(item.name, 64); if (item.arguments !== '') throw new StreamProtocolError('NONEMPTY_INITIAL_ARGUMENTS'); }
      if (item.type === 'message') { if (item.role !== 'assistant') throw new StreamProtocolError('INVALID_MESSAGE_ROLE'); phase(item); }
      this.#items.set(index, item); return;
    }
    if (['response.output_text.delta', 'response.refusal.delta', 'response.output_text.done', 'response.refusal.done', 'response.function_call_arguments.delta', 'response.function_call_arguments.done'].includes(type)) {
      const index = integer().parse(value.output_index); const item = this.#items.get(index); if (!item || item.id !== value.item_id) throw new StreamProtocolError('UNMAPPED_OUTPUT');
      if (type.startsWith('response.function_call_arguments.')) {
        if (item.type !== 'function_call') throw new StreamProtocolError('NOT_FUNCTION_ITEM'); const key = id(item.id);
        if (type.endsWith('.delta')) { if (this.#argumentsDone.has(key)) throw new StreamProtocolError('ARGUMENTS_AFTER_DONE'); const delta = string(value.delta); item.arguments = string(item.arguments) + delta; if (string(item.arguments).length > 100000) throw new StreamProtocolError('TOOL_LIMIT'); await this.emit('tool-delta', { index, delta }); }
        else { if (string(value.arguments) !== item.arguments) throw new StreamProtocolError('ARGUMENTS_MISMATCH'); this.#argumentsDone.add(key); }
      } else {
        if (item.type !== 'message') throw new StreamProtocolError('NOT_MESSAGE_ITEM'); const contentIndex = integer().parse(value.content_index); if (contentIndex > 99) throw new StreamProtocolError('CONTENT_LIMIT'); const key = index + ':' + contentIndex; const previous = this.#parts.get(key) ?? '';
        if (type.endsWith('.delta')) { this.#parts.set(key, previous + string(value.delta)); await this.#append(type.startsWith('response.refusal.') ? 'refusal' : 'text', value.delta); }
        else if (string(type.startsWith('response.refusal.') ? value.refusal : value.text) !== previous) throw new StreamProtocolError('TEXT_MISMATCH');
      } return;
    }
    if (type === 'response.output_item.done') {
      const index = integer().parse(value.output_index); const item = record(value.item); const previous = this.#items.get(index);
      if (!previous || previous.id !== item.id || previous.type !== item.type) throw new StreamProtocolError('ITEM_MISMATCH');
      if (item.type === 'function_call') {
        const key = id(item.id);
        if (this.#toolsDone.has(key)) throw new StreamProtocolError('DUPLICATE_TOOL_DONE');
        if (item.arguments !== previous.arguments || item.name !== previous.name || item.call_id !== previous.call_id || !this.#argumentsDone.has(key)) throw new StreamProtocolError('TOOL_NOT_FINALIZED');
        this.#toolsDone.set(key, item);
      }
      if (item.type === 'message') {
        if (this.#messagesDone.has(index)) throw new StreamProtocolError('DUPLICATE_MESSAGE_DONE');
        messageContent(item); if (phase(previous) !== undefined && phase(previous) !== phase(item)) throw new StreamProtocolError('MESSAGE_PHASE_CHANGED');
        this.#messagesDone.set(index, item);
      }
      return;
    }
    if (type === 'response.completed' || type === 'response.incomplete') {
      const response = record(value.response); await this.#identity(response.id);
      if (response.status !== (type === 'response.completed' ? 'completed' : 'incomplete')) throw new StreamProtocolError('STATUS_MISMATCH');
      this.usage = readUsage(response.usage, this.endpoint); await this.emit('usage', jsonValue.parse(this.usage)); this.incomplete = type === 'response.incomplete';
      const output = list(response.output); const calls: ToolCall[] = []; const messages: ResponseMessage[] = []; let fullText = '', fullRefusal = '';
      for (const [index, raw] of output.entries()) {
        const item = record(raw); const prior = this.#items.get(index); if (!prior || prior.id !== item.id || prior.type !== item.type) throw new StreamProtocolError('FINAL_ITEM_MISMATCH');
        if (item.type === 'function_call') {
          const done = this.#toolsDone.get(id(item.id));
          if (!this.incomplete && (!done || done.status != null && done.status !== 'completed' || item.status != null && item.status !== 'completed' || !this.#argumentsDone.has(id(item.id)) || prior.arguments !== item.arguments || prior.name !== item.name || prior.call_id !== item.call_id)) throw new StreamProtocolError('FINAL_TOOL_MISMATCH');
          calls.push({ id: id(item.call_id), name: string(item.name, 64), arguments: string(item.arguments) });
        }
        if (item.type === 'message') {
          const content = messageContent(item), done = this.#messagesDone.get(index);
          if (phase(prior) !== undefined && phase(prior) !== phase(item) || done && phase(done) !== phase(item)) throw new StreamProtocolError('MESSAGE_PHASE_CHANGED');
          if (!this.incomplete && (!done || done.status !== 'completed' || item.status !== 'completed') || done && JSON.stringify(done.content) !== JSON.stringify(item.content)) throw new StreamProtocolError('FINAL_MESSAGE_MISMATCH');
          const messagePhase = phase(item); fullText += content.text; fullRefusal += content.refusal; messages.push({ id: id(item.id), text: content.text, ...(messagePhase !== undefined ? { phase: messagePhase } : {}) });
        }
        if (item.type === 'reasoning' && item.encrypted_content != null) this.responseContext.push(item);
      }
      if (fullText !== this.text || fullRefusal !== this.refusal || output.length !== this.#items.size) throw new StreamProtocolError('FINAL_CONTENT_MISMATCH');
      this.#completeTools(calls); this.responseMessages = messages;
      if (!this.incomplete && !this.refusal && messages.some(message => message.phase != null)) this.finalText = messages.filter(message => message.phase === 'final_answer').map(message => message.text).join('');
      this.terminal = true; return;
    }
    if (!['response.in_progress', 'response.metadata', 'response.content_part.added', 'response.content_part.done', 'response.reasoning_summary_part.added', 'response.reasoning_summary_part.done', 'response.reasoning_summary_text.delta', 'response.reasoning_summary_text.done', 'response.reasoning_text.delta', 'response.reasoning_text.done'].includes(type)) throw new StreamProtocolError('UNSUPPORTED_RESPONSES_EVENT');
  }
}
