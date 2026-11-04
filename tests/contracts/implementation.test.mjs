import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { implementationFixture } from '../fixtures/implementation.mjs';
import { implementationCommand, requestSchema, receiptSchema } from '../../packages/implementation-engine/dist/protocol.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { openRepository } from '../../templates/fastify-backend/repository.mjs';
import { createBusinessServer } from '../../templates/fastify-backend/server.mjs';
import { ProviderRepository, executeProviders } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { SecretVault } from '../../packages/secrets/dist/index.js';
import { OpenAIHost } from '../../apps/desktop/dist/node/openai-host.js';
import { executeImplementation } from '../../apps/desktop/dist/node/implementation-host.js';
import { serverFixture, send, until } from '../fixtures/agent.mjs';

test('object-scoped freeze, strict output, ChangeSet and actual Runtime verification remain separate', async () => {
  const f = await implementationFixture();
  try {
    const original = await readFile(resolve(f.source, 'server.ts')), fixed = await f.prepare(); let r = fixed.current;
    assert.equal(r.state, 'prepared'); assert.equal(r.task.objects.at(-1).kind, 'element'); assert.equal(r.files[0].hash.length, 64);
    let v = await f.complete(r); assert.equal(v.current.state, 'review');
    await assert.rejects(f.engineAction(r.id, { action: 'generate' }), /新|未知/);
    v = await f.engineAction(r.id, { action: 'draft', checks: [{ name: '实际Node语法检查', tool: 'node', argv: ['--check', 'route.mjs'], timeoutMs: 10000 }] });
    assert.equal(v.current.state, 'drafted'); assert.equal(v.changes.phase, 'draft'); assert.equal((await f.planCall({ action: 'read', id: f.planId })).current.progress.accepted, 0);
    v = await f.engineAction(r.id, { action: 'apply', automatic: false }); assert.equal(v.current.state, 'applied'); assert.deepEqual(await readFile(resolve(f.source, 'server.ts')), original);
    assert.equal(v.plan.current.progress.generated, 1); assert.equal(v.plan.current.progress.accepted, 0);
    const change = v.changes.current.ref;
    const failed = await f.proof(f.planId, f.task.id, f.task.acceptance[0].id, change, 9); assert.equal(failed.current.statuses.find(s => s.id === f.task.id).state, 'failed');
    // Re-link the same applied product permits a corrected real check; it cannot invent a successful job.
    await f.action(f.planId, { action: 'link-change', taskId: f.task.id, change });
    for (const criterion of f.task.acceptance) await f.proof(f.planId, f.task.id, criterion.id, change);
    assert.equal((await f.planCall({ action: 'read', id: f.planId })).current.statuses.find(s => s.id === f.task.id).state, 'accepted');
    await assert.rejects(f.engineAction(r.id, { action: 'verify', criterionId: f.task.acceptance[0].id, jobId: createStableId() }), /实际|Runtime/);
    receiptSchema.parse(v.current); assert.ok(await readFile(resolve(f.directory, 'storage/implementation', f.scope.identityId, f.scope.projectId, r.id + '.v1.json')));
  } finally { await f.close(); }
});

test('unknown business requirements and frontend-only choice never fabricate an endpoint', async () => {
  const f = await implementationFixture(); try {
    let v = await f.prepare({ backend: 'unspecified', rules: '' }); assert.equal(v.current.state, 'waiting_input'); await assert.rejects(f.engineAction(v.current.id, { action: 'generate' }), /冻结|新/);
    v = await f.prepare({ backend: 'none', rules: '' }); const o = f.output(v.current); let result = await f.complete(v.current, o); assert.equal(result.current.state, 'invalid');
    o.backend = false; o.routes = []; o.proposal.files = o.proposal.files.filter(p => !v.current.backendFiles.includes(p.path));
    result = await f.engineAction(v.current.id, { action: 'correct', raw: JSON.stringify(o) }); assert.equal(result.current.state, 'review');
    result = await f.engineAction(v.current.id, { action: 'draft', checks: [] }); assert.ok(result.changes.items.every(p => !v.current.backendFiles.includes(p.label)));
  } finally { await f.close(); }
});

test('public protocol denies forged model completion, foreign scope, future version and commands in model output', async () => {
  const f = await implementationFixture(); try {
    const r = (await f.prepare()).current;
    assert.throws(() => requestSchema.parse({ action: 'receive', id: r.id, state: 'completed', raw: '{}', reason: 'forged' }));
    let c = implementationCommand(f.scope, { action: 'read', id: r.id }); c = { ...c, identityId: createStableId() }; assert.equal((await f.engine.execute(c, f.scope)).ok, false);
    assert.throws(() => implementationCommand(f.scope, { action: 'read', id: r.id, extra: true }));
    const future = { ...implementationCommand(f.scope, { action: 'read' }), protocolVersion: { major: 9, minor: 0 } }; await assert.rejects(f.engine.execute(future, f.scope));
    const o = f.output(r); o.proposal.checks = [{ name: '不能自动执行模型命令', tool: 'node', argv: ['-e', 'process.exit(99)'], timeoutMs: 1000 }]; assert.equal((await f.complete(r, o)).current.state, 'invalid');
    assert.equal(f.runner.store.list(f.scope).length, 0);
  } finally { await f.close(); }
});

