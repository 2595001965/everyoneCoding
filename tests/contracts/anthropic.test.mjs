import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { streamAnthropic } from '../../packages/providers/dist/anthropic/index.js';
import { AnthropicParser } from '../../packages/providers/dist/anthropic/parser.js';
import { inputSchema } from '../../packages/providers/dist/anthropic/protocol.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ProviderRepository } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { input, messages, frame, sendBytes } from '../fixtures/anthropic-sse.mjs';
import { root } from '../../tooling/process.mjs';
const checks = []; const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/anthropic');
test('message_delta input/cache counters can grow cumulatively without summing or accepting decreases', async () => {
  const parser = new AnthropicParser(input(false), async () => {});
  const accept = value => parser.accept(JSON.stringify(value), value.type);
  await accept({ type: 'message_start', message: { id: 'msg-cumulative', type: 'message', role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 201, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } } } });
  await accept({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 2653, output_tokens: 12, cache_read_input_tokens: 3, cache_creation_input_tokens: 8, cache_creation: { ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 5 } } });
  assert.equal(parser.usage.ordinaryInput, 2653); assert.equal(parser.usage.totalInput, 2664); assert.equal(parser.usage.output, 12); assert.equal(parser.usage.raw.snapshots.length, 2);
  const valid = structuredClone(parser.usage);
  for (const usage of [{input_tokens:2652}, {cache_read_input_tokens:2}, {cache_creation_input_tokens:7}, {output_tokens:11}, {cache_creation:{ephemeral_5m_input_tokens:2,ephemeral_1h_input_tokens:6}}]) {
    await assert.rejects(accept({type:'message_delta',delta:{stop_reason:'end_turn'},usage})); assert.deepEqual(parser.usage,valid);
  }
  await accept({type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:15}}); assert.equal(parser.usage.totalInput,2664); assert.equal(parser.usage.output,15);
  await accept({type:'message_stop'}); assert.equal(parser.terminal,true);
});
async function fixture(handler) {
  const seen = []; const server = createServer(async (req, res) => { let data = ''; for await (const chunk of req) data += chunk; seen.push({ path: req.url, body: JSON.parse(data), clientRequestId: req.headers['x-client-request-id'], apiKey: req.headers['x-api-key'] === 'fixture-credential', version: req.headers['anthropic-version'] }); await handler(req, res, seen); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const folder = await mkdtemp(resolve(root, 'artifacts/runtime/T014-contract-')); const store = new LocalStore(resolve(folder, 'database.sqlite')); const scope = { identityId: store.createIdentity('Anthropic 协议测试').ref.stableId, projectId: null }; const repo = new ProviderRepository(store);
  const provider = repo.execute(scope, { action: 'save-provider', expectedVersion: 0, name: '显式协议样本', source: 'direct', endpointTypes: ['anthropic-messages'], settings: { schemaVersion: 1, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', authentication: 'api-key', timeoutMs: 3000, retries: 0, parameters: { maxOutputTokens: 100, anthropicVersion: '2023-06-01' } } }).providers[0];
  const metadata = defaultModelSettings(); metadata.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'supported', source: 'user-declared' };
  const model = repo.execute(scope, { action: 'save-model', expectedVersion: 0, providerId: provider.ref.stableId, modelId: 'anthropic-channel-alias', name: '渠道别名', endpointType: 'anthropic-messages', contextLimit: { status: 'unknown', reason: '未声明' }, settings: metadata }).models[0];
  return { seen, snapshot: repo.pin(scope, model.model, 'session'), async close() { store.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
async function run(snapshot, request = input(), controller = new AbortController(), secret = 'fixture-credential') { const events = [], attempts = []; const result = await streamAnthropic(snapshot, request, secret, { logicalRequestId: randomUUID(), signal: controller.signal, onAttempt: async attempt => { const index = attempts.findIndex(item => item.id === attempt.id); if (index < 0) attempts.push(structuredClone(attempt)); else attempts[index] = structuredClone(attempt); }, onEvent: async event => { events.push(event); } }); return { result, events, attempts }; }
test('Messages wire headers, byte split UTF-8 and interleaved text/multiple tool blocks preserve order and IDs', async () => {
  const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req-anthropic-fixture' }); await sendBytes(res, messages()); });
  try { const request = input(); request.system[0].cache_control = { type: 'ephemeral', ttl: '1h' }; const value = await run(f.snapshot, request);
    assert.equal(value.result.state, 'completed'); assert.equal(value.result.text, '你好，世界🙂'); assert.deepEqual(value.result.content.map(b => b.type), ['text', 'tool_use', 'text', 'tool_use']); assert.deepEqual(value.result.tools.map(t => [t.id, t.input.query]), [['tool-one', '北京'], ['tool-two', '上海']]);
    assert.equal(f.seen[0].path, '/v1/messages'); assert.equal(f.seen[0].body.model, 'anthropic-channel-alias'); assert.equal(f.seen[0].body.max_tokens, 100); assert.equal(f.seen[0].body.system[0].cache_control.ttl, '1h'); assert.ok(f.seen[0].apiKey); assert.equal(f.seen[0].version, '2023-06-01'); assert.ok(f.seen[0].body.tools[0].input_schema); assert.equal(f.seen[0].body.tool_choice.type, 'auto'); assert.equal(value.attempts[0].upstreamRequestId, 'req-anthropic-fixture'); assert.equal(value.attempts[0].responseId, 'msg-protocol-fixture'); assert.notEqual(value.attempts[0].id, value.attempts[0].responseId); assert.deepEqual(value.events.map(e => e.sequence), value.events.map((_, i) => i + 1)); checks.push({ name: 'ordered-blocks-wire-and-IDs', result: 'passed', outcome: value.result, attempts: value.attempts });
  } finally { await f.close(); }
});
test('explicit user tool_result roundtrip retains complete assistant content; wrong pairing/order rejected', async () => {
  const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); await sendBytes(res, messages({ tools: f.seen.length === 1 })); });
  try { const first = await run(f.snapshot); const request = { ...input(), messages: [...input().messages, { role: 'assistant', content: first.result.content }, { role: 'user', content: [...first.result.tools.map(t => ({ type: 'tool_result', tool_use_id: t.id, content: '明确结果：' + t.input.query, is_error: false })), { type: 'text', text: '总结结果' }] }] }; request.toolChoice = { type: 'none' }; assert.equal((await run(f.snapshot, request)).result.state, 'completed'); assert.deepEqual(f.seen[1].body.messages[1].content, first.result.content); assert.equal(f.seen[1].body.messages[2].content[1].tool_use_id, 'tool-two');
    for (const change of [r => r.messages[2].content.shift(), r => r.messages[2].content.reverse(), r => r.messages[2].content[0].tool_use_id = 'other', r => r.messages[1].content[3].id = 'tool-one']) { const broken = structuredClone(request); change(broken); assert.throws(() => inputSchema.parse(broken)); } assert.equal(f.seen.length, 2); checks.push({ name: 'native-tool-result-roundtrip-no-execution', result: 'passed' });
  } finally { await f.close(); }
});
test('ordinary/cache creation/cache read are disjoint; output deltas cumulative, raw extensions/TTL retained; missing stays unknown', async () => {
  let mode = 'cache'; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(messages({ tools: false, usage: mode !== 'none', cache: mode === 'cache' })); });
  try { const usage = (await run(f.snapshot, input(false))).result.usage; assert.equal(usage.ordinaryInput, 12); assert.equal(usage.cacheWrite, 7); assert.equal(usage.cacheRead, 5); assert.equal(usage.totalInput, 24); assert.equal(usage.output, 8); assert.equal(usage.cacheWrite5m, 3); assert.equal(usage.cacheWrite1h, 4); assert.equal(usage.raw.provider_extension.actual, 'retained'); assert.deepEqual(usage.raw.snapshots.map(v => v.output_tokens), [1, 8]);
    mode = 'missing'; const missing = (await run(f.snapshot, input(false))).result.usage; assert.equal(missing.ordinaryInput, 12); assert.equal(missing.totalInput, undefined); assert.equal(missing.cacheWrite, undefined); mode = 'none'; assert.deepEqual((await run(f.snapshot, input(false))).result.usage, { status: 'unknown' }); checks.push({ name: 'disjoint-usage-raw-TTL-cumulative-and-missing', result: 'passed', usage, missing });
  } finally { await f.close(); }
});
test('EOF, SSE error, invalid JSON, invalid lifecycle, wrong type and invalid UTF-8 cannot manufacture a completed tool reply', async () => {
  let source; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(source); });
  try { const valid = messages(); const scenarios = { eof: messages({ done: false }), invalid: messages({ invalid: true }), error: messages({ done: false }) + frame('error', { error: { type: 'overloaded_error', message: 'fixture-credential' } }), start: valid.replace(/^event: message_start[\s\S]*?\r\n\r\n/, ''), open: valid.replace(/event: content_block_stop[\s\S]*?\r\n\r\n/, ''), order: valid.replace('"index":0', '"index":1'), type: valid.replace('event: message_stop', 'event: message_delta'), utf8: Buffer.from([255, 10, 10]), duplicate: valid.replace('event: message_delta', 'event: message_start'), decreasingUsage: valid.replace('"output_tokens":8', '"output_tokens":0'), cacheMismatch: valid.replace('"ephemeral_1h_input_tokens":4', '"ephemeral_1h_input_tokens":5'), unsupportedBlock: valid.replace('"type":"text","text":""', '"type":"thinking","thinking":""') };
    for (const [name, data] of Object.entries(scenarios)) { source = data; const value = await run(f.snapshot); assert.equal(value.result.state, 'unknown', name); assert.equal(value.result.tools.length, 0, name); assert.equal(value.result.content.length, 0, name); assert.equal(value.attempts.length, 1); assert.ok(!JSON.stringify(value).includes('fixture-credential')); checks.push({ name: 'protocol-' + name, result: 'passed', state: value.result.state }); }
  } finally { await f.close(); }
});
test('explicit truncation/refusal/pause keeps partial text/usage; unknown extension event reported without changing completion', async () => {
  let stop = 'max_tokens'; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(messages({ stop }).replace('event: ping', frame('future_diagnostic', { data: 'extension' }) + 'event: ping')); });
  try { for (const reason of ['max_tokens', 'pause_turn', 'refusal', 'model_context_window_exceeded']) { stop = reason; const value = await run(f.snapshot); assert.equal(value.result.state, 'incomplete'); assert.equal(value.result.tools.length, 0); assert.equal(value.result.text, '你好，世界🙂'); assert.equal(value.result.usage.output, 8); assert.ok(value.events.some(e => e.kind === 'diagnostic')); } stop = 'future_stop'; assert.equal((await run(f.snapshot)).result.state, 'unknown'); checks.push({ name: 'incomplete-and-unknown-extensions', result: 'passed' }); } finally { await f.close(); }
});
test('only explicit HTTP429 rejection can retry; SSE overload/529/gateway/partial stream are never replayed', async () => {
  let mode = 'retry'; const f = await fixture(async (_req, res, seen) => { if (mode === 'retry' && seen.length === 1) { res.writeHead(429, { 'retry-after': '0' }); res.end('fixture-credential'); return; } if (mode === 'gateway' || mode === 'overload') { res.writeHead(mode === 'gateway' ? 504 : 529); res.end('fixture-credential'); return; } res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(messages({ done: mode !== 'partial' && mode !== 'error' }) + (mode === 'error' ? frame('error', { error: { type: 'overloaded_error', message: 'fixture-credential' } }) : '')); });
  try { const snapshot = structuredClone(f.snapshot); snapshot.provider.settings.retries = 2; const value = await run(snapshot); assert.equal(value.result.state, 'completed'); assert.equal(value.attempts.length, 2); assert.equal(value.attempts[0].state, 'rejected'); assert.notEqual(value.attempts[0].id, value.attempts[1].id); for (const scenario of ['partial', 'error', 'gateway', 'overload']) { mode = scenario; const result = await run(snapshot); assert.equal(result.result.state, 'unknown'); assert.equal(result.attempts.length, 1); assert.equal(result.result.tools.length, 0); } assert.equal(f.seen.length, 6); checks.push({ name: 'controlled-retry-and-unknown-not-replayed', result: 'passed' }); } finally { await f.close(); }
});
test('cancel before/during HTTP, timeout, authentication and redirect are truthful and do not expose error body', async () => {
  let mode = 'wait', notify; const f = await fixture(async (_req, res) => { notify?.(); if (mode === 'wait') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(messages({ done: false })); return; } res.writeHead(mode === 'auth' ? 401 : 302, { location: 'http://127.0.0.1:9/leak' }); res.end('fixture-credential'); });
  try { const snapshot = structuredClone(f.snapshot); snapshot.provider.settings.timeoutMs = 5000; const before = new AbortController(); before.abort(); assert.equal((await run(snapshot, input(), before)).result.state, 'cancelled'); assert.equal(f.seen.length, 0); const controller = new AbortController(); const started = new Promise(resolve => { notify = resolve; }); const pending = run(snapshot, input(), controller); assert.equal(await Promise.race([started.then(() => true), pending.then(() => false)]), true, 'cancel case must reach the streaming server before a timeout'); controller.abort(); const cancelled = await pending; assert.equal(cancelled.result.state, 'cancelled'); assert.equal(cancelled.attempts[0].state, 'unknown'); snapshot.provider.settings.timeoutMs = 100; const timeout = await run(snapshot); assert.match(timeout.result.reason, /timeout/); assert.equal(timeout.result.state, 'unknown'); snapshot.provider.settings.timeoutMs = 5000; mode = 'auth'; const auth = await run(snapshot); assert.equal(auth.result.state, 'failed'); assert.ok(!JSON.stringify(auth).includes('fixture-credential')); mode = 'redirect'; const redirect = await run(snapshot); assert.equal(redirect.attempts[0].httpStatus, 302); assert.equal(f.seen.length, 4); checks.push({ name: 'cancel-timeout-auth-redirect', result: 'passed' }); } finally { await f.close(); }
});
test('capability/configuration/input checks and failed durable intent refuse network; no unknown capability is silently verified', async () => {
  const f = await fixture(async (_req, res) => res.end());
  try { for (const feature of ['streaming', 'tools']) { const snapshot = structuredClone(f.snapshot); snapshot.model.settings.capabilities[feature] = 'unknown'; await assert.rejects(run(snapshot)); }
    const cached = input(); cached.system[0].cache_control = { type: 'ephemeral' }; const snapshot = structuredClone(f.snapshot); snapshot.model.settings.capabilities.cache = 'unknown'; await assert.rejects(run(snapshot, cached), /缓存/); snapshot.provider.settings.parameters.reasoningEffort = 'low'; await assert.rejects(run(snapshot, input(false)), /reasoningEffort/); snapshot.provider.settings.parameters = {}; snapshot.model.model.configVersion++; await assert.rejects(run(snapshot));
    await assert.rejects(streamAnthropic(f.snapshot, input(), 'fixture-credential', { logicalRequestId: randomUUID(), signal: new AbortController().signal, onAttempt: async () => { throw new Error('Actual persistence failure'); }, onEvent: async () => {} })); assert.equal(f.seen.length, 0); assert.throws(() => inputSchema.parse({ ...input(), toolChoice: { type: 'tool', name: 'missing' } })); assert.throws(() => inputSchema.parse({ ...input(), tools: [{ name: 'lookup', description: '', input_schema: { type: 'array' } }] })); checks.push({ name: 'contract-pinned-config-capabilities-and-durable-intent', result: 'passed' }); } finally { await f.close(); }
});
test('split/quoted credential echoes in text/tool input/usage are rejected or redacted before persistent/UI output', async () => {
  let mode = 'text', secret = 'fixture-credential'; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); let source = messages(); if (mode === 'text') source = source.replace('"text":"你好"', '"text":' + JSON.stringify(secret.slice(0, 8))).replace('"text":"，世界🙂"', '"text":' + JSON.stringify(secret.slice(8))); if (mode === 'tool') { let deltaIndex = 0; const json = JSON.stringify({ query: secret }); source = source.split('\r\n\r\n').filter(Boolean).map(part => { const data = JSON.parse(part.split('\r\ndata: ')[1]); if (data.type === 'content_block_delta' && data.index === 1) data.delta.partial_json = deltaIndex++ === 0 ? json.slice(0, 9) : json.slice(9); return frame(data.type, data); }).join(''); } if (mode === 'usage') source = source.replace('"actual":"retained"', '"actual":' + JSON.stringify(secret)); res.end(source); });
  try { for (const credential of ['fixture-credential', 'cred"quoted\\value']) for (const scenario of ['text', 'tool', 'usage']) { secret = credential; mode = scenario; const value = await run(f.snapshot, input(), new AbortController(), secret); assert.equal(value.result.state, 'unknown'); assert.equal(value.result.tools.length, 0); assert.ok(!JSON.stringify(value).includes(secret)); assert.ok(!value.events.filter(e => e.kind === 'text').map(e => e.payload.delta).join('').includes(secret)); } checks.push({ name: 'split-quoted-credential-echo-no-leak', result: 'passed' }); } finally { await f.close(); }
});
test('a tool JSON Schema property called cache_control is ordinary data and does not require cache support', async () => {
  const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(messages()); });
  try { const snapshot = structuredClone(f.snapshot); snapshot.model.settings.capabilities.cache = 'unknown'; const request = input(); request.tools[0].input_schema.properties.cache_control = { type: 'string' }; const value = await run(snapshot, request); assert.equal(value.result.state, 'completed'); assert.equal(f.seen.length, 1); assert.ok(f.seen[0].body.tools[0].input_schema.properties.cache_control); assert.equal(snapshot.model.settings.capabilities.cache, 'unknown'); checks.push({ name: 'cache-gate-structural-attributes-not-schema-property', result: 'passed' }); } finally { await f.close(); }
});
test('text capacity exceeded at block start or delta keeps the last bounded text and never returns executable tools', async () => {
  let mode = 'initial'; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); const start = frame('message_start', { message: { id: 'msg-capacity', type: 'message', role: 'assistant', content: [], stop_reason: null } }); res.end(start + frame('content_block_start', { index: 0, content_block: { type: 'text', text: 'x'.repeat(mode === 'initial' ? 100000 : 99999) } }) + (mode === 'initial' ? frame('content_block_stop', { index: 0 }) + frame('content_block_start', { index: 1, content_block: { type: 'text', text: 'overflow' } }) : frame('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'overflow' } }))); });
  try { for (const scenario of ['initial', 'delta']) { mode = scenario; const value = await run(f.snapshot, input(false)); assert.equal(value.result.state, 'unknown'); assert.equal(value.result.text.length, mode === 'initial' ? 100000 : 99999); assert.equal(value.result.tools.length, 0); assert.equal(value.attempts.length, 1); } checks.push({ name: 'capacity-preserves-last-bounded-partial-output', result: 'passed' }); } finally { await f.close(); }
});
test('partial cache TTL counts cannot exceed their total; invalid updates preserve the last validated usage', async () => {
  let mode = '5m-overflow';
  const f = await fixture(async (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    let source = messages();
    if (mode === '5m-overflow') source = source.replace('"ephemeral_5m_input_tokens":3,"ephemeral_1h_input_tokens":4', '"ephemeral_5m_input_tokens":8');
    if (mode === '1h-overflow') source = source.replace('"ephemeral_5m_input_tokens":3,"ephemeral_1h_input_tokens":4', '"ephemeral_1h_input_tokens":8');
    if (mode === 'partial') source = source.replace(',"ephemeral_1h_input_tokens":4', '');
    if (mode === 'zero') source = source.replace('"cache_creation_input_tokens":7', '"cache_creation_input_tokens":0').replace('"ephemeral_5m_input_tokens":3,"ephemeral_1h_input_tokens":4', '"ephemeral_1h_input_tokens":0');
    if (mode === 'late-invalid') source = source.replace('"output_tokens":8', '"output_tokens":8,"cache_creation":{"ephemeral_1h_input_tokens":8}');
    res.end(source);
  });
  try {
    for (const scenario of ['5m-overflow', '1h-overflow', 'late-invalid']) {
      mode = scenario; const value = await run(f.snapshot);
      assert.equal(value.result.state, 'unknown', scenario); assert.deepEqual(value.result.tools, []); assert.deepEqual(value.result.content, []);
      assert.equal(value.attempts.length, 1); assert.equal(value.attempts[0].state, 'unknown');
      if (scenario === 'late-invalid') {
        assert.equal(value.result.text, '你好，世界🙂'); assert.equal(value.result.usage.output, 1);
        assert.equal(value.result.usage.cacheWrite1h, 4); assert.equal(value.result.usage.raw.snapshots.length, 1);
        assert.equal(value.events.filter(e => e.kind === 'usage').length, 1);
      } else assert.deepEqual(value.result.usage, { status: 'unknown' });
    }
    mode = 'partial'; const partial = await run(f.snapshot);
    assert.equal(partial.result.state, 'completed'); assert.equal(partial.result.usage.cacheWrite5m, 3); assert.equal(partial.result.usage.cacheWrite1h, undefined);
    assert.equal(partial.result.usage.totalInput, 24);
    mode = 'zero'; const zero = await run(f.snapshot);
    assert.equal(zero.result.state, 'completed'); assert.equal(zero.result.usage.cacheWrite1h, 0); assert.equal(zero.result.usage.cacheWrite5m, undefined);
    assert.equal(f.seen.length, 5);
    checks.push({ name: 'partial-TTL-subset-failure-retains-validated-usage-and-unknown', result: 'passed' });
  } finally { await f.close(); }
});
test.after(async () => { await mkdir(evidence, { recursive: true }); await writeFile(resolve(evidence, 'anthropic-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), checks, note: 'Actual SQLite/HTTP/UTF-8/SSE. Response fixtures test protocol handling and do not prove real model acceptance.' }, null, 2)); });
