import { integer, jsonValue, type JsonValue } from '@everyonecode/contracts';
import { parseArguments, toolCallSchema, usageSchema, type OpenAIInput, type OpenAIUsage, type ToolCall } from './protocol.js';
export function record(value: unknown): Record<string, JsonValue> { const item = jsonValue.parse(value); if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Expected object'); return item; }
export function string(value: unknown, max = 100000): string { if (typeof value !== 'string' || value.length > max) throw new Error('Expected bounded string'); return value; }
function list(value: unknown, max = 100): JsonValue[] { if (!Array.isArray(value) || value.length > max) throw new Error('Expected bounded array'); return value; }
function id(value: unknown) { const result = string(value, 200); if (!result.length || /[\r\n\0]/.test(result)) throw new Error('Invalid ID'); return result; }
export function readUsage(value: unknown, endpoint: string): OpenAIUsage {
  if (value === undefined || value === null) return { status: 'unknown' };
  const raw = record(value); const chat = endpoint === 'openai-chat'; const input = raw[chat ? 'prompt_tokens' : 'input_tokens']; const output = raw[chat ? 'completion_tokens' : 'output_tokens'];
  const result: OpenAIUsage = { status: 'actual', raw };
  if (input != null) result.input = integer().parse(input); if (output != null) result.output = integer().parse(output); if (raw.total_tokens != null) result.total = integer().parse(raw.total_tokens);
  const details = raw[chat ? 'prompt_tokens_details' : 'input_tokens_details']; const outputDetails = raw[chat ? 'completion_tokens_details' : 'output_tokens_details'];
  if (details != null) { const detail = record(details); if (detail.cached_tokens != null) result.cacheRead = integer().parse(detail.cached_tokens); }
  if (outputDetails != null) { const detail = record(outputDetails); if (detail.reasoning_tokens != null) result.reasoning = integer().parse(detail.reasoning_tokens); }
  if (result.cacheRead !== undefined && result.input !== undefined && result.cacheRead > result.input || result.reasoning !== undefined && result.output !== undefined && result.reasoning > result.output) throw new Error('Invalid usage subsets');
  if (result.input === undefined && result.output === undefined) result.status = 'unknown';
  return usageSchema.parse(result);
}
type Emit = (kind: 'response' | 'text' | 'refusal' | 'tool-delta' | 'usage', payload: JsonValue) => Promise<void>;
export class OpenAIParser {
  text = ''; refusal = ''; responseId?: string; usage: OpenAIUsage = { status: 'unknown' }; terminal = false; incomplete = false;
  tools: ToolCall[] = []; responseContext: JsonValue[] = [];
  #chatTools = new Map<number, ToolCall>(); #finish?: string; #items = new Map<number, Record<string, JsonValue>>(); #parts = new Map<string, string>(); #argumentsDone = new Set<string>();
  #sequences = new Map<number, string>(); #lastSequence = -1; #created = false;
  constructor(readonly endpoint: 'openai-chat' | 'openai-responses', readonly input: OpenAIInput, readonly emit: Emit) {}
  async accept(source: string, event: string) {
    if (this.terminal) throw new Error('Event after terminal');
    if (source === '[DONE]') { if (this.endpoint !== 'openai-chat' || !this.#finish) throw new Error('Premature DONE'); const calls = [...this.#chatTools.entries()].sort((a, b) => a[0] - b[0]); if (calls.some(([index], order) => index !== order)) throw new Error('Missing tool index'); this.#completeTools(calls.map(([, call]) => call)); this.terminal = true; return; }
    const value = record(JSON.parse(source)); if (value.error) throw new Error('Upstream error event');
    if (this.endpoint === 'openai-chat') await this.#chat(value); else await this.#responses(value, event);
  }
  async #identity(value: unknown) { const next = id(value); if (this.responseId && next !== this.responseId) throw new Error('Response ID changed'); if (!this.responseId) { this.responseId = next; await this.emit('response', { responseId: next }); } }
  async #append(kind: 'text' | 'refusal', value: unknown) { const delta = string(value); if (kind === 'text') this.text += delta; else this.refusal += delta; if (this.text.length + this.refusal.length > 100000) throw new Error('Output limit'); if (delta) await this.emit(kind, { delta }); }
  #completeTools(calls: ToolCall[]) {
    if (this.incomplete) { this.tools = []; return; }
    if (calls.length && this.input.toolChoice === 'none') throw new Error('Undeclared tool capability');
    const ids = new Set<string>();
    for (const call of calls) { toolCallSchema.parse(call); parseArguments(call.arguments); if (!call.id || ids.has(call.id) || !this.input.tools.some(tool => tool.name === call.name)) throw new Error('Invalid tool identity'); ids.add(call.id); }
    this.tools = calls;
  }
  async #chat(value: Record<string, JsonValue>) {
    await this.#identity(value.id);
    if (value.usage != null) { const usage = readUsage(value.usage, this.endpoint); if (this.usage.raw && JSON.stringify(this.usage.raw) !== JSON.stringify(usage.raw)) throw new Error('Usage changed'); this.usage = usage; await this.emit('usage', jsonValue.parse(this.usage)); }
    for (const raw of list(value.choices, 1)) {
      const choice = record(raw); if (choice.index !== 0) throw new Error('Only one choice supported');
      const delta = record(choice.delta); if (this.#finish && Object.keys(delta).length) throw new Error('Delta after finish');
      if (delta.role != null && delta.role !== 'assistant' || delta.function_call != null || delta.audio != null) throw new Error('Unsupported Chat output');
      if (delta.content != null) await this.#append('text', delta.content); if (delta.refusal != null) await this.#append('refusal', delta.refusal);
      if (delta.tool_calls != null) for (const rawCall of list(delta.tool_calls, 32)) {
        const call = record(rawCall); const index = integer().parse(call.index); if (index > 31 || call.type != null && call.type !== 'function') throw new Error('Unsupported tool');
        const target = this.#chatTools.get(index) ?? { id: '', name: '', arguments: '' }; this.#chatTools.set(index, target);
        if (call.id != null) { const next = id(call.id); if (target.id && next !== target.id) throw new Error('Tool ID changed'); target.id = next; }
        if (call.function != null) { const fn = record(call.function); if (fn.name != null) target.name += string(fn.name, 64); if (fn.arguments != null) { const part = string(fn.arguments); target.arguments += part; await this.emit('tool-delta', { index, delta: part }); } }
        if (target.arguments.length > 100000 || target.name.length > 64) throw new Error('Tool limit');
      }
      if (choice.finish_reason != null) {
        if (this.#finish) throw new Error('Duplicate finish'); this.#finish = string(choice.finish_reason, 100);
        if (!['stop', 'tool_calls', 'length', 'content_filter'].includes(this.#finish)) throw new Error('Unsupported finish');
        this.incomplete = ['length', 'content_filter'].includes(this.#finish);
        if (!this.incomplete && (this.#finish === 'tool_calls') !== Boolean(this.#chatTools.size)) throw new Error('Tool finish mismatch');
      }
    }
  }
  async #responses(value: Record<string, JsonValue>, event: string) {
    const type = string(value.type, 200); if (event && event !== type) throw new Error('SSE type mismatch');
    if (value.sequence_number != null) { const sequence = integer().parse(value.sequence_number); const previous = this.#sequences.get(sequence); const encoded = JSON.stringify(value); if (previous) { if (previous !== encoded) throw new Error('Sequence conflict'); return; } if (sequence <= this.#lastSequence) throw new Error('Out of order sequence'); this.#lastSequence = sequence; this.#sequences.set(sequence, encoded); if (this.#sequences.size > 2000) throw new Error('Event limit'); }
    if (type === 'response.created') { if (this.#created) throw new Error('Duplicate created'); this.#created = true; await this.#identity(record(value.response).id); return; }
    if (!this.#created) throw new Error('Missing created');
    if (type === 'error' || type === 'response.failed') { if (value.response) { const response = record(value.response); await this.#identity(response.id); this.usage = readUsage(response.usage, this.endpoint); await this.emit('usage', jsonValue.parse(this.usage)); } throw new Error('Upstream failed'); }
    if (type === 'response.output_item.added') {
      const index = integer().parse(value.output_index); if (index > 99 || this.#items.has(index)) throw new Error('Invalid output index');
      const item = record(value.item); if (!['message', 'function_call', 'reasoning'].includes(string(item.type, 200))) throw new Error('Unsupported hosted output'); id(item.id);
      if (item.type === 'function_call') { id(item.call_id); string(item.name, 64); if (item.arguments !== '') throw new Error('Nonempty initial arguments'); }
      this.#items.set(index, item); return;
    }
    if (['response.output_text.delta', 'response.refusal.delta', 'response.output_text.done', 'response.refusal.done', 'response.function_call_arguments.delta', 'response.function_call_arguments.done'].includes(type)) {
      const index = integer().parse(value.output_index); const item = this.#items.get(index); if (!item || item.id !== value.item_id) throw new Error('Unmapped output');
      if (type.startsWith('response.function_call_arguments.')) {
        if (item.type !== 'function_call') throw new Error('Not function item'); const key = id(item.id);
        if (type.endsWith('.delta')) { if (this.#argumentsDone.has(key)) throw new Error('Arguments after done'); const delta = string(value.delta); item.arguments = string(item.arguments) + delta; if (string(item.arguments).length > 100000) throw new Error('Tool limit'); await this.emit('tool-delta', { index, delta }); }
        else { if (string(value.arguments) !== item.arguments) throw new Error('Arguments mismatch'); this.#argumentsDone.add(key); }
      } else {
        if (item.type !== 'message') throw new Error('Not message item'); const contentIndex = integer().parse(value.content_index); if (contentIndex > 99) throw new Error('Content limit'); const key = index + ':' + contentIndex; const previous = this.#parts.get(key) ?? '';
        if (type.endsWith('.delta')) { this.#parts.set(key, previous + string(value.delta)); await this.#append(type.startsWith('response.refusal.') ? 'refusal' : 'text', value.delta); }
        else if (string(type.startsWith('response.refusal.') ? value.refusal : value.text) !== previous) throw new Error('Text mismatch');
      } return;
    }
    if (type === 'response.output_item.done') { const index = integer().parse(value.output_index); const item = record(value.item); const previous = this.#items.get(index); if (!previous || previous.id !== item.id || previous.type !== item.type) throw new Error('Item mismatch'); if (item.type === 'function_call' && (item.arguments !== previous.arguments || item.name !== previous.name || item.call_id !== previous.call_id || !this.#argumentsDone.has(id(item.id)))) throw new Error('Tool not finalized'); return; }
    if (type === 'response.completed' || type === 'response.incomplete') {
      const response = record(value.response); await this.#identity(response.id);
      if (response.status !== (type === 'response.completed' ? 'completed' : 'incomplete')) throw new Error('Status mismatch');
      this.usage = readUsage(response.usage, this.endpoint); await this.emit('usage', jsonValue.parse(this.usage)); this.incomplete = type === 'response.incomplete';
      const output = list(response.output); const calls: ToolCall[] = []; let fullText = '', fullRefusal = '';
      for (const [index, raw] of output.entries()) {
        const item = record(raw); const prior = this.#items.get(index); if (!prior || prior.id !== item.id || prior.type !== item.type) throw new Error('Final item mismatch');
        if (item.type === 'function_call') { if (!this.incomplete && (!this.#argumentsDone.has(id(item.id)) || prior.arguments !== item.arguments || prior.name !== item.name || prior.call_id !== item.call_id)) throw new Error('Final tool mismatch'); calls.push({ id: id(item.call_id), name: string(item.name, 64), arguments: string(item.arguments) }); }
        if (item.type === 'message') for (const rawPart of list(item.content)) { const part = record(rawPart); if (part.type === 'output_text') fullText += string(part.text); else if (part.type === 'refusal') fullRefusal += string(part.refusal); else throw new Error('Unsupported content'); }
        if (item.type === 'reasoning' && item.encrypted_content != null) this.responseContext.push(item);
      }
      if (fullText !== this.text || fullRefusal !== this.refusal || output.length !== this.#items.size) throw new Error('Final content mismatch');
      this.#completeTools(calls); this.terminal = true; return;
    }
    if (!['response.in_progress', 'response.content_part.added', 'response.content_part.done', 'response.reasoning_summary_part.added', 'response.reasoning_summary_part.done', 'response.reasoning_summary_text.delta', 'response.reasoning_summary_text.done', 'response.reasoning_text.delta', 'response.reasoning_text.done'].includes(type)) throw new Error('Unsupported Responses event');
  }
}
