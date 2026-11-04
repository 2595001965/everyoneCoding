import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { memoryCommand, executeMemory } from '../../packages/memory/dist/service.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { entitySchema } from '../../packages/contracts/dist/index.js';
import { createStableId, entityReferences } from '../../packages/domain/dist/index.js';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve('artifacts/evidence/current/memory'); const results = [];
await mkdir(evidence, { recursive: true });
async function fixture() {
  const path = resolve(await mkdtemp(resolve(tmpdir(), 'everyonecode-memory-')), 'local.sqlite'); const store = new LocalStore(path);
  const identity = store.createIdentity('记忆验收'); const project = store.createProject(identity.ref.stableId, '三端记忆');
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const center = new MemoryCenter(store); const docs = new DocumentCenter(store);
  const act = payload => center.execute(scope, payload);
  const create = (category, name = category, body = '手工规则', objects = []) => act({ action: 'create', category, name, body, objects }).current.memory;
  const action = (memory, action, extra = {}) => act({ action, id: memory.ref.stableId, expectedVersion: memory.ref.version, ...extra }).current.memory;
  const target = (kind, name = '同名对象', extra = {}) => { const entity = { schemaVersion: 1, ref: { ...scope, kind, stableId: createStableId(), version: 1 }, name, ...(kind === 'page' ? { target: 'web', route: '/' } : kind === 'feature' ? { description: '' } : { dependencies: [], objects: [], status: 'pending' }), ...extra }; store.save(scope, { entity, expectedVersion: 0 }); return entity; };
  return { store, center, docs, scope, path, act, create, action, target };
}
async function verify(name, work) { await test(name, async () => { const f = await fixture(); try { await work(f); results.push({ name, result: 'passed' }); } finally { f.store.close(); } }); }
await verify('five categories require real targets; applicable memory and all reads/searches remain scoped to identity/project', ({ center, store, scope, create, action, target }) => {
  const page = target('page'); const feature = target('feature'); const memories = [];
  for (const category of ['long_term', 'project', 'feature', 'page', 'problem']) {
    const objects = category === 'page' || category === 'problem' ? [page.ref] : category === 'feature' ? [feature.ref] : [];
    memories.push(action(create(category, category, '中文登录约束' + category, objects), 'confirm'));
  }
  assert.equal(center.applicable(scope, [page.ref, feature.ref]).length, 5); assert.equal(center.applicable(scope).length, 2);
  const other = store.createProject(scope.identityId, '无关项目'); const b = { ...scope, projectId: other.ref.stableId };
  assert.equal(center.execute(b, { action: 'list', query: '登录' }).memories.length, 1); assert.equal(center.applicable(b).length, 1);
  for (const m of memories.slice(1)) assert.throws(() => center.read(b, m.ref.stableId), /unavailable/);
  const identity = store.createIdentity('其他身份'); const c = { identityId: identity.ref.stableId, projectId: null };
  assert.equal(center.execute(c, { action: 'list' }).memories.length, 0); assert.throws(() => center.read(c, memories[0].ref.stableId), /unavailable/);
  assert.throws(() => center.execute(scope, { action: 'create', category: 'page', name: '错误', body: '', objects: [feature.ref] }), /matching actual object/);
  const unbound = create('page'); assert.throws(() => action(unbound, 'confirm'), /Select actual/);
  assert.equal(center.read(scope, unbound.ref.stableId).state, 'candidate');
  store.archive(scope, { kind: 'page', stableId: page.ref.stableId }, page.ref.version, true);
  assert.equal(center.read(scope, memories[3].ref.stableId).state, 'stale'); assert.match(center.read(scope, memories[3].ref.stableId).targetReason, /unavailable/);
  assert.equal(center.applicable(scope).some(r => r.memory.ref.stableId === memories[3].ref.stableId), false);
});
await verify('many-to-many document links expire on version/name/location/unavailability; refresh never replaces manual content', ({ docs, center, store, scope, create, action, path }) => {
  let doc = docs.create(scope, '需求', 'requirements', '原文段落\n\n手工正文之外', 'text');
  let a = action(create('project'), 'link', { document: doc.ref }); let b = action(create('problem'), 'link', { document: doc.ref });
  a = action(a, 'confirm'); const linkId = a.memoryInfo.links[0].id; const originalVersion = a.ref.version;
  doc = docs.edit(scope, doc.ref.stableId, doc.ref.version, '移动后的资料名称', '新的原文段落', '真实文档更新');
  const expired = center.read(scope, a.ref.stableId); assert.equal(expired.state, 'stale'); assert.equal(expired.memory.body, '手工规则'); assert.equal(expired.memory.memoryInfo.links[0].excerpt, '原文段落\n\n手工正文之外');
  assert.equal(center.read(scope, b.ref.stableId).state, 'stale'); assert.equal(center.applicable(scope).length, 0);
  const reopen = new LocalStore(path); try { assert.equal(new MemoryCenter(reopen).read(scope, a.ref.stableId).state, 'stale'); } finally { reopen.close(); }
  a = action(a, 'refresh', { linkId }); assert.equal(a.body, '手工规则'); assert.equal(a.memoryInfo.links[0].excerpt, '新的原文段落'); assert.equal(a.memoryInfo.links[0].document.version, doc.ref.version);
  a = action(a, 'confirm'); store.setPath(scope, { kind: 'document', stableId: doc.ref.stableId }, 'docs/移动.txt', 0);
  assert.equal(center.read(scope, a.ref.stableId).state, 'stale'); a = action(a, 'refresh', { linkId }); assert.equal(a.memoryInfo.links[0].path, 'docs/移动.txt');
  store.archive(scope, { kind: 'document', stableId: doc.ref.stableId }, doc.ref.version, true);
  assert.equal(center.read(scope, a.ref.stableId).links[0].state, 'unavailable'); assert.throws(() => action(a, 'refresh', { linkId }), /unavailable/);
  assert.equal(store.historyVersion(scope, { kind: 'memory', stableId: a.ref.stableId }, originalVersion).entity.memoryInfo.links[0].excerpt, '原文段落\n\n手工正文之外');
  assert.ok(entityReferences(b).some(r => r.kind === 'document' && r.stableId === doc.ref.stableId));
});
await verify('stable paragraph references relocate on moves and refuse changed/deleted/ambiguous anchors without changing old excerpts', ({ docs, center, scope, create, action }) => {
  let doc = docs.create(scope, '段落资料', 'other', '第一段\n\n第二段', 'text'); const anchorId = doc.documentInfo.anchors[0].id;
  let m = action(create('project'), 'link', { document: doc.ref, anchorId }); const linkId = m.memoryInfo.links[0].id;
  doc = docs.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '第二段\n\n第一段', '移动');
  assert.equal(center.read(scope, m.ref.stableId).state, 'stale'); m = action(m, 'refresh', { linkId }); assert.equal(m.memoryInfo.links[0].anchorId, anchorId); assert.equal(m.memoryInfo.links[0].excerpt, '第一段');
  doc = docs.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '第一段\n\n第一段', '歧义');
  assert.throws(() => action(m, 'refresh', { linkId }), /ambiguous/); assert.equal(center.read(scope, m.ref.stableId).memory.memoryInfo.links[0].excerpt, '第一段');
  assert.throws(() => action(m, 'link', { document: doc.ref, anchorId: doc.documentInfo.anchors.find(a => a.state === 'ambiguous').id }), /ambiguous/);
});
await verify('global preference body is identity-wide but project document excerpts are never revealed in another project or export', ({ docs, center, store, scope, create, action }) => {
  const doc = docs.create(scope, '项目私有文档', 'other', '项目独有秘密业务信息', 'text');
  let global = action(create('long_term', '长期偏好', '使用中文'), 'link', { document: doc.ref }); global = action(global, 'confirm');
  const otherProject = store.createProject(scope.identityId, '项目B'); const b = { ...scope, projectId: otherProject.ref.stableId };
  const view = center.read(b, global.ref.stableId); assert.equal(view.memory.body, '使用中文'); assert.equal(view.links.length, 0); assert.equal(view.memory.memoryInfo.links.length, 0);
  const exported = center.execute(b, { action: 'export', ids: [global.ref.stableId] }).exported; assert.ok(!exported.includes('项目独有秘密业务信息')); assert.ok(!exported.includes(doc.ref.stableId));
  global = action(global, 'exclude', { included: true, excludedProjects: [b.projectId] }); assert.equal(center.applicable(b).length, 0); assert.equal(center.applicable(scope).length, 1);
});
await verify('delete/recover/restore/merge preserve immutable histories and actual SQLite conflict rejects both writes atomically', ({ path, center, store, scope, create, action, docs }) => {
  let a = create('project', '当前规则', '旧规则'); let b = create('project', '候选规则', '新规则'); const original = structuredClone(a);
  const doc = docs.create(scope, '候选来源', 'other', '可追溯来源', 'text'); b = action(b, 'link', { document: doc.ref });
  a = action(a, 'delete', { reason: '明确删除' }); assert.equal(center.read(scope, a.ref.stableId).state, 'deleted');
  a = action(a, 'recover', { reason: '撤销本次删除' }); assert.equal(a.status, 'candidate'); assert.equal(a.memoryInfo.deleted, false);
  const other = new LocalStore(path); let changed;
  try { changed = new MemoryCenter(other).execute(scope, { action: 'edit', id: b.ref.stableId, expectedVersion: b.ref.version, name: b.name, body: '第二连接规则', objects: [], reason: '并发' }).current.memory; } finally { other.close(); }
  const rev = store.revision(scope); assert.throws(() => action(a, 'resolve-conflict', { otherId: b.ref.stableId, otherVersion: b.ref.version, choice: 'merge', body: '合并', reason: '冲突' }), /changed in another window/); assert.equal(store.revision(scope), rev); assert.equal(center.read(scope, a.ref.stableId).memory.ref.version, a.ref.version);
  a = action(a, 'resolve-conflict', { otherId: changed.ref.stableId, otherVersion: changed.ref.version, choice: 'merge', body: '明确合并两套规则', reason: '合并原因' });
  assert.equal(a.memoryInfo.links.length, 1); assert.equal(center.read(scope, b.ref.stableId).state, 'archived'); assert.equal(a.memoryInfo.provenance.at(-1).related.version, changed.ref.version);
  a = action(a, 'restore', { version: 1, reason: '恢复原始规则' }); assert.equal(a.body, original.body); assert.equal(a.status, 'candidate');
  assert.deepEqual(store.historyVersion(scope, { kind: 'memory', stableId: a.ref.stableId }, 1).entity, original);
  for (const choice of ['keep', 'overwrite']) { b = action(center.read(scope, b.ref.stableId).memory, 'recover', { reason: '继续核对' }); a = action(a, 'resolve-conflict', { otherId: b.ref.stableId, otherVersion: b.ref.version, choice, body: '', reason: '选择' }); assert.equal(a.memoryInfo.provenance.at(-1).operation, choice); }
});
await verify('all write paths filter credentials, automatic sources/policy/exclusions are real and settings/history survive reopening', ({ center, store, scope, path, create, action, target, docs }) => {
  const source = target('task', '真实来源任务');
  const auto = { action: 'automatic', category: 'long_term', name: '来源候选', body: '以后使用中文', objects: [], source: source.ref };
  let m = center.execute(scope, auto).current.memory; assert.equal(m.status, 'candidate'); assert.equal(m.memoryInfo.provenance[0].source.stableId, source.ref.stableId);
  for (const body of ['密码: supersecret', 'API_KEY = example-secret', 'Bearer abcdefghijklmnop', 'sk-abcdefghijklmnopqrst', '-----BEGIN PRIVATE KEY-----']) {
    const rev = store.revision(scope); assert.throws(() => center.execute(scope, { ...auto, body }), /Credential-like/); assert.equal(store.revision(scope), rev);
    assert.throws(() => action(m, 'edit', { name: m.name, body, objects: [], reason: '编辑' }), /Credential-like/);
  }
  const credentialDoc = docs.create(scope, '含凭据文档', 'other', 'safe\n\npassword: unguessable', 'text');
  assert.throws(() => action(create('project'), 'link', { document: credentialDoc.ref }), /Credential-like/);
  let settings = center.policy(scope); center.execute(scope, { action: 'policy', expectedVersion: settings.policyVersion, policy: { ...settings.policy, autoLongTerm: false } }); assert.throws(() => center.execute(scope, auto), /disabled/);
  const reopened = new LocalStore(path); try { assert.equal(new MemoryCenter(reopened).policy(scope).policy.autoLongTerm, false); } finally { reopened.close(); }
  settings = center.policy(scope); center.execute(scope, { action: 'policy', expectedVersion: settings.policyVersion, policy: { ...settings.policy, autoLongTerm: true, excludedProjects: [scope.projectId] } }); assert.throws(() => center.execute(scope, { ...auto, category: 'project' }), /disabled/);
  assert.throws(() => center.execute(scope, { ...auto, source: { ...source.ref, stableId: createStableId() } }), /unavailable/);
  m = action(m, 'delete', { reason: '撤销自动写入' }); assert.equal(m.memoryInfo.provenance[0].operation, 'automatic'); assert.equal(m.memoryInfo.provenance.at(-1).operation, 'delete'); assert.equal(create('project').status, 'candidate');
});
await verify('history beyond UI window, scope limits, precise export and strict/future metadata preserve original data', ({ center, store, scope, create, action, path }) => {
  let m = create('project'); const original = structuredClone(m);
  for (let i = 0; i < 205; i++) m = action(m, 'edit', { name: m.name, body: '迭代' + i, objects: [], reason: '迭代' });
  assert.equal(center.execute(scope, { action: 'history', id: m.ref.stableId, version: 1 }).historical.body, original.body);
  m = action(m, 'restore', { version: 1, reason: '恢复' }); assert.equal(m.ref.version, 207); assert.equal(m.body, original.body);
  const exported = JSON.parse(center.execute(scope, { action: 'export', ids: [m.ref.stableId] }).exported); assert.equal(exported.memories.length, 1); assert.equal(exported.memories[0].memory.memoryInfo.provenance.at(-1).restoredVersion, 1);
  assert.throws(() => center.execute(scope, { action: 'export', ids: [] })); assert.throws(() => entitySchema.parse({ ...m, memoryInfo: { ...m.memoryInfo, schemaVersion: 2 } }));
  assert.throws(() => center.execute(scope, { action: 'list', extra: true })); assert.throws(() => center.execute({}, { action: 'list' }));
  const reopened = new LocalStore(path); try { assert.equal(new MemoryCenter(reopened).read(scope, m.ref.stableId).memory.body, original.body); } finally { reopened.close(); }
  assert.equal(store.history(scope, { kind: 'memory', stableId: m.ref.stableId }).length, 200);
});
await verify('actual worker and service use active scope, shared payload/version/correlation contracts and persisted memory', async ({ center, scope, path }) => {
  const command = memoryCommand(scope, { action: 'create', category: 'project', name: 'worker记忆', body: '真实持久内容', objects: [] });
  const wrong = memoryCommand({ ...scope, projectId: scope.identityId }, { action: 'list' }); assert.equal(executeMemory(center, scope, wrong).ok, false);
  const invalid = memoryCommand(scope, { action: 'list' }); invalid.payload.extra = 1; assert.equal(executeMemory(center, scope, invalid).ok, false);
  const worker = new Worker(new URL('../../apps/desktop/dist/node/storage-worker.js', import.meta.url), { workerData: { databasePath: path } });
  const send = command => new Promise((accept, reject) => { const id = createStableId(); const timer = setTimeout(() => { worker.off('message', onMessage); reject(new Error('timeout')); }, 5000); const onMessage = message => { if (message.id === id) { clearTimeout(timer); worker.off('message', onMessage); accept(message); } }; worker.on('message', onMessage); worker.postMessage({ id, sessionId: 1, initialScope: scope, command }); });
  try { const result = (await send(command)).value; assert.equal(result.ok, true); assert.equal(result.commandId, command.commandId); assert.equal(center.read(scope, result.value.current.memory.ref.stableId).memory.body, '真实持久内容'); assert.equal((await send(wrong)).value.ok, false); } finally { await worker.terminate(); }
});
await writeFile(resolve(evidence, 'memory-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results }, null, 2) + '\n');
