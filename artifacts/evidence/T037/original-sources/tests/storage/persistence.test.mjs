import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, copyFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { LocalStore, StorageError } from '../../packages/storage/dist/index.js';
import { StorageService, storageCommand } from '../../packages/storage/dist/service.js';
import { advanceSavedEntity, createStableId } from '../../packages/domain/dist/index.js';
import { entitySchema } from '../../packages/contracts/dist/index.js';
import { root, run } from '../../tooling/process.mjs';
import { entities, identityId as sampleIdentity, projectId as sampleProject } from '../fixtures/entities.mjs';

const evidence = process.env.EVERYONECODE_STORAGE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_STORAGE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/current/storage'); await mkdir(evidence, { recursive: true });
const runtime = resolve(root, 'artifacts/runtime'); await mkdir(runtime, { recursive: true });
const directory = await mkdtemp(resolve(runtime, 'T003-storage-'));
const results = [];
const key = entity => ({ kind: entity.ref.kind, stableId: entity.ref.stableId });
const scope = entity => ({ identityId: entity.ref.identityId, projectId: entity.ref.projectId });
function entity(context, kind, extra, name = '本地资料') { return entitySchema.parse({ schemaVersion: 1, name, ref: { ...context, kind, stableId: createStableId(), version: 1 }, ...extra }); }
function fixtures(store) {
  const identity = store.createIdentity('甲身份'); const other = store.createIdentity('乙身份');
  const a = store.createProject(identity.ref.stableId, '甲项目一'); const b = store.createProject(identity.ref.stableId, '甲项目二');
  const c = store.createProject(other.ref.stableId, '乙项目一'); const d = store.createProject(other.ref.stableId, '乙项目二');
  return { identity, other, a, b, c, d };
}
test('real SQLite restart preserves all objects, historical relations and paths; atomic failures rollback', async () => {
  const path = resolve(directory, 'objects.sqlite'); let store = new LocalStore(path); const { a } = fixtures(store); const context = scope(a);
  const feature = entity(context, 'feature', { description: '列表功能' });
  const page = entity(context, 'page', { target: 'web', route: '/items' });
  const element = entity(context, 'element', { page: page.ref, displayText: '相同显示文本' });
  const relation = entity(context, 'relation', { relationType: 'feature_page', from: feature.ref, to: page.ref });
  const annotation = entity(context, 'annotation', { objects: [element.ref], body: '保持稳定关联', authorId: context.identityId, source: 'user', createdAt: new Date().toISOString(), status: 'open' });
  const document = entity(context, 'document', { body: '已确认正文', documentType: 'requirements', status: 'confirmed', confirmedVersion: 1 });
  const tasks = entity(context, 'task', { dependencies: [], objects: [page.ref], status: 'running' });
  const variants = ['project', 'feature', 'page', 'problem'].map(category => entity(context, 'memory', { category, body: '登录失败与恢复', objects: [page.ref], source: document.ref, status: 'active' }, category));
  const objects = [relation, element, annotation, tasks, ...variants, document, page, feature];
  store.saveBatch(context, objects.map(value => ({ entity: value, expectedVersion: 0 })));
  const projectPath = 'F:\\workspaces\\事项'; store.setPath(context, key(a), projectPath, 0); store.setPath(context, key(page), 'src/old.tsx', 0);
  const next = { ...advanceSavedEntity(page, 2), name: '新的页面名称' }; store.save(context, { entity: next, expectedVersion: 1 }); store.setPath(context, key(page), 'src/moved.tsx', 1);
  const revision = store.revision(context);
  const missing = entity(context, 'memory', { category: 'project', body: '不应保存', objects: [{ ...page.ref, stableId: createStableId() }], status: 'active' });
  assert.throws(() => store.saveBatch(context, [{ entity: { ...advanceSavedEntity(next, 3), name: '不可提交' }, expectedVersion: 2 }, { entity: missing, expectedVersion: 0 }]), /Referenced object\/version is unavailable/);
  assert.equal(store.revision(context), revision); assert.equal(store.get(context, key(page)).entity.name, next.name); assert.equal(store.get(context, key(missing)), null);
  const before = store.list(context); const refs = store.references(context, key(relation)); store.close();
  store = new LocalStore(path);
  try {
    assert.deepEqual(store.list(context), before); assert.deepEqual(store.references(context, key(relation)), refs);
    assert.equal(store.get(context, key(element)).entity.page.stableId, page.ref.stableId); assert.equal(store.get(context, key(element)).entity.displayText, '相同显示文本');
    assert.equal(store.history(context, key(page)).length, 2); assert.equal(store.get(context, key(tasks)).entity.status, 'running');
    assert.equal(store.paths(context).find(item => item.key.stableId === page.ref.stableId).path, 'src/moved.tsx');
    assert.equal(store.paths(context).find(item => item.key.kind === 'project').path, projectPath);
    results.push({ name: 'restart-stable-ids-relations-history-paths-atomic-rollback', result: 'passed', path, objects: before.length, scope: context });
  } finally { store.close(); }
});
test('two identities and two projects each isolate get/list/search/history/snapshots/paths, reject absent scope and reference leakage', () => {
  const path = resolve(directory, 'isolation.sqlite'); const store = new LocalStore(path);
  try {
    const data = fixtures(store); const contexts = [data.a, data.b, data.c, data.d].map(scope);
    const records = contexts.map((context, i) => entity(context, 'memory', { category: 'project', body: `隔离正文 登录失败 ${i}`, objects: [], status: 'active' }, '共同名称'));
    contexts.forEach((context, i) => { store.save(context, { entity: records[i], expectedVersion: 0 }); store.setPath(context, key(records[i]), `资料/${i}.md`, 0); store.snapshot(context, `快照 ${i}`); });
    for (let i = 0; i < contexts.length; i++) for (let j = 0; j < contexts.length; j++) {
      const context = contexts[i]; assert.equal(store.search(context, '登录失败').length, 1); assert.equal(store.search(context, '登录').length, 1);
      assert.equal(store.list(context, { kind: 'memory' }).length, 1); assert.equal(store.snapshots(context).length, 1); assert.equal(store.paths(context).length, 1);
      assert.equal(store.get(context, key(records[j])) !== null, i === j); assert.equal(store.history(context, key(records[j])).length, i === j ? 1 : 0);
    }
    assert.equal(store.list(scope(data.identity), { kind: 'memory' }).length, 0);
    for (const input of [undefined, {}, { identityId: data.identity.ref.stableId }, { projectId: data.a.ref.stableId }, { identityId: data.other.ref.stableId, projectId: data.a.ref.stableId }, { ...contexts[0], all: true }]) {
      for (const operation of [() => store.list(input), () => store.search(input, '登录'), () => store.history(input, key(records[0])), () => store.snapshots(input), () => store.paths(input)]) assert.throws(operation);
    }
    assert.throws(() => store.save(contexts[0], { entity: records[1], expectedVersion: 0 }), /outside/);
    assert.throws(() => entity(contexts[0], 'annotation', { objects: [records[1].ref], body: '不能越界', authorId: contexts[0].identityId, source: 'user', createdAt: new Date().toISOString(), status: 'open' }), /Reference is outside identity\/project scope/);
    results.push({ name: 'four-scope-isolation-and-no-unscoped-query', result: 'passed', path, combinations: 16 });
  } finally { store.close(); }
});
test('optimistic writers use actual independent connections; archived and restored versions never overwrite history', () => {
  const path = resolve(directory, 'concurrency.sqlite'); const store = new LocalStore(path); const { a } = fixtures(store); const context = scope(a);
  const document = entity(context, 'document', { documentType: 'other', body: '基线', status: 'confirmed', confirmedVersion: 1 }); store.save(context, { entity: document, expectedVersion: 0 });
  const second = new LocalStore(path);
  try {
    const stale = second.get(context, key(document));
    store.save(context, { entity: { ...advanceSavedEntity(document, 2), body: '第一写入者' }, expectedVersion: 1 });
    assert.throws(() => second.save(context, { entity: { ...advanceSavedEntity(stale.entity, 2), body: '第二写入者不能覆盖' }, expectedVersion: 1 }), /Saved version changed/);
    assert.equal(second.get(context, key(document)).entity.body, '第一写入者');
    store.archive(context, key(document), 2, true); assert.equal(store.list(context, { kind: 'document' }).length, 0);
    assert.equal(store.list(context, { kind: 'document', archived: true })[0].entity.ref.version, 3);
    assert.equal(store.search(context, '第一写入者').length, 0); assert.equal(store.search(context, '第一写入者', { archived: true }).length, 1);
    store.archive(context, key(document), 3, false); const restored = store.restoreVersion(context, key(document), 1, 4);
    assert.equal(restored.entity.ref.version, 5); assert.equal(restored.entity.body, '基线'); assert.equal(restored.entity.status, 'review_required');
    assert.deepEqual(store.history(context, key(document)).map(item => item.entity.ref.version), [5, 4, 3, 2, 1]);
    assert.equal(store.search(context, '第一写入者').length, 0); assert.equal(store.search(context, '基线')[0].entity.ref.stableId, document.ref.stableId);
    results.push({ name: 'independent-writer-conflict-archive-version-restore', result: 'passed', path, versions: 5 });
  } finally { second.close(); store.close(); }
});
test('scoped snapshots restore related objects and paths atomically; preserve new versions and other scopes', () => {
  const path = resolve(directory, 'snapshots.sqlite'); const store = new LocalStore(path); const { a, b } = fixtures(store); const context = scope(a);
  try {
    const page = entity(context, 'page', { target: 'android', route: '/items' }); const memory = entity(context, 'memory', { category: 'page', body: '快照基线', objects: [page.ref], status: 'active' });
    store.saveBatch(context, [memory, page].map(value => ({ entity: value, expectedVersion: 0 }))); store.setPath(context, key(page), 'lib/page.dart', 0);
    const snapshot = store.snapshot(context, '恢复基线');
    store.save(context, { entity: { ...advanceSavedEntity(page, 2), name: '修改后' }, expectedVersion: 1 }); store.setPath(context, key(page), 'lib/moved.dart', 1);
    store.archive(context, key(memory), 1, true); const added = entity(context, 'document', { documentType: 'other', body: '后来创建', status: 'draft' }); store.save(context, { entity: added, expectedVersion: 0 });
    const revision = store.revision(context); assert.throws(() => store.restoreSnapshot(context, snapshot.id, revision - 1), /Scope changed/);
    assert.throws(() => store.restoreSnapshot(scope(b), snapshot.id, store.revision(scope(b))), /Snapshot is unavailable/);
    const otherBefore = store.list(scope(b)); store.restoreSnapshot(context, snapshot.id, revision);
    assert.equal(store.get(context, key(page)).entity.name, page.name); assert.equal(store.get(context, key(page)).entity.ref.version, 3);
    assert.equal(store.get(context, key(memory)).archived, false); assert.equal(store.get(context, key(memory)).entity.ref.version, 3);
    assert.equal(store.get(context, key(added)).archived, true); assert.deepEqual(store.list(scope(b)), otherBefore);
    assert.equal(store.paths(context)[0].path, 'lib/page.dart'); assert.equal(store.paths(context)[0].version, 3);
    assert.equal(store.references(context, key(memory))[0].stableId, page.ref.stableId);
    results.push({ name: 'consistent-snapshot-restores-objects-relations-paths', result: 'passed', path, snapshotId: snapshot.id });
  } finally { store.close(); }
});
test('migration exception and actual abrupt process exit keep old data and validated pre-migration copies; applied migrations execute once', async () => {
  const path = resolve(directory, 'migration.sqlite'); let store = new LocalStore(path, { targetVersion: 1 }); const { a } = fixtures(store); const context = scope(a);
  const memory = entity(context, 'memory', { category: 'project', body: '迁移前真实正文', objects: [], status: 'active' }); store.save(context, { entity: memory, expectedVersion: 0 }); store.close();
  assert.throws(() => new LocalStore(path, { onMigrationStep: () => { throw new Error('test injected migration error'); } }), error => error instanceof StorageError && Boolean(error.backup));
  let raw = new DatabaseSync(path); assert.equal(Number(raw.prepare('PRAGMA user_version').get().user_version), 1); assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM migration_history').get().n, 1); raw.close();
  const script = `import { LocalStore } from ${JSON.stringify(new URL('../../packages/storage/dist/index.js', import.meta.url).href)}; new LocalStore(${JSON.stringify(path)}, { onMigrationStep: () => process.exit(77) });`;
  const crashed = await run(process.execPath, ['--input-type=module', '-e', script], { echo: false }); assert.equal(crashed.exitCode, 77);
  const pending = JSON.parse(await readFile(path + '.migration.json', 'utf8')); assert.equal(pending.state, 'migrating');
  assert.equal(createHash('sha256').update(await readFile(pending.backup)).digest('hex'), pending.backupSha256);
  const recoveryPath = resolve(directory, 'old-data-recovered.sqlite'); await copyFile(pending.backup, recoveryPath);
  const old = new LocalStore(recoveryPath, { targetVersion: 1 }); assert.equal(old.get(context, key(memory)).entity.body, memory.body); old.close();
  raw = new DatabaseSync(path); assert.equal(Number(raw.prepare('PRAGMA user_version').get().user_version), 1); raw.close();
  store = new LocalStore(path); assert.equal(store.migration.state, 'recovered'); assert.equal(store.get(context, key(memory)).entity.body, memory.body); assert.equal(store.search(context, '真实正文').length, 1); store.close();
  raw = new DatabaseSync(path); const applied = raw.prepare('SELECT * FROM migration_history ORDER BY version').all(); assert.deepEqual(applied.map(row => Number(row.version)), [1, 2, 3, 4]); raw.close();
  // Simulate the crash window after COMMIT but before the journal status was updated.
  const committed = JSON.parse(await readFile(path + '.migration.json', 'utf8')); await writeFile(path + '.migration.json', JSON.stringify({ ...committed, state: 'migrating' }));
  store = new LocalStore(path); assert.equal(store.migration.state, 'recovered'); store.close();
  raw = new DatabaseSync(path); assert.deepEqual(raw.prepare('SELECT * FROM migration_history ORDER BY version').all(), applied); raw.close();
  results.push({ name: 'real-process-migration-interruption-old-copy-recovery-and-no-repeat', result: 'passed', path, nativeCrashExit: crashed.exitCode, recoveredCopy: recoveryPath, backup: pending.backup, appliedVersions: [1, 2, 3, 4] });
});
test('future/unrecognized formats are refused; corrupt applied migration metadata and secrets do not silently persist', async () => {
  const future = resolve(directory, 'future.sqlite'); let raw = new DatabaseSync(future); raw.exec('PRAGMA user_version=99'); raw.close();
  const hash = createHash('sha256').update(await readFile(future)).digest('hex'); assert.throws(() => new LocalStore(future), /newer/); assert.equal(createHash('sha256').update(await readFile(future)).digest('hex'), hash);
  const unrelated = resolve(directory, 'unrelated.sqlite'); raw = new DatabaseSync(unrelated); raw.exec('CREATE TABLE user_data(x TEXT)'); raw.close(); assert.throws(() => new LocalStore(unrelated), /unrecognized/);
  const path = resolve(directory, 'invalid.sqlite'); const store = new LocalStore(path); const { a } = fixtures(store); const context = scope(a);
  try {
    const secret = entity(context, 'memory', { category: 'project', body: 'sk-' + 'x'.repeat(24), objects: [], status: 'active' }); assert.throws(() => store.save(context, { entity: secret, expectedVersion: 0 }), /Credentials/); assert.equal(store.get(context, key(secret)), null);
    assert.throws(() => store.save(context, { entity: { ...secret, apiKey: 'test' }, expectedVersion: 0 }));
    for (const query of ['登录失败', '登录', 'abc', 'OR', '"', '%', '_', 'x" OR "']) assert.doesNotThrow(() => store.search(context, query));
  } finally { store.close(); }
  raw = new DatabaseSync(path); raw.prepare('UPDATE migration_history SET checksum=? WHERE version=2').run('invalid'); raw.close(); assert.throws(() => new LocalStore(path), /checksum changed/);
  results.push({ name: 'format-refusal-credential-reference-boundary-and-literal-search', result: 'passed', path });
});
test('real storage service checks active scope, payload, request correlation and restores failed operations without mock data', () => {
  const store = new LocalStore(resolve(directory, 'service.sqlite')); const service = new StorageService(store);
  try {
    let view = service.view(); const command = storageCommand(view.scope, { action: 'create-project', name: '真实项目范围' }); const result = service.execute(command);
    assert.equal(result.ok, true); assert.equal(result.commandId, command.commandId); assert.deepEqual(result.correlation, command.correlation); view = result.value;
    assert.equal(service.execute(storageCommand({ ...view.scope, projectId: null }, { action: 'list' })).ok, false);
    const memory = entity(view.scope, 'memory', { category: 'project', body: '真实保存内容', objects: [], status: 'active' });
    assert.equal(service.execute(storageCommand(view.scope, { action: 'save', entity: memory, expectedVersion: 0 })).ok, true);
    assert.equal(service.execute(storageCommand(view.scope, { action: 'save', entity: memory, expectedVersion: 0 })).error.code, 'CONFLICT');
    const payload = storageCommand(view.scope, { action: 'list' }); payload.payload.all = true; assert.equal(service.execute(payload).ok, false);
    assert.equal(service.execute(storageCommand(view.scope, { action: 'list' })).value.records.some(record => record.entity.ref.stableId === memory.ref.stableId), true);
    const searched = service.execute(storageCommand(view.scope, { action: 'list', query: '保存', archived: false })); assert.equal(searched.ok, true); assert.equal(searched.value.records[0].entity.ref.stableId, memory.ref.stableId);
    results.push({ name: 'real-service-contract-active-scope-and-failure-recovery', result: 'passed' });
  } finally { store.close(); }
});
test('all 17 core kinds and long-term memory persist through the shared contract without turning unknown usage into zero', () => {
  const path = resolve(directory, 'all-kinds.sqlite'); const store = new LocalStore(path); const { identity, a } = fixtures(store);
  try {
    const adapted = JSON.parse(JSON.stringify(entities).replaceAll(sampleIdentity, identity.ref.stableId).replaceAll(sampleProject, a.ref.stableId));
    const global = adapted.filter(value => value.ref.projectId === null && value.ref.kind !== 'identity');
    const project = adapted.filter(value => value.ref.projectId !== null && value.ref.kind !== 'project');
    store.saveBatch(scope(identity), global.map(value => ({ entity: value, expectedVersion: 0 })));
    store.saveBatch(scope(a), project.map(value => ({ entity: value, expectedVersion: 0 })));
    const longTerm = entity(scope(identity), 'memory', { category: 'long_term', body: '跨项目偏好', objects: [project.find(value => value.ref.kind === 'page').ref], source: project.find(value => value.ref.kind === 'document').ref, status: 'active' });
    store.save(scope(identity), { entity: longTerm, expectedVersion: 0 });
    for (const value of [...global, ...project, longTerm]) assert.deepEqual(store.get(scope(value), key(value)).entity, value);
    const usage = store.get(scope(a), key(project.find(value => value.ref.kind === 'usage'))).entity;
    assert.equal(usage.normalized.input.value, 0); assert.equal(usage.normalized.output.status, 'unknown'); assert.equal(Object.hasOwn(usage.normalized, 'cacheRead'), false);
    results.push({ name: 'all-17-kinds-five-memory-categories-and-unknown-usage', result: 'passed', path });
  } finally { store.close(); }
});
test('actual process crash preserves committed autosave and rolls back a later uncommitted write; maximum valid body roundtrips in snapshot', async () => {
  const path = resolve(directory, 'save-crash.sqlite'); let store = new LocalStore(path); const { a } = fixtures(store); const context = scope(a);
  const document = entity(context, 'document', { documentType: 'other', body: '基线', status: 'draft' }); store.save(context, { entity: document, expectedVersion: 0 }); store.close();
  const next = { ...advanceSavedEntity(document, 2), body: '最后成功保存的正文' };
  const script = `import { DatabaseSync } from 'node:sqlite'; import { LocalStore } from ${JSON.stringify(new URL('../../packages/storage/dist/index.js', import.meta.url).href)};
    const store = new LocalStore(${JSON.stringify(path)}); store.save(${JSON.stringify(context)}, { entity: ${JSON.stringify(next)}, expectedVersion: 1 }); store.close();
    const db = new DatabaseSync(${JSON.stringify(path)}); db.exec('BEGIN IMMEDIATE'); db.prepare('UPDATE entries SET json=? WHERE kind=? AND stable_id=?').run(${JSON.stringify(JSON.stringify({ ...next, body: '未提交的正文不能恢复' }))}, 'document', ${JSON.stringify(document.ref.stableId)}); process.exit(83);`;
  const crashed = await run(process.execPath, ['--input-type=module', '-e', script], { echo: false }); assert.equal(crashed.exitCode, 83);
  store = new LocalStore(path);
  try {
    assert.deepEqual(store.get(context, key(document)).entity, next); assert.deepEqual(store.history(context, key(document)).map(item => item.entity.ref.version), [2, 1]);
    const large = { ...advanceSavedEntity(next, 3), body: '\n'.repeat(1000000) }; store.save(context, { entity: large, expectedVersion: 2 });
    assert.deepEqual(store.get(context, key(document)).entity, large); const snapshot = store.snapshot(context, '最大正文');
    store.save(context, { entity: { ...advanceSavedEntity(large, 4), body: '缩短' }, expectedVersion: 3 }); store.restoreSnapshot(context, snapshot.id, store.revision(context));
    assert.equal(store.get(context, key(document)).entity.body, large.body);
    results.push({ name: 'real-save-crash-and-valid-1M-body-snapshot-roundtrip', result: 'passed', path, nativeCrashExit: 83, bodyCharacters: 1000000 });
  } finally { store.close(); }
});
test.after(async () => {
  await writeFile(resolve(evidence, 'storage-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), runtimeDirectory: directory, results, filesRetained: (await readdir(directory)).length }, null, 2) + '\n');
});
