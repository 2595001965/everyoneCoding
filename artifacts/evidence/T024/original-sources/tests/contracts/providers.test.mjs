import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ProviderRepository, executeProviders } from '../../packages/providers/dist/index.js';
import { providerCommand, requestSchema, remoteDefaultsSchema } from '../../packages/providers/dist/protocol.js';
import { defaultModelSettings, entitySchemas, providerSettingsSchema, contractEnvelopeSchema } from '../../packages/contracts/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/providers');
const settings = (url = 'http://127.0.0.1:43199/v1') => ({ schemaVersion: 1, baseUrl: url, authentication: 'none', timeoutMs: 1000, retries: 0, parameters: {} });
async function fixture() { await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T012-repo-')); const database = resolve(directory, 'models.sqlite'); const store = new LocalStore(database); const identityId = store.createIdentity('渠道测试').ref.stableId; const user = { identityId, projectId: null }; const scope = { identityId, projectId: store.createProject(identityId, '真实三端范围').ref.stableId }; return { store, user, scope, database, repo: new ProviderRepository(store) }; }
function provider(repo, scope, name) { return repo.execute(scope, { action: 'save-provider', expectedVersion: 0, name, source: 'direct', endpointTypes: ['openai-chat', 'openai-responses'], settings: settings() }).providers.find(p => p.name === name); }
function model(repo, scope, providerId) { return repo.execute(scope, { action: 'save-model', expectedVersion: 0, providerId, modelId: 'same-model', name: '同名模型', endpointType: 'openai-chat', contextLimit: { status: 'unknown', reason: '供应商尚未声明' }, settings: defaultModelSettings() }).models.find(m => m.model.providerId === providerId); }
test('local Provider/Model pairs persist across real SQLite reopen; aliases, unknown values, defaults, pinning and identity isolation', async () => {
  const f = await fixture(); const { repo, store, scope, user, database } = f;
  try {
    const a = provider(repo, scope, '渠道 A'); const b = provider(repo, scope, '渠道 B'); const ma = model(repo, scope, a.ref.stableId); const mb = model(repo, scope, b.ref.stableId);
    assert.notEqual(ma.ref.stableId, mb.ref.stableId); assert.equal(repo.view(scope).models.length, 2);
    assert.throws(() => model(repo, scope, a.ref.stableId), /已有此模型/);
    repo.execute(scope, { action: 'set-default', layer: 'user', model: ma.model, expectedVersion: repo.view(scope).userVersion });
    assert.equal(repo.resolve(scope).layer, 'user'); assert.equal(repo.resolve(scope).model.model.providerId, a.ref.stableId);
    repo.execute(scope, { action: 'set-default', layer: 'project', model: mb.model, expectedVersion: repo.view(scope).projectVersion });
    assert.equal(repo.resolve(scope).layer, 'project'); assert.equal(repo.resolve(user).layer, 'user');
    const pin = repo.resolve(scope, ma.model); assert.equal(pin.layer, 'session'); const pinned = JSON.stringify(pin);
    const changed = repo.execute(scope, { action: 'save-provider', id: a.ref.stableId, expectedVersion: a.ref.version, name: '渠道 A 修改', source: 'relay', endpointTypes: a.endpointTypes, settings: settings('http://127.0.0.1:43200/v1') }).providers.find(p => p.ref.stableId === a.ref.stableId);
    assert.equal(JSON.stringify(pin), pinned); assert.equal(repo.resolve(scope, ma.model).provider.settings.baseUrl, 'http://127.0.0.1:43200/v1');
    assert.throws(() => repo.execute(scope, { action: 'save-provider', id: a.ref.stableId, expectedVersion: a.ref.version, name: '旧版本', source: 'direct', endpointTypes: a.endpointTypes, settings: settings() }), /version|changed/i);
    const other = { identityId: store.createIdentity('其他身份').ref.stableId, projectId: null }; assert.equal(repo.view(other).providers.length, 0); assert.throws(() => repo.provider(other, a.ref.stableId));
    const wrong = executeProviders(repo, scope, providerCommand(other, { action: 'read' })); assert.equal(wrong.ok, false);
    const editedMetadata = defaultModelSettings(); editedMetadata.outputLimit = { status: 'declared', value: 2048 }; editedMetadata.budget = { status: 'declared', amount: '12.340001', currency: 'USD', period: 'month' };
    const latest = repo.view(scope).models.find(m => m.ref.stableId === ma.ref.stableId);
    repo.execute(scope, { action: 'save-model', id: latest.ref.stableId, expectedVersion: latest.ref.version, providerId: a.ref.stableId, modelId: latest.model.modelId, name: latest.name, endpointType: 'openai-chat', contextLimit: latest.contextLimit, settings: editedMetadata });
    const before = repo.view(scope); store.close(); const reopened = new LocalStore(database); try { const actual = new ProviderRepository(reopened).view(scope); assert.deepEqual(actual, before); assert.equal(actual.models[0].contextLimit.status, 'unknown'); assert.equal(actual.models.find(m => m.ref.stableId === ma.ref.stableId).settings.budget.amount, '12.340001'); } finally { reopened.close(); }
    await mkdir(evidence, { recursive: true }); await writeFile(resolve(evidence, 'provider-tests.json'), JSON.stringify({ result: 'passed', database, identityId: scope.identityId, sameModelPair: [ma.model, mb.model], pinnedConfigVersion: pin.provider.configVersion, changedConfigVersion: changed.configVersion, offlineReopen: true, unknownPreserved: true, isolation: true }, null, 2));
  } finally { try { store.close(); } catch { /* intentionally reopened above */ } }
});
test('remote defaults are a validated injected contract with stale cache and priority; invalid defaults never silently route elsewhere', async () => {
  const { repo, store, scope } = await fixture();
  try { const p = provider(repo, scope, '本地渠道'); const m = model(repo, scope, p.ref.stableId);
    const remote = new ProviderRepository(store, { schemaVersion: 1, state: 'cached', source: 'https://config.example.test', version: 'v1', updatedAt: '2026-10-01T00:00:00.000Z', expiresAt: '2026-10-02T00:00:00.000Z', defaultModel: m.model });
    assert.equal(remote.resolve(scope).layer, 'remote'); assert.equal(remote.resolve(scope).remoteStale, true);
    remote.execute(scope, { action: 'set-default', layer: 'user', model: m.model, expectedVersion: remote.view(scope).userVersion }); assert.equal(remote.resolve(scope).layer, 'user');
    remote.execute(scope, { action: 'archive-provider', providerId: p.ref.stableId, expectedVersion: p.ref.version }); assert.throws(() => remote.resolve(scope), /停用/);
    assert.throws(() => remote.resolve(scope, { ...m.model, endpointType: 'anthropic-messages' }));
  } finally { store.close(); }
});
test('strict contracts reject URL credentials, external plaintext HTTP, fake verified capability and unknown/zero confusion', async () => {
  for (const url of ['http://example.com/v1', 'https://user:password@example.com/v1', 'https://example.com/v1?key=secret', 'file:///private', 'https://example.com/v1#secret']) assert.throws(() => providerSettingsSchema.parse(settings(url)));
  for (const changes of [{ timeoutMs: 99 }, { timeoutMs: 120001 }, { retries: 6 }, { parameters: { apiKey: 'not-storable' } }]) assert.throws(() => providerSettingsSchema.parse({ ...settings(), ...changes }));
  assert.throws(() => requestSchema.parse({ action: 'read', credentialRef: 'unknown' })); assert.throws(() => requestSchema.parse({ action: 'attach-credential' }));
  // Old T002 payloads remain valid; optional metadata never invents capability or a limit.
  const old = JSON.parse(await readFile(resolve(root, 'docs/architecture/contracts-v1.examples.json'), 'utf8')); for (const envelope of old) assert.deepEqual(contractEnvelopeSchema.parse(envelope), envelope);
  assert.throws(() => remoteDefaultsSchema.parse({ schemaVersion: 1, state: 'ready' })); assert.throws(() => remoteDefaultsSchema.parse({ schemaVersion: 1, state: 'not-configured', version: 'fake' }));
  const { repo, store, scope } = await fixture(); try { const p = provider(repo, scope, '严格验证'); const caps = defaultModelSettings(); caps.capabilities.source = 'verified-adapter';
    assert.throws(() => repo.execute(scope, { action: 'save-model', expectedVersion: 0, providerId: p.ref.stableId, modelId: 'fake', name: 'fake', endpointType: 'openai-chat', contextLimit: { status: 'unknown', reason: '未声明' }, settings: caps }), /冒充/);
    assert.throws(() => entitySchemas.model.parse({ schemaVersion: 1 }));
  } finally { store.close(); }
});
