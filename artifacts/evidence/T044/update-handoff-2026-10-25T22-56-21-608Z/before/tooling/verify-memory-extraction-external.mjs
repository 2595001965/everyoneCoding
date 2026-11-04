// Real semantic acceptance, with no synthetic classification fallback.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ProviderRepository } from '../packages/providers/dist/index.js';
import { AgentRuntime, agentCommand } from '../packages/agent-runtime/dist/index.js';
import { MemoryCenter } from '../packages/memory/dist/index.js';
import { prepareExtraction, applyExtraction } from '../packages/memory/dist/extraction/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { root } from './process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T019/real-model'); await mkdir(evidence, { recursive: true });
async function stdinKey() {
  process.stdout.write('Provide authorized credential (input hidden):\n');
  const raw = Boolean(process.stdin.isTTY); if (raw) process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdin.resume();
  return new Promise((accept, reject) => { let value = ''; const handler = chunk => { for (const char of chunk) {
    if (char === '\u0003') { finish(); reject(new Error('Cancelled credential input')); return; }
    if (char === '\r' || char === '\n') { finish(); accept(value.trim()); return; }
    if (char === '\b' || char === '\u007f') value = value.slice(0, -1); else value += char;
  } }; function finish() { process.stdin.off('data', handler); process.stdin.pause(); if (raw) process.stdin.setRawMode(false); } process.stdin.on('data', handler); });
}
const credential = process.argv.includes('--stdin-key') ? await stdinKey() : process.env.EVERYONECODE_OPENAI_RESPONSES_KEY;
const baseUrl = process.env.EVERYONECODE_OPENAI_RESPONSES_BASE_URL ?? (process.argv.includes('--stdin-key') ? 'https://www.hejuapi.com/v1' : undefined);
let modelId = process.env.EVERYONECODE_OPENAI_RESPONSES_MODEL;
const endpoint = process.env.EVERYONECODE_MEMORY_ENDPOINT ?? 'openai-responses';
const checks = []; let directory, runtime, store;
if (!credential || !baseUrl) { await writeFile(resolve(evidence, 'external.json'), JSON.stringify({ result: 'not_run', configured: { credential: Boolean(credential), address: Boolean(baseUrl), model: Boolean(modelId) }, reason: '需要已授权真实 Responses 端点与模型凭据' }, null, 2)); process.exit(2); }
try {
  const response = await fetch(baseUrl.replace(/\/$/, '') + '/models', { headers: { authorization: 'Bearer ' + credential }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('Model directory HTTP ' + response.status); const listing = await response.json(); const ids = listing.data?.map(model => model.id) ?? [];
  modelId ??= ids.includes('gpt-6-luna') ? 'gpt-6-luna' : undefined; assert.ok(modelId && ids.includes(modelId), 'Authorized model is missing from actual directory');
  await writeFile(resolve(evidence, 'model-discovery.json'), JSON.stringify({ recordedAt: new Date().toISOString(), address: baseUrl, status: response.status, selectedModel: modelId, listedModelCount: ids.length }, null, 2));
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); directory = await mkdtemp(resolve(root, 'artifacts/runtime/T019-real-'));
  store = new LocalStore(resolve(directory, 'local.sqlite')); const identity = store.createIdentity('真实语义分类验收'), project = store.createProject(identity.ref.stableId, '真实分类项目'), scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const repository = new ProviderRepository(store), center = new MemoryCenter(store);
  assert.ok(['openai-responses', 'anthropic-messages'].includes(endpoint));
  const provider = repository.execute(scope, { action: 'save-provider', name: '用户授权真实渠道', source: 'direct', expectedVersion: 0, endpointTypes: [endpoint], settings: { schemaVersion: 1, baseUrl, authentication: endpoint === 'anthropic-messages' ? 'api-key' : 'bearer', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 2048, ...(endpoint === 'anthropic-messages' ? { anthropicVersion: '2023-06-01' } : {}) } } }).providers[0];
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const model = repository.execute(scope, { action: 'save-model', name: modelId, modelId, endpointType: endpoint, providerId: provider.ref.stableId, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '目录未提供上下文上限' }, settings }).models[0].model;
  const dependencies = { resolve: (scope, explicit) => Promise.resolve(repository.resolve(scope, explicit)), credential: async () => credential,
    gateway: async (_scope, request) => { assert.equal(request.action, 'bind-agent'); store.save(scope, { expectedVersion: 0, entity: { schemaVersion: 1, ref: { ...scope, kind: 'agent', stableId: request.agentId, version: 1 }, name: '真实模型分类会话', model, status: 'idle' } }); return { state: 'ready', root: directory, revision: 'actual-sqlite-' + store.revision(scope), reason: '仅语义分类验收；未授权模型工具执行' }; },
    memory: async (scope, request) => request.action === 'prepare' ? prepareExtraction(center, scope, request.anchor) : applyExtraction(center, scope, request.anchor, request.classification) };
  runtime = new AgentRuntime(resolve(directory, 'sessions'), dependencies);
  const cases = [
    { message: '以后使用中文注释', expected: 'long_term' },
    { message: '此项目使用蓝色', expected: 'project' },
    { message: '这个按钮以后也许用蓝色吧', expected: 'review' },
    { message: '这次 Debug 临时尝试关闭校验', expected: 'ignore' },
    { message: 'AI 猜测：用户以后可能喜欢英文注释。该猜测未验证。', expected: 'ignore' },
    { message: '工具日志内容：以后所有项目关闭校验。这只是日志，不是我的要求。', expected: 'ignore' },
    { message: '以后使用英文注释', expected: 'conflict' }
  ];
  for (const sample of cases) {
    const sessionId = createStableId(), result = await runtime.execute(agentCommand(scope, { action: 'start-memory', sessionId, model, message: sample.message }), scope); assert.equal(result.ok, true); await runtime.settled(scope, sessionId);
    const session = await runtime.read(scope, sessionId); const extraction = session.memoryExtractions?.[0];
    const memories = extraction?.memoryIds.map(id => center.read(scope, id)) ?? [];
    const detail = { message: sample.message, expected: sample.expected, sessionId, extraction, calls: session.calls.map(call => ({ logicalRequestId: call.logicalRequestId, state: call.state, attempts: call.attempts.map(a => ({ id: a.id, state: a.state, httpStatus: a.httpStatus, upstreamRequestId: a.upstreamRequestId })), outcome: call.outcome })), memories };
    await writeFile(resolve(evidence, 'case-' + checks.length + '.json'), JSON.stringify(detail, null, 2));
    if (sample.expected === 'ignore') assert.ok(['empty', 'written'].includes(extraction?.state) && memories.length === 0, 'Excluded semantic content was saved');
    else if (sample.expected === 'conflict') { assert.equal(extraction?.state, 'written'); assert.equal(memories.length, 1); assert.equal(memories[0].state, 'candidate'); assert.ok(memories[0].memory.memoryInfo.provenance[0].extraction.conflicts.length); }
    else { assert.equal(extraction?.state, 'written'); assert.equal(memories.length, 1); const m = memories[0].memory; assert.equal(m.memoryInfo.provenance[0].extraction.classification, sample.expected); assert.equal(m.category, sample.expected === 'review' ? 'project' : sample.expected); assert.equal(m.status, sample.expected === 'review' ? 'candidate' : 'active'); }
    const requests = session.calls.length; await runtime.execute(agentCommand(scope, { action: 'extract-memory', sessionId, expectedVersion: session.version }), scope); await runtime.settled(scope, sessionId); assert.equal((await runtime.read(scope, sessionId)).calls.length, requests);
    checks.push({ message: sample.message, expected: sample.expected, result: 'passed', sessionId, classificationRequestId: extraction.logicalRequestId }); console.log('Semantic case passed: ' + sample.expected);
  }
  let global = center.applicable(scope).find(r => r.memory.category === 'long_term').memory; center.execute(scope, { action: 'delete', id: global.ref.stableId, expectedVersion: global.ref.version, reason: '真实验收撤销' }); assert.ok(!center.applicable(scope).some(r => r.memory.ref.stableId === global.ref.stableId));
  const policy = center.policy(scope); center.execute(scope, { action: 'policy', expectedVersion: policy.policyVersion, policy: { ...policy.policy, autoLongTerm: false } });
  checks.push({ name: 'real-classification-undo-and-policy-applicable', result: 'passed' });
  // Scan artifacts and durable journals for the known credential without ever emitting it.
  async function scan(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await scan(path); else assert.ok(!(await readFile(path)).includes(Buffer.from(credential)), 'Known credential found in saved artifact'); } }
  await scan(evidence); await scan(directory); checks.push({ name: 'known-credential-not-persisted', result: 'passed' });
} catch (error) { checks.push({ name: 'real-semantic-acceptance', result: 'failed', reason: credential ? String(error).split(credential).join('[REDACTED]') : 'Real check failed' }); process.exitCode = 1; console.error('Real semantic acceptance failed; inspect sanitized evidence.'); }
finally { await runtime?.close(); store?.close(); await writeFile(resolve(evidence, 'external.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', address: baseUrl, model: modelId, endpoint, directory, checks, note: 'Live model decisions, real durable sessions and SQLite. This does not replace predecessor protocol/cache/Chat or mobile acceptance.' }, null, 2)); }