test('changed source, out-of-scope patches and stale plan are rejected without overwriting user bytes', async () => {
  const f = await implementationFixture(); try {
    const r = (await f.prepare()).current, o = f.output(r); o.proposal.files.push({ path: 'unrelated.mjs', operation: 'create', content: 'export const bad=1;' });
    assert.equal((await f.complete(r, o)).current.state, 'invalid');
    await f.engineAction(r.id, { action: 'correct', raw: JSON.stringify(f.output(r)) });
    await writeFile(resolve(f.source, 'behavior.mjs'), 'export const userEdit = "keep";\n');
    await assert.rejects(f.engineAction(r.id, { action: 'draft', checks: [] }), /基线|源码|来源|范围/);
    assert.equal(await readFile(resolve(f.source, 'behavior.mjs'), 'utf8'), 'export const userEdit = "keep";\n');
    assert.equal((await f.engineCall({ action: 'read', id: r.id })).current.state, 'review');
  } finally { await f.close(); }
});

test('invalid output preserves original response, revisions use CAS, and questions cannot carry patches', async () => {
  const f = await implementationFixture(); try {
    const r = (await f.prepare()).current; await f.engineAction(r.id, { action: 'generate' });
    let v = await f.engineCall({ action: 'receive', id: r.id, state: 'completed', raw: 'not-json', reason: 'explicit malformed fixture' }, true); assert.equal(v.current.state, 'invalid');
    await assert.rejects(f.engineCall({ action: 'correct', id: r.id, expectedVersion: r.version, raw: JSON.stringify(f.output(r)) }), /另一|修改/);
    v = await f.engineAction(r.id, { action: 'correct', raw: JSON.stringify(f.output(r)) }); assert.equal(v.current.originalRaw, 'not-json'); assert.equal(v.current.corrected, true);
    const o = f.output(r); o.questions = ['谁有创建权限？']; await assert.rejects(f.engineAction(r.id, { action: 'correct', raw: JSON.stringify(o) }), /问题/);
    o.proposal.files = []; v = await f.engineAction(r.id, { action: 'correct', raw: JSON.stringify(o) }); assert.equal(v.current.state, 'waiting_input'); await assert.rejects(f.engineAction(r.id, { action: 'draft', checks: [] }));
  } finally { await f.close(); }
});

test('cancel and unknown requests persist without replay or side effects through a service reopen', async () => {
  const f = await implementationFixture(); try {
    const r = (await f.prepare()).current; await f.engineAction(r.id, { action: 'generate' });
    const v = await f.engineCall({ action: 'receive', id: r.id, state: 'unknown', raw: '', reason: 'transport disconnected after intent' }, true);
    assert.equal(v.current.state, 'unknown'); await assert.rejects(f.engineAction(r.id, { action: 'generate' }));
    const { ImplementationEngine } = await import('../../packages/implementation-engine/dist/index.js');
    const reopened = new ImplementationEngine(f.planner, f.contexts, f.changes, f.engine.directory); assert.equal((await reopened.view(f.scope, r.id)).current.state, 'unknown');
    assert.equal(f.runner.store.list(f.scope).length, 0);
  } finally { await f.close(); }
});

test('real template HTTP validation and persistent business repository reject bad origin and stale data', async () => {
  const f = await implementationFixture(); let app, repo; try {
    const db = resolve(f.directory, 'business.sqlite'); repo = openRepository(db); const item = repo.create('items', { title: '保存真实数据' }); repo.close(); repo = openRepository(db); assert.equal(repo.get('items', item.id).value.title, '保存真实数据');
    repo.update('items', item.id, 1, { title: '修改业务规则后的记录' }); assert.throws(() => repo.update('items', item.id, 1, {}), /changed/);
    app = await createBusinessServer({ origins: ['http://localhost:4200'], register: server => server.get('/items', async () => repo.list('items')) }); await app.listen({ host: '127.0.0.1', port: 0 });
    const address = 'http://127.0.0.1:' + app.server.address().port;
    assert.equal((await (await fetch(address + '/items')).json())[0].version, 2); assert.equal((await fetch(address + '/items', { headers: { origin: 'https://unexpected.example' } })).status, 403);
  } finally { await app?.close(); repo?.close(); await f.close(); }
});

