import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { streamOpenAI, buildRequest } from '../../packages/providers/dist/openai/index.js';
import { inputSchema } from '../../packages/providers/dist/openai/protocol.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ProviderRepository } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { readSSE } from '../../packages/providers/dist/openai/sse.js';
import { input, chat, responses, sendBytes } from '../fixtures/openai-sse.mjs';
import { root } from '../../tooling/process.mjs';
test('non-2xx JSON exposes closed error tags; oversized, non-JSON and slow bodies stay bounded without replay or private text',async()=>{
  let mode='known';
  const f=await fixture(async(_req,res)=>{
    res.writeHead(503,{'content-type':mode==='html'?'text/html':'application/json'});
    const error={code:mode==='unknown'?'fixture-credential':'model_not_found',type:'new_api_error',message:'private-http-body fixture-credential',metadata:{secret:'fixture-credential'}};
    if(mode==='slow'){res.write('{');return;}
    res.end(mode==='oversized'?JSON.stringify({error,padding:'x'.repeat(9000)}):mode==='html'?'<html>private-http-body</html>':JSON.stringify({error}));
  });
  try{
    const snapshot=structuredClone(f.snapshots['openai-chat']);snapshot.provider.settings.retries=2;
    for(mode of ['known','unknown','oversized','html','slow']){
      const before=f.seen.length,start=Date.now(),value=await run(snapshot);
      assert.equal(value.result.state,'unknown');assert.equal(value.attempts.length,1);assert.equal(f.seen.length,before+1);assert.deepEqual(value.result.tools,[]);
      const error=value.events.find(e=>e.kind==='error').payload;assert.equal(error.httpStatus,503);
      assert.deepEqual(error.upstreamError,mode==='known'?{code:'model_not_found',type:'new_api_error'}:mode==='unknown'?{code:'other',type:'new_api_error'}:undefined);
      assert.ok(Date.now()-start<2800);assert.ok(!JSON.stringify(value).includes('private-http-body'));assert.ok(!JSON.stringify(value).includes('fixture-credential'));
    }
  }finally{await f.close();}
});
test('connection failures expose only known cause codes and keep the result unknown without retry',async()=>{
  const f=await fixture(async(_req,res)=>res.end()),original=globalThis.fetch;let calls=0;
  try{
    const snapshot=structuredClone(f.snapshots['openai-chat']);snapshot.provider.settings.retries=2;
    for(const code of ['UNABLE_TO_VERIFY_LEAF_SIGNATURE','ENOTFOUND','private-fixture-credential']){
      globalThis.fetch=async()=>{calls++;throw new TypeError('private-fixture-credential',{cause:Object.assign(new Error('private-fixture-credential'),{code})});};
      const before=calls,value=await run(snapshot),error=value.events.find(e=>e.kind==='error').payload;
      assert.equal(calls,before+1);assert.equal(value.result.state,'unknown');assert.equal(error.connectionCode,code.startsWith('private')?undefined:code);assert.ok(!JSON.stringify(value).includes('private-fixture-credential'));
    }
  }finally{globalThis.fetch=original;await f.close();}
});
const checks = []; const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/openai');
test('documented Codex sidebands before created do not poison Responses lifecycle, sequence, tool arguments or private metadata',async()=>{
  const frame=(type,data={})=>'event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n';
  const timing=frame('responsesapi.websocket_timing',{sequence_number:2000,timing_metrics:{response_id:'fake-sideband-response',num_sampled_tokens_total:999999},response:{status:'completed',usage:{input_tokens:999999}},private:'private-sideband-marker'});
  const sidebands=frame('codex.rate_limits',{sequence_number:999,plan_type:'private-sideband-marker',credits:{balance:'999'},usage:{input_tokens:999}})+frame('codex.response.metadata',{sequence_number:1000,headers:{authorization:'fixture-credential',private:'private-sideband-marker'},response:{id:'fake-sideband-response'}})+timing;
  const withMetadata=()=>responses().replace(/event: response.completed\r\ndata: ([^\r]+)\r\n\r\n$/,(_whole,encoded)=>{const value=JSON.parse(encoded);return frame('response.metadata',{sequence_number:value.sequence_number,response_id:'resp-fixture',metadata:{private:'private-sideband-marker'}})+timing+frame('response.completed',{...value,sequence_number:value.sequence_number+1});});
  let mode='completed';
  const f=await fixture(async(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});const source=mode==='completed'?sidebands+withMetadata():mode==='only'?sidebands:mode==='timing-only'?timing:mode==='timing-flood'?timing.repeat(33)+responses():mode==='missing-created'?sidebands+responses().replace(/^event: response.created[\s\S]*?\r\n\r\n/,''):mode==='unknown'?frame('codex.future')+responses():mode==='flood'?frame('codex.rate_limits').repeat(33)+responses():frame('codex.rate_limits',{error:{code:'server_error',message:'private-sideband-marker'}});await sendBytes(res,source);});
  try{
    const value=await run(f.snapshots['openai-responses']);assert.equal(value.result.state,'completed');assert.equal(value.attempts[0].responseId,'resp-fixture');assert.equal(value.result.usage.input,12);assert.equal(value.result.tools.length,2);assert.ok(!JSON.stringify(value).includes('private-sideband-marker'));assert.ok(!JSON.stringify(value).includes('fake-sideband-response'));assert.ok(!JSON.stringify(value).includes('fixture-credential'));
    for(const [scenario,code]of[['only','STREAM_INCOMPLETE'],['timing-only','STREAM_INCOMPLETE'],['timing-flood','SIDEBAND_EVENT_LIMIT'],['missing-created','MISSING_CREATED'],['unknown','MISSING_CREATED'],['flood','SIDEBAND_EVENT_LIMIT'],['error','UPSTREAM_ERROR_EVENT']]){mode=scenario;const before=f.seen.length,result=await run(f.snapshots['openai-responses']);assert.equal(result.result.state,'unknown');assert.deepEqual(result.result.tools,[]);assert.equal(result.events.find(e=>e.kind==='error').payload.failureCode,code);assert.equal(f.seen.length,before+1);}
  }finally{await f.close();}
});
async function fixture(handler) {
  const seen = []; const server = createServer(async (req, res) => { let data = ''; for await (const chunk of req) data += chunk; seen.push({ path: req.url, body: JSON.parse(data), clientRequestId: req.headers['x-client-request-id'], auth: Boolean(req.headers.authorization || req.headers['x-api-key']) }); await handler(req, res, seen); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T013-protocol-')); const store = new LocalStore(resolve(directory, 'data.sqlite')); const scope = { identityId: store.createIdentity('真实协议测试').ref.stableId, projectId: null }; const repo = new ProviderRepository(store);
  const provider = repo.execute(scope, { action: 'save-provider', expectedVersion: 0, name: '显式协议样本', source: 'direct', endpointTypes: ['openai-chat', 'openai-responses'], settings: { schemaVersion: 1, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', authentication: 'bearer', timeoutMs: 3000, retries: 0, parameters: { maxOutputTokens: 100, reasoningEffort: 'low' } } }).providers[0];
  const snapshots = {}; for (const endpoint of provider.endpointTypes) { const metadata = defaultModelSettings(); metadata.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' }; const model = repo.execute(scope, { action: 'save-model', expectedVersion: 0, providerId: provider.ref.stableId, modelId: endpoint === 'openai-chat' ? 'same-model' : 'responses-model', name: endpoint, endpointType: endpoint, contextLimit: { status: 'unknown', reason: '未声明' }, settings: metadata }).models.find(model => model.model.endpointType === endpoint); snapshots[endpoint] = repo.pin(scope, model.model, 'session'); }
  return { seen, snapshots, async close() { store.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
async function run(snapshot, request = input(), controller = new AbortController(), secret = 'fixture-credential') { const events = [], attempts = []; const result = await streamOpenAI(snapshot, request, secret, { logicalRequestId: randomUUID(), signal: controller.signal, onAttempt: async attempt => { const index = attempts.findIndex(item => item.id === attempt.id); if (index < 0) attempts.push(structuredClone(attempt)); else attempts[index] = structuredClone(attempt); }, onEvent: async event => { events.push(event); } }); return { result, events, attempts }; }

test('Responses never releases tools whose item is unfinished, missing done, duplicated or changed after done', async () => {
  let mode = 'item-incomplete';
  const mutate = source => source.split('\r\n\r\n').filter(Boolean).flatMap(frame => {
    const event = JSON.parse(frame.split('\r\ndata: ')[1]);
    const toolDone = event.type === 'response.output_item.done' && event.item.type === 'function_call';
    if (toolDone && mode === 'missing-done') return [];
    if (toolDone && mode === 'duplicate-done') return [event, { ...event, sequence_number: undefined }];
    if (toolDone && ['item-incomplete', 'response-incomplete'].includes(mode)) event.item.status = 'incomplete';
    if (event.type === 'response.completed') {
      if (mode === 'final-in-progress') event.response.output[1].status = 'in_progress';
      if (mode === 'changed-after-done') event.response.output[1].arguments = '{"query":"深圳"}';
      if (mode === 'response-incomplete') { event.type = 'response.incomplete'; event.response.status = 'incomplete'; event.response.output[1].status = 'incomplete'; }
    }
    return [event];
  }).map(event => 'event: ' + event.type + '\r\ndata: ' + JSON.stringify(event) + '\r\n\r\n').join('');
  const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); await sendBytes(res, mutate(responses())); });
  try {
    for (const scenario of ['item-incomplete', 'missing-done', 'duplicate-done', 'final-in-progress', 'changed-after-done']) {
      mode = scenario; const before = f.seen.length; const value = await run(f.snapshots['openai-responses']);
      assert.equal(value.result.state, 'unknown', scenario); assert.deepEqual(value.result.tools, [], scenario);
      assert.equal(value.attempts[0].state, 'unknown'); assert.equal(f.seen.length, before + 1);
      assert.ok(value.events.some(event => event.kind === 'error')); assert.equal(value.result.text, '你好，世界🙂');
    }
    mode = 'response-incomplete'; const incomplete = await run(f.snapshots['openai-responses']);
    assert.equal(incomplete.result.state, 'incomplete'); assert.deepEqual(incomplete.result.tools, []);
    assert.equal(incomplete.result.usage.input, 12); assert.equal(incomplete.result.text, '你好，世界🙂');
  } finally { await f.close(); }
});
test('both endpoint modes: byte-split UTF-8, ordered parallel tools, raw usage and distinct upstream/client/response IDs', async () => {
  const f = await fixture(async (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req-upstream' }); await sendBytes(res, req.url.endsWith('/responses') ? responses({ duplicate: true }) : chat()); });
  try { for (const endpoint of ['openai-chat', 'openai-responses']) { const value = await run(f.snapshots[endpoint]); assert.equal(value.result.state, 'completed'); assert.equal(value.result.text, '你好，世界🙂'); assert.deepEqual(value.result.tools.map(tool => [tool.id, JSON.parse(tool.arguments).query]), [['call-one', '北京'], ['call-two', '上海']]); assert.equal(value.result.usage.cacheRead, 4); assert.equal(value.result.usage.reasoning, 3); assert.equal(value.result.usage.input, 12); assert.equal(value.attempts[0].upstreamRequestId, 'req-upstream'); assert.notEqual(value.attempts[0].id, value.attempts[0].responseId); assert.deepEqual(value.events.map(event => event.sequence), value.events.map((_, index) => index + 1)); checks.push({ name: endpoint + '-bytes-tools-usage', result: 'passed', outcome: value.result, attempts: value.attempts }); }
    assert.equal(f.seen[0].path, '/v1/chat/completions'); assert.equal(f.seen[0].body.max_completion_tokens, 100); assert.equal(f.seen[0].body.reasoning_effort, 'low'); assert.equal(f.seen[1].body.store, false); assert.equal(f.seen[1].body.max_output_tokens, 100); assert.deepEqual(f.seen[1].body.reasoning, { effort: 'low' }); assert.equal(f.seen[0].body.tools[0].function.name, 'lookup'); assert.equal(f.seen[1].body.tools[0].name, 'lookup'); assert.ok(f.seen.every(request => request.auth && request.clientRequestId));
  } finally { await f.close(); }
});
test('completed calls can be returned as explicit tool results; pairing errors rejected without sending', async () => {
  const messages = [{ role: 'user', content: '查询' }, { role: 'assistant', content: '', toolCalls: [{ id: 'call-one', name: 'lookup', arguments: '{"query":"北京"}' }, { id: 'call-two', name: 'lookup', arguments: '{"query":"上海"}' }] }, { role: 'tool', callId: 'call-one', content: '第一项真实结果' }, { role: 'tool', callId: 'call-two', content: '第二项真实结果' }]; const request = inputSchema.parse({ ...input(), messages });
  const f = await fixture(async (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); await sendBytes(res, req.url.endsWith('/responses') ? responses({ tools: false }) : chat({ tools: false })); });
  try { for (const endpoint of ['openai-chat', 'openai-responses']) assert.equal((await run(f.snapshots[endpoint], request)).result.state, 'completed'); assert.equal(f.seen[0].body.messages[3].tool_call_id, 'call-two'); assert.equal(f.seen[1].body.input[2].type, 'function_call'); assert.equal(f.seen[1].body.input[3].type, 'function_call_output'); assert.throws(() => inputSchema.parse({ ...request, messages: messages.slice(0, -1) })); assert.throws(() => inputSchema.parse({ ...request, messages: [...messages, messages[3]] })); checks.push({ name: 'tool-result-roundtrip-no-execution', result: 'passed' }); } finally { await f.close(); }
});
test('early EOF, invalid final tool JSON, explicit incomplete and wrong final Responses arguments never release executable tools', async () => {
  let mode = 'eof'; const f = await fixture(async (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); await sendBytes(res, req.url.endsWith('/responses') ? mode === 'eof' ? responses().replace(/event: response.completed[\s\S]*$/, '') : mode === 'incomplete' ? responses({ status: 'incomplete' }) : responses({ invalid: true }) : chat({ done: mode !== 'eof', invalid: mode === 'invalid', finish: mode === 'incomplete' ? 'length' : 'tool_calls' })); });
  try { for (const endpoint of ['openai-chat', 'openai-responses']) for (const scenario of ['eof', 'invalid', 'incomplete']) { mode = scenario; const result = await run(f.snapshots[endpoint]); assert.equal(result.result.state, scenario === 'incomplete' ? 'incomplete' : 'unknown'); assert.equal(result.result.tools.length, 0); assert.equal(result.result.text, '你好，世界🙂'); assert.equal(result.attempts.length, 1); checks.push({ name: endpoint + '-' + scenario, result: 'passed', state: result.result.state }); } } finally { await f.close(); }
});
test('declared unavailable usage/tools are omitted, missing fields stay unknown; unknown streaming does not probe', async () => {
  const f = await fixture(async (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); await sendBytes(res, req.url.endsWith('/responses') ? responses({ tools: false, usage: false }) : chat({ tools: false, usage: false })); });
  try { for (const endpoint of ['openai-chat', 'openai-responses']) { const snapshot = structuredClone(f.snapshots[endpoint]); snapshot.model.settings.capabilities.tools = 'unavailable'; snapshot.model.settings.capabilities.usage = 'unavailable'; const value = await run(snapshot, input(false)); assert.deepEqual(value.result.usage, { status: 'unknown' }); assert.equal('tools' in f.seen.at(-1).body, false); assert.equal('stream_options' in f.seen.at(-1).body, false); await assert.rejects(run(snapshot, input()), /工具能力/); snapshot.model.settings.capabilities.streaming = 'unknown'; await assert.rejects(run(snapshot, input(false)), /unknown/); } assert.equal(f.seen.length, 2); checks.push({ name: 'declared-only-capabilities-and-unknown-usage', result: 'passed' }); } finally { await f.close(); }
});
test('retry explicit 429 before stream, not gateway timeout or partial response; every attempt distinct and tools returned once', async () => {
  let mode = 'retry'; const f = await fixture(async (_req, res, seen) => { if (mode === 'gateway') { res.writeHead(504); res.end('potentially forwarded remote request'); return; } if (mode === 'retry' && seen.length === 1) { res.writeHead(429, { 'retry-after': '0' }); res.end('credential must not be read'); return; } res.writeHead(200, { 'content-type': 'text/event-stream' }); await sendBytes(res, mode === 'partial' ? chat({ done: false }) : chat()); });
  try { const snapshot = structuredClone(f.snapshots['openai-chat']); snapshot.provider.settings.retries = 2; const value = await run(snapshot); assert.equal(value.result.state, 'completed'); assert.equal(value.result.tools.length, 2); assert.equal(value.attempts.length, 2); assert.equal(value.attempts[0].state, 'rejected'); assert.notEqual(value.attempts[0].id, value.attempts[1].id); mode = 'partial'; const partial = await run(snapshot); assert.equal(partial.result.state, 'unknown'); assert.equal(partial.attempts.length, 1); assert.equal(f.seen.length, 3); mode = 'gateway'; const gateway = await run(snapshot); assert.equal(gateway.result.state, 'unknown'); assert.equal(gateway.attempts[0].state, 'unknown'); assert.equal(gateway.attempts.length, 1); assert.equal(f.seen.length, 4); checks.push({ name: 'controlled-retry-no-gateway-or-partial-replay', result: 'passed', attempts: value.attempts }); } finally { await f.close(); }
});
test('cancel before/while streaming, timeout, 401 and redirect have truthful states and no secret/error body leakage', async () => {
  let mode = 'wait', notify; const f = await fixture(async (_req, res) => { notify?.(); if (mode === 'wait') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(chat({ done: false })); return; } res.writeHead(mode === 'auth' ? 401 : 302, { location: 'http://127.0.0.1:9/leak' }); res.end('fixture-credential'); });
  try { const snapshot = structuredClone(f.snapshots['openai-chat']); snapshot.provider.settings.timeoutMs = 5000; const controller = new AbortController(); controller.abort(); assert.equal((await run(snapshot, input(), controller)).result.state, 'cancelled'); assert.equal(f.seen.length, 0);
    const active = new AbortController(); const started = new Promise(resolve => { notify = resolve; }); const promise = run(snapshot, input(), active); assert.equal(await Promise.race([started.then(() => true), promise.then(() => false)]), true, 'cancel case must reach the streaming server before a timeout'); active.abort(); const cancelled = await promise; assert.equal(cancelled.result.state, 'cancelled'); assert.equal(cancelled.attempts[0].state, 'unknown'); snapshot.provider.settings.timeoutMs = 100; const timeout = await run(snapshot); assert.equal(timeout.result.state, 'unknown'); assert.match(timeout.result.reason, /timeout/);
    snapshot.provider.settings.timeoutMs = 5000; mode = 'auth'; const auth = await run(snapshot); assert.equal(auth.result.state, 'failed'); assert.equal(auth.attempts[0].state, 'rejected'); assert.ok(!JSON.stringify(auth).includes('fixture-credential')); mode = 'redirect'; assert.equal((await run(snapshot)).attempts[0].httpStatus, 302); assert.equal(f.seen.length, 4); checks.push({ name: 'cancel-timeout-auth-redirect', result: 'passed' });
  } finally { await f.close(); }
});
test('Responses conflict sequence, protocol error event, unsupported tool and corrupt UTF-8 fail without completed output', async () => {
  let mode = 'error'; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); if (mode === 'utf8') return res.end(Buffer.from([0xff, 10, 10])); let source = responses(); if (mode === 'error') source = source.replace(/event: response.completed[\s\S]*$/, 'event: error\ndata: {"type":"error","message":"fixture-credential"}\n\n'); if (mode === 'sequence') source = source.replace('"sequence_number":3', '"sequence_number":2'); if (mode === 'hosted') source = source.replace('"type":"message"', '"type":"web_search_call"'); await sendBytes(res, source); });
  try { for (const scenario of ['error', 'utf8', 'sequence', 'hosted']) { mode = scenario; const value = await run(f.snapshots['openai-responses']); assert.equal(value.result.state, 'unknown'); assert.equal(value.result.tools.length, 0); assert.ok(!JSON.stringify(value).includes('fixture-credential')); } checks.push({ name: 'strict-errors-sequences-utf8-hosted-output', result: 'passed' }); } finally { await f.close(); }
});
test('reasoning context remains opaque; invalid JSON schema/message contracts and persistence failure stop before network', async () => {
  const request = inputSchema.parse({ ...input(false), messages: [...input(false).messages, { role: 'assistant', content: '上一轮回答' }, { role: 'user', content: '继续' }], responseContext: [{ type: 'reasoning', id: 'rs-1', summary: [], encrypted_content: 'opaque-blob' }] }); const body = buildRequest('openai-responses', 'model', request, {}, false); assert.equal(body.input[0].role, 'user'); assert.equal(body.input[1].encrypted_content, 'opaque-blob'); assert.equal(body.input[2].role, 'assistant'); assert.throws(() => buildRequest('openai-chat', 'model', request, {}, false)); assert.throws(() => inputSchema.parse({ ...input(), tools: [{ name: 'bad', description: '', parameters: { type: 'array' } }] }));
  const f = await fixture(async (_req, res) => res.end()); try { await assert.rejects(streamOpenAI(f.snapshots['openai-chat'], input(), 'fixture-credential', { logicalRequestId: randomUUID(), signal: new AbortController().signal, onAttempt: async () => { throw new Error('actual journal failure'); }, onEvent: async () => {} })); assert.equal(f.seen.length, 0); checks.push({ name: 'reasoning-contracts-durable-intent-before-network', result: 'passed' }); } finally { await f.close(); }
});
test('SSE accepts multiline data, comments and bare CR; oversized/truncated frames and split credential echo fail safely', async () => {
  const bytes = Buffer.from(':comment\rdata: {\rdata: "value":"中文"}\r\r'); const frames = [];
  for await (const frame of readSSE(new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }))) frames.push(frame);
  assert.deepEqual(JSON.parse(frames[0].data), { value: '中文' });
  await assert.rejects(async () => { for await (const frame of readSSE(new ReadableStream({ start(controller) { controller.enqueue(Buffer.from('data: incomplete')); controller.close(); } }))) { assert.fail('Truncated event was dispatched: ' + frame.data); } });
  await assert.rejects(async () => { for await (const frame of readSSE(new ReadableStream({ start(controller) { controller.enqueue(Buffer.from('data: ' + 'x'.repeat(262145))); controller.close(); } }))) { assert.fail('Oversized event was dispatched: ' + frame.data.length); } });
  let echo = 'fixture-credential'; const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); const values = [echo.slice(0, 8), echo.slice(8)]; res.end(values.map(content => 'data: ' + JSON.stringify({ id: 'echo-response', choices: [{ index: 0, delta: { content }, finish_reason: null }] }) + '\n\n').join('')); });
  try { for (const credential of ['fixture-credential', 'cred"quoted\\value']) { echo = credential; const value = await run(f.snapshots['openai-chat'], input(false), new AbortController(), credential); assert.equal(value.result.state, 'unknown'); assert.ok(!value.result.text.includes(credential)); assert.ok(!value.events.filter(event => event.kind === 'text').map(event => event.payload.delta).join('').includes(credential)); } checks.push({ name: 'SSE-framing-capacity-and-split-quoted-credential-rejection', result: 'passed' }); } finally { await f.close(); }
});
test('HTTP 200 protocol failures expose bounded local codes without error bodies, credentials or blind replay', async () => {
  const marker = 'private-upstream-error-body';
  const frame = (type, extra = {}) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...extra }) + '\n\n';
  const created = frame('response.created', { response: { id: 'resp-diagnostic' } });
  const scenarios = [
    { code: 'EXPECTED_SSE', mime: 'application/json', source: JSON.stringify({ error: { message: marker + ' fixture-credential' } }) },
    { code: 'INVALID_EVENT_JSON', source: 'data: {"message":"' + marker + ' fixture-credential"\n\n' },
    { code: 'MISSING_CREATED', event: 'response.in_progress', source: frame('response.in_progress') },
    { code: 'MISSING_CREATED', event: 'other', source: frame(marker) },
    { code: 'MISSING_CREATED', event: 'response.completed', source: frame('response.completed', { response: { id: 'resp-no-created', status: 'completed', output: [], usage: { input_tokens: 0, output_tokens: 0 } } }) },
    { code: 'UPSTREAM_FAILED', event: 'error', source: frame('error', { code: 'fixture-credential', message: marker }) },
    { code: 'UPSTREAM_FAILED', event: 'response.failed', source: frame('response.failed', { response: { id: 'resp-failed', status: 'failed', error: { message: marker + ' fixture-credential' } } }) },
    { code: 'SSE_TYPE_MISMATCH', source: 'event: response.in_progress\ndata: {"type":"response.created"}\n\n' },
    { code: 'UNSUPPORTED_RESPONSES_EVENT', source: created + frame('response.future', { message: marker, code: 'fixture-credential' }) },
    { code: 'INVALID_VALUE', source: created + frame('response.in_progress', { sequence_number: -1, message: marker }) },
    { code: 'UPSTREAM_ERROR_EVENT', source: 'data: ' + JSON.stringify({ error: { message: marker + ' fixture-credential' } }) + '\n\n' },
    { code: 'UPSTREAM_ERROR_EVENT', upstream: {code:'bad_response_status_code',type:'upstream_error',httpStatus:503}, source: 'data: ' + JSON.stringify({ error: { code:'bad_response_status_code',type:'upstream_error',param:'503',message:marker+' fixture-credential',metadata:{private:marker} } }) + '\n\n' },
    { code: 'SSE_TRUNCATED_EVENT', source: 'data: ' + JSON.stringify({ message: marker }) + '\n' },
    { code: 'STREAM_INCOMPLETE', source: '' }
  ];
  let scenario;
  const f = await fixture(async (_req, res) => { res.writeHead(200, { 'content-type': scenario.mime ?? 'text/event-stream' }); res.end(scenario.source); });
  try {
    const snapshot = structuredClone(f.snapshots['openai-responses']); snapshot.provider.settings.retries = 2;
    for (scenario of scenarios) {
      const before = f.seen.length, value = await run(snapshot, input(false));
      assert.equal(value.result.state, 'unknown'); assert.equal(value.result.tools.length, 0); assert.equal(value.attempts.length, 1); assert.equal(value.attempts[0].state, 'unknown'); assert.equal(f.seen.length, before + 1);
      assert.equal(value.events.find(e => e.kind === 'error').payload.failureCode, scenario.code);
      assert.equal(value.events.find(e => e.kind === 'error').payload.category,['UPSTREAM_ERROR_EVENT','UPSTREAM_FAILED'].includes(scenario.code)?'upstream-error':'protocol-or-stream');
      if(scenario.upstream)assert.deepEqual(value.events.find(e=>e.kind==='error').payload.upstreamError,scenario.upstream);
      assert.equal(value.events.find(e => e.kind === 'error').payload.protocolEvent, scenario.event);
      assert.ok(!JSON.stringify(value).includes(marker)); assert.ok(!JSON.stringify(value).includes('fixture-credential'));
      checks.push({ name: 'safe-diagnostic-' + scenario.code, result: 'passed', supplierAcceptance: false });
    }
  } finally { await f.close(); }
});

