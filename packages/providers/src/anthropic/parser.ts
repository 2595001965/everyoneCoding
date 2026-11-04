import { jsonValue, type JsonValue } from '@everyonecode/contracts';
import { contentBlockSchema, toolUseSchema, usageSchema, type AnthropicEvent, type AnthropicInput, type AnthropicUsage, type ContentBlock } from './protocol.js';
function obj(v: unknown): Record<string, JsonValue> { const value = jsonValue.parse(v); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected JSON object'); return value; }
function count(v: JsonValue | undefined) { if (v === undefined) return undefined; if (!Number.isSafeInteger(v) || typeof v !== 'number' || v < 0) throw new Error('Invalid usage count'); return v; }
export class AnthropicParser {
  text = ''; content: ContentBlock[] = []; usage: AnthropicUsage = { status: 'unknown' }; responseId?: string; stopReason?: string; terminal = false; incomplete = false;
  #started = false; #delta = false; #open: { index: number; block: ContentBlock; arguments: string; hasDelta: boolean } | undefined; #ids = new Set<string>(); #raw: Record<string, JsonValue> = {}; #snapshots: JsonValue[] = [];
  constructor(readonly input: AnthropicInput, readonly emit: (kind: AnthropicEvent['kind'], payload: JsonValue) => Promise<void>) { for (const m of input.messages) if (m.role === 'assistant') for (const b of m.content) if (b.type === 'tool_use') this.#ids.add(b.id); }
  get tools() { return this.content.filter((block): block is Extract<ContentBlock, { type: 'tool_use' }> => block.type === 'tool_use'); }
  async #usage(value: JsonValue | undefined) {
    if (value === undefined || value === null) return;
    const update = obj(value);
    // message_delta usage counters are cumulative, including input and cache
    // counters. Keep the latest validated totals, never sum event snapshots.
    // https://platform.claude.com/docs/en/build-with-claude/streaming
    for (const key of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']) if (key in update) { count(update[key]); if (typeof this.#raw[key] === 'number' && Number(update[key]) < Number(this.#raw[key])) throw new Error('Inconsistent cumulative usage'); }
    const raw = { ...this.#raw, ...update }, snapshots = [...this.#snapshots, update];
    const ordinaryInput = count(raw.input_tokens), cacheRead = count(raw.cache_read_input_tokens), cacheWrite = count(raw.cache_creation_input_tokens), output = count(raw.output_tokens);
    const ttl = raw.cache_creation === undefined || raw.cache_creation === null ? {} : obj(raw.cache_creation);
    const cacheWrite5m = count(ttl.ephemeral_5m_input_tokens), cacheWrite1h = count(ttl.ephemeral_1h_input_tokens);
    const priorTTL = this.#raw.cache_creation === undefined || this.#raw.cache_creation === null ? {} : obj(this.#raw.cache_creation);
    for (const [key, value] of Object.entries(ttl)) if (['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens'].includes(key) && typeof priorTTL[key] === 'number' && typeof value === 'number' && value < Number(priorTTL[key])) throw new Error('Inconsistent cumulative cache TTL usage');
    if (cacheWrite !== undefined && (cacheWrite5m !== undefined && cacheWrite5m > cacheWrite || cacheWrite1h !== undefined && cacheWrite1h > cacheWrite)) throw new Error('Cache TTL subset exceeds total');
    if (cacheWrite !== undefined && cacheWrite5m !== undefined && cacheWrite1h !== undefined && cacheWrite5m + cacheWrite1h !== cacheWrite) throw new Error('Cache TTL subtotal mismatch');
    const known = { ordinaryInput, cacheRead, cacheWrite, output, cacheWrite5m, cacheWrite1h };
    const totalInput = ordinaryInput !== undefined && cacheRead !== undefined && cacheWrite !== undefined ? ordinaryInput + cacheRead + cacheWrite : undefined;
    const usage = usageSchema.parse({ status: Object.values(known).some(v => v !== undefined) ? 'actual' : 'unknown', raw: { ...raw, snapshots }, ...Object.fromEntries(Object.entries({ ...known, totalInput }).filter(([, v]) => v !== undefined)) });
    this.#raw = raw; this.#snapshots = snapshots; this.usage = usage;
    await this.emit('usage', this.usage);
  }
  async accept(source: string, event: string) {
    const value = obj(JSON.parse(source)); const type = value.type;
    if (typeof type !== 'string' || event !== type || this.terminal) throw new Error('Invalid SSE event type/lifecycle');
    if (type === 'ping') return;
    if (type === 'error') { const error = obj(value.error); const category = typeof error.type === 'string' && /^[a-z_]{1,100}$/.test(error.type) ? error.type : 'upstream-error'; await this.emit('error', { category, remoteResult: 'unknown', automaticRetry: false }); throw new Error('Upstream SSE error'); }
    if (type === 'message_start') {
      if (this.#started) throw new Error('Duplicate message_start'); const message = obj(value.message);
      if (typeof message.id !== 'string' || !message.id.length || message.id.length > 200 || message.role !== 'assistant' || message.type !== 'message' || !Array.isArray(message.content) || message.content.length || message.stop_reason != null) throw new Error('Invalid message_start');
      this.#started = true; this.responseId = message.id; await this.emit('response', { responseId: message.id, model: message.model ?? 'unknown' }); await this.#usage(message.usage); return;
    }
    if (!this.#started) throw new Error('Missing message_start');
    if (type === 'content_block_start') {
      if (this.#open || this.#delta || value.index !== this.content.length || this.content.length >= 100) throw new Error('Invalid block order');
      const block = contentBlockSchema.parse(value.content_block);
      if (block.type === 'tool_use') { if (this.#ids.has(block.id) || !this.input.tools.some(t => t.name === block.name) || this.input.toolChoice.type === 'none' || this.input.toolChoice.type === 'tool' && this.input.toolChoice.name !== block.name) throw new Error('Unexpected tool'); this.#ids.add(block.id); }
      this.#open = { index: this.content.length, block, arguments: '', hasDelta: false };
      await this.emit('block-start', { index: value.index, block }); if (block.type === 'text' && block.text) { if (this.text.length + block.text.length > 100000) throw new Error('Text limit'); this.text += block.text; await this.emit('text', { index: value.index, delta: block.text }); } return;
    }
    if (type === 'content_block_delta') {
      const open = this.#open; if (!open || value.index !== open.index || this.#delta) throw new Error('Delta without active block'); const delta = obj(value.delta);
      if (open.block.type === 'text' && delta.type === 'text_delta' && typeof delta.text === 'string') { if (this.text.length + delta.text.length > 100000) throw new Error('Text limit'); open.block.text += delta.text; this.text += delta.text; await this.emit('text', { index: value.index, delta: delta.text }); }
      else if (open.block.type === 'tool_use' && delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') { if (Object.keys(open.block.input!).length) throw new Error('Nonempty initial tool input plus delta'); open.arguments += delta.partial_json; open.hasDelta = true; if (open.arguments.length > 100000) throw new Error('Tool input limit'); await this.emit('tool-delta', { index: value.index, id: open.block.id, delta: delta.partial_json }); }
      else throw new Error('Unsupported content delta'); return;
    }
    if (type === 'content_block_stop') {
      const open = this.#open; if (!open || value.index !== open.index) throw new Error('Stop without active block');
      const block = open.block.type === 'tool_use' && open.hasDelta ? toolUseSchema.parse({ ...open.block, input: JSON.parse(open.arguments) }) : open.block;
      this.content.push(block); this.#open = undefined; await this.emit('block-stop', { index: value.index }); return;
    }
    if (type === 'message_delta') {
      if (this.#open) throw new Error('Unclosed block'); const delta = obj(value.delta);
      if (delta.stop_reason != null) { if (this.stopReason && delta.stop_reason !== this.stopReason || typeof delta.stop_reason !== 'string') throw new Error('Conflicting stop_reason'); this.stopReason = delta.stop_reason; }
      this.#delta = true; await this.#usage(value.usage); return;
    }
    if (type === 'message_stop') {
      if (this.#open || !this.#delta || !this.stopReason) throw new Error('Missing complete lifecycle');
      if (!['end_turn', 'stop_sequence', 'tool_use', 'max_tokens', 'pause_turn', 'refusal', 'model_context_window_exceeded'].includes(this.stopReason)) throw new Error('Unsupported stop reason');
      if (this.stopReason === 'tool_use' && !this.tools.length || ['end_turn', 'stop_sequence'].includes(this.stopReason) && this.tools.length) throw new Error('Tool/stop reason mismatch');
      if (['any', 'tool'].includes(this.input.toolChoice.type) && ['end_turn', 'stop_sequence'].includes(this.stopReason)) throw new Error('Required tool missing');
      this.incomplete = !['end_turn', 'stop_sequence', 'tool_use'].includes(this.stopReason); this.terminal = true; return;
    }
    // Unknown extension events are reported, but cannot manufacture content or completion.
    await this.emit('diagnostic', { category: 'unknown-event', type });
  }
}
