import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { serverFixture, sample } from '../fixtures/agent.mjs';
import { responses, input } from '../fixtures/openai-sse.mjs';
import { frame } from '../fixtures/anthropic-sse.mjs';
import { streamOpenAI } from '../../packages/providers/dist/openai/index.js';
import { streamAnthropic } from '../../packages/providers/dist/anthropic/index.js';
import { coalesceTextEvents } from '../../packages/providers/dist/stream-events.js';
test('first visible fragment persists immediately so batching preserves first-output latency', async () => {
  const events = [], buffer = coalesceTextEvents(async (kind, payload) => events.push({ kind, payload }));
  await buffer.emit('text', { delta: '首' }); assert.deepEqual(events, [{ kind: 'text', payload: { delta: '首' } }]);
  await buffer.emit('text', { delta: '个后续片段' }); assert.equal(events.length, 1);
  await buffer.emit('usage', { total: 3 }); assert.deepEqual(events.map(e => e.kind), ['text', 'text', 'usage']); assert.equal(events[1].payload.delta, '个后续片段');
});
function fragmentedResponses(count) {
  const originals = responses({ tools: false }).split('\r\n\r\n').filter(Boolean).map(block => JSON.parse(block.split('\r\n').find(l => l.startsWith('data: ')).slice(6))), values = [], full = 'x'.repeat(count);
  for (const e of originals) {
    if (e.type === 'response.output_text.delta') for (let i = 0; i < count; i++) values.push({ ...e, delta: 'x' });
    else { if (e.type === 'response.output_text.done') e.text = full; if (e.type === 'response.output_item.done') e.item.content[0].text = full; if (e.type === 'response.completed') e.response.output[0].content[0].text = full; values.push(e); }
  }
  return values.map((e, i) => 'event: ' + e.type + '\ndata: ' + JSON.stringify({ ...e, sequence_number: i }) + '\n\n').join('');
}
for (const endpoint of ['openai-responses', 'anthropic-messages']) test('long generated code preserves every character with bounded journals: ' + endpoint, async () => {
  const text = 'x'.repeat(5000);
  const source = endpoint === 'openai-responses' ? fragmentedResponses(text.length) : frame('message_start', { message: { id: 'large-message', type: 'message', role: 'assistant', model: 'fixture-model', content: [], usage: { input_tokens: 12, output_tokens: 0 } } }) + frame('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + Array.from(text, s => frame('content_block_delta', { index: 0, delta: { type: 'text_delta', text: s } })).join('') + frame('content_block_stop', { index: 0 }) + frame('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } }) + frame('message_stop');
  const upstream = await serverFixture(({ response }) => { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.end(source); }), f = await sample(upstream.address, endpoint), events = [];
  try {
    const snapshot = f.providers.resolve(f.scope, f.model), options = { logicalRequestId: randomUUID(), signal: new AbortController().signal, onAttempt: async () => {}, onEvent: async e => events.push(e) };
    const result = endpoint === 'openai-responses' ? await streamOpenAI(snapshot, input(false), undefined, options) : await streamAnthropic(snapshot, { schemaVersion: 1, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'large code fixture' }] }], tools: [], toolChoice: { type: 'none' } }, undefined, options);
    assert.equal(result.state, 'completed', result.reason); assert.equal(result.text, text); assert.equal(events.filter(e => e.kind === 'text').map(e => e.payload.delta).join(''), text); assert.ok(events.length < 100); assert.ok(Buffer.byteLength(JSON.stringify(events)) < 1000000); assert.deepEqual(events.map(e => e.sequence), events.map((_, i) => i + 1)); assert.equal(upstream.seen.length, 1);
  } finally { await f.close(); await upstream.close(); }
});

test('transport flooding remains bounded and incomplete text is never accepted as completed code', async () => {
  // Compact Chat frames stay below the independent 2 MiB SSE byte ceiling,
  // specifically reaching the transport frame-count boundary.
  const source = Array.from({ length: 20010 }, () => 'data: {"id":"c","choices":[{"index":0,"delta":{"content":"x"}}]}\n\n').join('');
  assert.ok(Buffer.byteLength(source) < 2097152);
  const upstream = await serverFixture(({ response }) => { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.end(source); }), f = await sample(upstream.address, 'openai-chat'), events = [];
  try {
    const result = await streamOpenAI(f.providers.resolve(f.scope, f.model), input(false), undefined, { logicalRequestId: randomUUID(), signal: new AbortController().signal, onAttempt: async () => {}, onEvent: async e => events.push(e) });
    assert.equal(result.state, 'unknown'); assert.equal(events.find(e => e.kind === 'error').payload.failureCode, 'EVENT_LIMIT'); assert.deepEqual(result.tools, []); assert.ok(events.length < 2000); assert.equal(upstream.seen.length, 1);
  } finally { await f.close(); await upstream.close(); }
});