test('Chat role followed by supplier error stays unknown, retains response ID and never executes tools or replays',async()=>{
  const source='data: '+JSON.stringify({id:'resp-role-before-error',choices:[{index:0,delta:{role:'assistant',content:''},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({error:{code:'private-code-fixture-credential',type:'server_error',message:'private body fixture-credential',param:'private-param',metadata:{key:'fixture-credential'}}})+'\n\ndata: [DONE]\n\n';
  const f=await fixture(async(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream','x-request-id':'req-role-error'});res.end(source);});
  try {
    const snapshot=structuredClone(f.snapshots['openai-chat']);snapshot.provider.settings.retries=2;
    const value=await run(snapshot,input(false));assert.equal(value.result.state,'unknown');assert.match(value.result.reason,/供应商返回流内错误/);assert.equal(value.result.usage.status,'unknown');assert.deepEqual(value.result.tools,[]);
    assert.equal(value.attempts.at(-1).responseId,'resp-role-before-error');assert.equal(f.seen.length,1);
    const error=value.events.find(e=>e.kind==='error').payload;assert.equal(error.category,'upstream-error');assert.equal(error.automaticRetry,false);assert.deepEqual(error.upstreamError,{code:'other',type:'server_error'});
    assert.ok(!JSON.stringify(value).includes('fixture-credential'));assert.ok(!JSON.stringify(value).includes('private body'));assert.ok(!JSON.stringify(value).includes('private-param'));
    checks.push({name:'Chat-role-then-supplier-error-no-replay',result:'passed',supplierAcceptance:false});
  } finally {await f.close();}
});
test.after(async () => { await mkdir(evidence, { recursive: true }); await writeFile(resolve(evidence, 'openai-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), checks, note: 'Real SQLite and HTTP/SSE; synthetic protocol fixtures, not a real model endpoint.' }, null, 2)); });
