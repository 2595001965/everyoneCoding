import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { defaultModelSettings, entitySchema, usageContextSchema } from '../../packages/contracts/dist/index.js';
import { UsageRepository } from '../../packages/usage/dist/service.js';
import { actual, unknown, normalizeUsage, projectCall, aggregateUsage, timingMetrics, currentRate, contextMetric } from '../../packages/usage/dist/index.js';
import { streamOpenAI } from '../../packages/providers/dist/openai/index.js';
import { chat, responses, input } from '../fixtures/openai-sse.mjs';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current'); await mkdir(evidence, { recursive: true });
const identityId = randomUUID(), providerId = randomUUID(); const scope = { identityId, projectId: null }; const results = [];
const rawOpenAI = (input = 12, read = 4, write = 2, output = 8, reasoning = 3) => ({ prompt_tokens: input, completion_tokens: output, total_tokens: input + output, prompt_tokens_details: { cached_tokens: read, cache_write_tokens: write }, completion_tokens_details: { reasoning_tokens: reasoning } });
function record({ endpoint = 'openai-chat', raw = rawOpenAI(), sessionId = randomUUID(), parentSessionId, upstreamRequestId, state = 'completed', first = 1000, last = 2000, text = 'abcd' } = {}) {
  const logicalRequestId = randomUUID(), attemptId = randomUUID(); const startedAt = '2026-10-12T00:00:00.000Z'; const timestamp = ms => new Date(Date.parse(startedAt) + ms).toISOString();
  const usage = endpoint === 'anthropic-messages' ? { status: raw ? 'actual' : 'unknown', ...(raw ? { raw } : {}) } : { status: raw ? 'actual' : 'unknown', ...(raw ? { raw } : {}) };
  return { schemaVersion: 1, logicalRequestId, scope, model: { providerId, modelId: 'fixture', endpointType: endpoint, configVersion: 1 }, inputHash: 'a'.repeat(64), createdAt: startedAt, updatedAt: timestamp(3000), state: state === 'sending' ? 'running' : state, address: 'http://127.0.0.1:1/v1', recovered: false, message: '协议验收样本',
    attempts: [{ id: attemptId, startedAt, state, usage, ...(upstreamRequestId ? { upstreamRequestId } : {}) }],
    events: [{ kind: 'text', payload: { delta: text.slice(0, 2) }, sequence: 1, logicalRequestId, attemptId, timestamp: timestamp(first) }, ...(last === first ? [] : [{ kind: 'text', payload: { delta: text.slice(2) }, sequence: 2, logicalRequestId, attemptId, timestamp: timestamp(last) }])],
    usageContext: { accounting: { sessionId, ...(parentSessionId ? { parentSessionId } : {}) }, inputEstimate: { status: 'estimated', value: 10, source: '已发送输入的测试估算' }, contextLimit: actual(100), reservedOutput: actual(20) } };
}
function row(options) { const source = record(options); return projectCall(source, source.model.endpointType)[0]; }
async function check(name, action) { try { await action(); results.push({ name, result: 'passed' }); } catch (error) { results.push({ name, result: 'failed', reason: String(error) }); throw error; } finally { await writeFile(resolve(evidence, 'usage-tests.json'), JSON.stringify({ result: results.every(item => item.result === 'passed') ? 'passed' : 'failed', checks: results }, null, 2)); } }
test('OpenAI cache read/write/reasoning and Anthropic TTL are disjoint, raw retained', () => check('two-protocol-disjoint-classification', () => {
  const open = normalizeUsage('openai-chat', rawOpenAI()); assert.equal(open.normalized.input.value, 6); assert.equal(open.normalized.output.value, 5); assert.equal(open.totalInput.value, 12); assert.equal(open.normalized.total.value, 20);
  const response = normalizeUsage('openai-responses', { input_tokens: 12, output_tokens: 8, total_tokens: 20, input_tokens_details: { cached_tokens: 4, cache_write_tokens: 2 }, output_tokens_details: { reasoning_tokens: 3 } }); assert.deepEqual(response, open);
  const raw = { input_tokens: 12, cache_read_input_tokens: 5, cache_creation_input_tokens: 7, output_tokens: 8, cache_creation: { ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 4 }, extension: 'kept' };
  const anthropic = row({ endpoint: 'anthropic-messages', raw }); assert.deepEqual(anthropic.rawUsage, raw); assert.equal(anthropic.usageInfo.totalInput.value, 24); assert.equal(anthropic.normalized.total.value, 32); assert.equal(anthropic.normalized.cacheWrite.value, 7);
  const bad = normalizeUsage('openai-chat', rawOpenAI(4, 4, 2)); assert.equal(bad.normalized.input.status, 'unknown'); assert.ok(bad.issues.length); assert.throws(() => normalizeUsage('openai-chat', { prompt_tokens: -1 }));
}));
test('missing usage, missing subsets, zero input, unknown budget and one-token timing', () => check('unknown-zero-single-token', () => {
  const none = row({ raw: null }); assert.equal(none.rawUsage, undefined); assert.equal(none.usageInfo.totalInput.status, 'estimated'); assert.equal(none.normalized.cacheRead.status, 'unknown'); assert.equal(aggregateUsage([none]).cacheRate.status, 'unknown');
  const zero = row({ raw: rawOpenAI(0, 0, 0, 1, 0), first: 1000, last: 1000, text: 'a' }); assert.equal(zero.usageInfo.totalInput.value, 0); assert.equal(zero.normalized.total.value, 1); assert.equal(aggregateUsage([zero]).cacheRate.status, 'unknown'); assert.equal(timingMetrics(zero).averageRate.status, 'unknown'); assert.equal(timingMetrics(zero).firstLatency.value, 1000);
  const old = normalizeUsage('openai-chat', { prompt_tokens: 12, completion_tokens: 8 }); assert.equal(old.normalized.input.status, 'unknown'); assert.equal(old.normalized.output.status, 'unknown'); assert.equal(old.totalInput.value, 12);
  assert.equal(contextMetric({ ...none.usageInfo.context, contextLimit: unknown('未提供') }).proportion.status, 'unknown'); assert.equal(contextMetric(zero.usageInfo.context, actual(0)).proportion.value, 0);
  assert.equal(contextMetric({ ...zero.usageInfo.context, reservedOutput: actual(100) }).proportion.status, 'unknown');
}));
test('timing starts at first output and rolling rate stalls; authoritative final calibrates estimate', () => check('stream-estimate-and-final-calibration', () => {
  const source = record({ state: 'sending' }); const estimated = projectCall({ ...source, attempts: [{ ...source.attempts[0], usage: { status: 'unknown' } }] }, 'openai-chat')[0]; assert.equal(estimated.usageInfo.totalOutput.status, 'estimated');
  const calibrated = projectCall(source, 'openai-chat')[0]; assert.equal(calibrated.usageInfo.totalOutput.value, 8); assert.equal(timingMetrics(calibrated).averageRate.value, 5); assert.equal(timingMetrics(calibrated).firstLatency.value, 1000);
  const noReasoning = row({ raw: { prompt_tokens: 12, completion_tokens: 8 }, text: 'long visible output' }); assert.equal(timingMetrics(noReasoning).averageRate.status, 'estimated');
  assert.equal(currentRate(source, '2026-10-12T00:00:02.500Z').status, 'estimated'); assert.equal(currentRate(source, '2026-10-12T00:00:04.000Z').value, 0); assert.equal(currentRate({ ...source, state: 'completed' }).status, 'unknown');
  const context = contextMetric(calibrated.usageInfo.context, calibrated.usageInfo.totalInput); assert.equal(context.budget.value, 80); assert.equal(context.proportion.value, 12 / 80); assert.notEqual(context.input.value, calibrated.normalized.total.value);
}));
test('retry/cancel totals count real attempts; repeated upstream IDs once; weighted cache ratio', () => check('attempt-upstream-dedup-and-weighted-ratio', () => {
  const one = row({ upstreamRequestId: 'upstream-1', state: 'unknown', raw: rawOpenAI(100, 50, 0, 8, 0) }); const duplicate = { ...one, ref: { ...one.ref, stableId: randomUUID() }, attemptId: randomUUID() };
  const two = row({ state: 'unknown', raw: rawOpenAI(1000, 0, 0, 8, 0) }); const summary = aggregateUsage([one, duplicate, two]); assert.equal(summary.requests, 2); assert.equal(summary.duplicates, 1); assert.equal(summary.totalInput.measurement.value, 1100); assert.equal(summary.cacheRate.value, 50 / 1100);
  assert.throws(() => aggregateUsage([one, { ...duplicate, rawUsage: rawOpenAI(200) }]), /冲突/);
  const unknownAttempt = row({ raw: null, state: 'unknown' }); const partial = aggregateUsage([one, unknownAttempt]); assert.equal(partial.cacheRate.status, 'unknown'); assert.equal(partial.cacheRead.knownSubtotal, 50); assert.equal(partial.cacheRead.unknownCount, 1);
}));
test('parent/child sessions roll up leaf requests once and exclude historical imports', () => check('parent-child-global-and-history', () => {
  const parent = randomUUID(), child = randomUUID(), grandchild = randomUUID(); const a = row({ sessionId: parent }), b = row({ sessionId: child, parentSessionId: parent }), c = row({ sessionId: grandchild, parentSessionId: child }); const history = { ...c, ref: { ...c.ref, stableId: randomUUID() }, attemptId: randomUUID(), usageInfo: { ...c.usageInfo, origin: 'historical' } };
  const all = [a, b, c, history]; assert.equal(aggregateUsage(all, parent).total.measurement.value, 60); assert.equal(aggregateUsage(all, child).total.measurement.value, 40); assert.equal(aggregateUsage(all).total.measurement.value, 60); assert.equal(aggregateUsage(all).excludedHistorical, 1);
  assert.throws(() => aggregateUsage([b, { ...a, usageInfo: { ...a.usageInfo, accounting: { sessionId: parent, parentSessionId: child } } }]), /循环/);
  assert.throws(() => aggregateUsage([a, { ...a, usageInfo: { ...a.usageInfo, accounting: { sessionId: parent, parentSessionId: child } } }]), /冲突/);
  assert.throws(() => usageContextSchema.parse({ ...a.usageInfo.context, accounting: { sessionId: parent, parentSessionId: parent } }));
}));
test('SQLite reconciliation is idempotent, persists raw, rejects scope/collision, resists stale writers', () => check('real-SQLite-reopen-CAS-and-scope', async () => {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T015-usage-')); const database = resolve(directory, 'usage.sqlite'); let store = new LocalStore(database); const identity = store.createIdentity('用量验收'); const target = { identityId: identity.ref.stableId, projectId: null }; const usage = row(); const candidate = { ...usage, ref: { ...usage.ref, ...target } }; let repository = new UsageRepository(store);
  const first = repository.reconcile(target, [candidate]); assert.equal(first.records.length, 1); const revision = store.revision(target); repository.reconcile(target, [candidate]); assert.equal(store.revision(target), revision);
  assert.throws(() => repository.reconcile(target, [usage])); assert.throws(() => repository.reconcile(target, [{ ...candidate, logicalRequestId: randomUUID() }]));
  const old = { ...candidate, rawUsage: rawOpenAI(0, 0, 0, 0, 0), usageInfo: { ...candidate.usageInfo, observedAt: '2026-10-12T00:00:01.000Z', sourceSequence: 0 } }; repository.reconcile(target, [old]); assert.equal(store.revision(target), revision);
  store.close(); store = new LocalStore(database); repository = new UsageRepository(store); const reopened = repository.reconcile(target, [candidate]); assert.deepEqual(reopened.records[0].rawUsage, candidate.rawUsage); assert.equal(reopened.summary.total.measurement.value, 20);
  const legacy = { ...candidate }; delete legacy.usageInfo; assert.equal(entitySchema.parse(legacy).usageInfo, undefined); store.close();
}));
test('actual HTTP/SSE adapter records convert Chat/Responses duplicate events without double counting', () => check('real-HTTP-adapter-consumer', async () => {
  const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': randomUUID() }); res.end(req.url.endsWith('/responses') ? responses({ tools: false, duplicate: true }) : chat({ tools: false })); }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { for (const endpoint of ['openai-chat', 'openai-responses']) {
    const logicalRequestId = randomUUID(); const source = record({ endpoint }); source.logicalRequestId = logicalRequestId; source.attempts = []; source.events = []; delete source.outcome;
    const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'supported', source: 'user-declared' };
    const snapshot = { layer: 'explicit', remoteStale: false, provider: { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'provider', stableId: providerId, version: 1 }, name: '协议服务', source: 'direct', endpointTypes: [endpoint], configVersion: 1, settings: { schemaVersion: 1, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', authentication: 'none', timeoutMs: 10000, retries: 0, parameters: {} } }, model: { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'model', stableId: randomUUID(), version: 1 }, name: '协议模型', model: { providerId, modelId: 'fixture', endpointType: endpoint, configVersion: 1 }, contextLimit: unknown('样本'), settings } };
    snapshot.schemaVersion = 1; snapshot.layer = 'session'; snapshot.pinnedAt = new Date().toISOString();
    source.model = snapshot.model.model; const outcome = await streamOpenAI(snapshot, input(false), undefined, { logicalRequestId, signal: new AbortController().signal, onAttempt: async attempt => { const index = source.attempts.findIndex(item => item.id === attempt.id); if (index < 0) source.attempts.push(attempt); else source.attempts[index] = attempt; }, onEvent: async event => source.events.push(event) }); assert.equal(outcome.state, 'completed'); source.outcome = outcome; source.createdAt = source.attempts[0].startedAt; source.updatedAt = new Date().toISOString();
    const rows = projectCall(source, endpoint); assert.equal(rows.length, 1); assert.equal(rows[0].normalized.total.value, 20); assert.equal(aggregateUsage([...rows, ...rows]).total.measurement.value, 20);
  } } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}));