test('concurrent reads during provider journal creation cannot turn an active request into unknown', async () => {
  const f = await implementationFixture(); let release, pending; const gate = new Promise(resolve => { release = resolve; }); let resolves = 0, value;
  const upstream = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: JSON.stringify(value) }));
  const repository = new ProviderRepository(f.store), p = repository.execute(f.scope, { action: 'save-provider', name: '只用于时序协议测试', source: 'direct', endpointTypes: ['openai-chat'], expectedVersion: 0, settings: { schemaVersion: 1, baseUrl: upstream.address, authentication: 'none', timeoutMs: 10000, retries: 0, parameters: { maxOutputTokens: 1024 } } }).providers[0];
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'unknown', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const model = repository.execute(f.scope, { action: 'save-model', providerId: p.ref.stableId, name: 'protocol-race', modelId: 'protocol-race', endpointType: 'openai-chat', expectedVersion: 0, contextLimit: { status: 'unknown', reason: '本地协议样本' }, settings }).models[0].model;
  const openai = new OpenAIHost(new SecretVault(resolve(f.directory, 'unused-no-auth'), { isEncryptionAvailable: () => false }), resolve(f.directory, 'providers/calls'));
  try {
    const r = (await f.prepare({ model })).current; value = f.output(r);
    const providers = async c => { if (c.payload.action === 'resolve' && ++resolves === 2) await gate; return executeProviders(repository, f.scope, c); };
    const exchange = c => f.engine.execute(c, f.scope, c.payload.action === 'receive');
    const call = payload => executeImplementation(1, implementationCommand(f.scope, payload), exchange, providers, openai, undefined);
    pending = call({ action: 'generate', id: r.id, expectedVersion: r.version });
    await until(async () => (await f.engine.view(f.scope, r.id)).current.state === 'running');
    const during = await call({ action: 'read', id: r.id }); assert.equal(during.ok, true); assert.equal(during.value.current.state, 'running'); assert.equal(upstream.seen.length, 0);
    release(); assert.equal((await pending).ok, true);
    await until(async () => (await call({ action: 'read', id: r.id })).value.current.state === 'review'); assert.equal(upstream.seen.length, 1);
  } finally { release(); await pending; openai.close(1); await upstream.close(); await f.close(); }
});

test('real failed validation rolls back files, and explicit reconciliation never replays an application', async () => {
  const f = await implementationFixture(); try {
    const before = await readFile(resolve(f.source, 'behavior.mjs')), r = (await f.prepare()).current; await f.complete(r);
    await f.engineAction(r.id, { action: 'draft', checks: [{ name: '实际非零校验', tool: 'node', argv: ['-e', 'process.exit(7)'], timeoutMs: 10000 }] });
    await assert.rejects(f.engineAction(r.id, { action: 'apply', automatic: false }), /验证未通过/);
    let v = await f.engineCall({ action: 'read', id: r.id }); assert.equal(v.current.state, 'failed'); assert.equal(v.changes.phase, 'recovered'); assert.deepEqual(await readFile(resolve(f.source, 'behavior.mjs')), before);
    const jobs = f.runner.store.list(f.scope).length; v = await f.engineAction(r.id, { action: 'reconcile', changeId: v.current.changeId }); assert.equal(v.current.state, 'failed'); assert.equal(f.runner.store.list(f.scope).length, jobs);
    assert.deepEqual(await readFile(resolve(f.source, 'behavior.mjs')), before); await assert.rejects(f.engineAction(r.id, { action: 'apply', automatic: false }), /恢复|建立|重复/);
  } finally { await f.close(); }
});

test('reconciliation keeps the recorded ChangeSet identity even when another draft has identical patches', async () => {
  const f = await implementationFixture();
  try {
    const r = (await f.prepare()).current;
    await f.complete(r);
    const drafted = await f.engineAction(r.id, { action: 'draft', checks: [] });
    const originalId = drafted.current.changeId;
    const duplicate = await f.changes.plan(f.scope, f.output(r).proposal);
    assert.notEqual(duplicate.current.ref.stableId, originalId);
    assert.deepEqual(duplicate.current.filePatches, drafted.changes.current.filePatches);
    const sourceBefore = await readFile(resolve(f.source, 'behavior.mjs'));
    const jobsBefore = f.runner.store.list(f.scope).length;
    await assert.rejects(f.engineAction(r.id, { action: 'reconcile', changeId: duplicate.current.ref.stableId }), /原变更集|已记录/);
    const { ImplementationEngine } = await import('../../packages/implementation-engine/dist/index.js');
    const reopened = new ImplementationEngine(f.planner, f.contexts, f.changes, f.engine.directory);
    const saved = (await reopened.view(f.scope, r.id)).current;
    assert.equal(saved.changeId, originalId);
    assert.equal(saved.version, drafted.current.version);
    const reconciled = await f.engineAction(r.id, { action: 'reconcile', changeId: originalId });
    assert.equal(reconciled.current.changeId, originalId);
    assert.equal(reconciled.current.state, 'drafted');
    assert.deepEqual(await readFile(resolve(f.source, 'behavior.mjs')), sourceBefore);
    assert.equal(f.runner.store.list(f.scope).length, jobsBefore);
    assert.equal(reconciled.plan.current.progress.generated, 0);
  } finally { await f.close(); }
});
