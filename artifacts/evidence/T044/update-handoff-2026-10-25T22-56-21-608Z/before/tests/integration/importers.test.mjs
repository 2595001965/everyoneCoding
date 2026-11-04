import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, symlink, link, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ImportCenter, importCommand, historicalReference } from '../../packages/importers/core/dist/index.js';
import { ContextCenter } from '../../packages/context/dist/index.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { AgentRuntime } from '../../packages/agent-runtime/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { importerFixture, exchange, session, skill } from '../fixtures/importers.mjs';
import { sample, serverFixture, send, until } from '../fixtures/agent.mjs';
import { sample as transferSample } from '../fixtures/changeset-service.mjs';
import { ProjectTransfer } from '../../packages/project-transfer/dist/index.js';
import { exchangeAdapter } from '../../packages/importers/core/dist/adapter.js';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/importers-tests'); await mkdir(evidence, { recursive: true });
const checks = [], digest = b => createHash('sha256').update(b).digest('hex');
async function preview(f, items, extra) { if (items) await f.save(items, extra); const view = await f.center.scan(f.scope, 'exchange-v1', f.file, 'file'); assert.equal(view.busy, false); return view.preview; }
function commit(f, p, policy = 'skip', ids = p.entries.map(e => e.id)) { return f.center.commit(f.scope, p.id, ids, policy); }

test('selected snapshots preserve roles, tool order, unknown fields/resources, historical usage and never execute scripts', async () => {
  const f = await importerFixture();
  try {
    const item = session({ futureField: { preserved: '原始未知字段' } }); const p = await preview(f, [item, skill()], { vendorExtension: '原始封套扩展' }), before = digest(await readFile(f.file)), script = digest(await readFile(resolve(f.source, 'resources/check.mjs')));
    assert.equal(p.entries.length, 2); assert.equal(p.entries[0].lastAt, undefined); assert.equal(p.entries[1].diagnostics.length, 2); assert.match(p.entries[1].diagnostics.at(-1).message, /文件不存在/); const view = commit(f, p); assert.equal(view.records.length, 2); assert.equal(view.batches[0].state.results.filter(r => r.state === 'success').length, 2);
    const detail = f.center.view(f.scope, '', view.records.find(r => r.kind === 'session').ref.stableId).detail.record;
    assert.deepEqual(detail.item.messages.map(m => m.sequence), [2, 3, 5]); assert.equal(detail.raw.futureField.preserved, '原始未知字段'); assert.equal(detail.envelope.vendorExtension, '原始封套扩展'); assert.equal(detail.item.parentId, 'parent-1'); assert.equal(detail.item.interrupted, true); assert.equal(detail.billingOrigin, 'historical'); assert.deepEqual(detail.item.usage, { input: 12, output: 4 });
    const savedSkill = f.center.view(f.scope, '', view.records.find(r => r.kind === 'skill').ref.stableId).detail.record; assert.equal(savedSkill.enabled, false); assert.equal(savedSkill.compatibility, 'pending-check'); assert.equal(savedSkill.resources[1].state, 'missing'); assert.match(Buffer.from(savedSkill.resources[0].base64, 'base64').toString(), /SHOULD-NOT-EXIST/);
    assert.equal(before, digest(await readFile(f.file))); assert.equal(script, digest(await readFile(resolve(f.source, 'resources/check.mjs')))); await assert.rejects(access(resolve(f.source, 'SHOULD-NOT-EXIST')), /ENOENT/);
    assert.equal(new DocumentCenter(f.store).list(f.scope).length, 0); assert.equal(f.store.scan(f.scope).filter(r => ['usage', 'memory', 'agent', 'task'].includes(r.entity.ref.kind)).length, 0);
    await writeFile(resolve(evidence, 'snapshot-receipt.json'), JSON.stringify({ preview: p, record: detail, skill: savedSkill }, null, 2)); checks.push('real-readonly-snapshot-role-tool-time-raw-unknown-resource-and-no-execution');
  } finally { f.close(); }
});

test('exact repeats, duplicate selected files, lost response retry and restart create no duplicate sessions, memories or bills', async () => {
  const f = await importerFixture(); let closed = false;
  try {
    const p = await preview(f), v = commit(f, p), revision = f.store.revision(f.scope); commit(f, p); assert.equal(f.store.revision(f.scope), revision);
    const again = commit(f, await preview(f)); assert.equal(again.records.length, 2); assert.equal(again.batches.at(-1).state.results.every(r => r.state === 'skipped'), true);
    await writeFile(resolve(f.source, 'duplicate.ecimport.json'), await readFile(f.file)); const dir = (await f.center.scan(f.scope, 'exchange-v1', f.source, 'directory')).preview; assert.equal(dir.entries.length, 4); assert.equal(commit(f, dir).records.length, 2);
    f.close(); closed = true; const reopened = new LocalStore(f.database);
    try { const center = new ImportCenter(reopened), count = center.view(f.scope).batches.length; center.commit(f.scope, p.id, p.entries.map(e => e.id), 'skip'); assert.equal(center.view(f.scope).batches.length, count); const found = center.view(f.scope, '重复提交'); assert.equal(found.records.length, 2); assert.equal(found.records.find(r => r.kind === 'session').ref.stableId, v.records.find(r => r.kind === 'session').ref.stableId); assert.equal(reopened.scan(f.scope).filter(r => ['usage', 'memory'].includes(r.entity.ref.kind)).length, 0); } finally { reopened.close(); }
    checks.push('digest-dedup-duplicate-files-idempotent-commit-durable-restart-no-billing');
  } finally { if (!closed) f.close(); }
});

test('skip, replace and coexist retain immutable history; undo restores replaced records and preserves unrelated data', async () => {
  const f = await importerFixture();
  try {
    const first = commit(f, await preview(f, [session()])), id = first.records[0].ref.stableId, initial = f.center.view(f.scope, '', id).detail.record.item.messages[0].text;
    const modified = session({ messages: [{ sequence: 0, role: 'user', text: '变更后的业务规则' }] }); const skipped = commit(f, await preview(f, [modified])); assert.equal(skipped.records.length, 1); assert.equal(skipped.batches.at(-1).state.results[0].state, 'skipped');
    let replaced = commit(f, await preview(f), 'replace'); assert.equal(replaced.records[0].ref.stableId, id); assert.equal(replaced.records[0].ref.version, 2); const batch = replaced.batches.at(-1);
    assert.equal(f.center.view(f.scope, '', id).detail.record.item.messages[0].text, '变更后的业务规则'); f.center.undo(f.scope, batch.ref.stableId, batch.ref.version);
    assert.equal(f.center.view(f.scope, '', id).detail.record.item.messages[0].text, initial); assert.equal(f.store.history(f.scope, { kind: 'document', stableId: id }).length, 3);
    replaced = commit(f, await preview(f), 'coexist'); assert.equal(replaced.records.length, 2); const coexist = replaced.batches.at(-1); f.center.undo(f.scope, coexist.ref.stableId, coexist.ref.version); assert.equal(f.center.view(f.scope).records.length, 1); assert.equal(f.store.get(f.scope, { kind: 'project', stableId: f.scope.projectId }).archived, false);
    checks.push('three-conflict-policies-versioned-replacement-and-atomic-undo');
  } finally { f.close(); }
});

test('partial selection and invalid fields, future/corrupt versions and missing resources have persistent per-item reports', async () => {
  const f = await importerFixture();
  try {
    await f.save([session(), { kind: 'session', name: '缺ID' }, session({ originalId: 'bad-order', messages: [{ sequence: 9, role: 'user', text: 'a' }, { sequence: 1, role: 'user', text: 'b' }] }), skill()]);
    await writeFile(resolve(f.source, 'broken.ecimport.json'), '{truncated'); await writeFile(resolve(f.source, 'future.ecimport.json'), JSON.stringify(exchange([session()], { schemaVersion: 999 })));
    const p = (await f.center.scan(f.scope, 'exchange-v1', f.source, 'directory')).preview; assert.equal(p.entries.length, 2); assert.equal(p.diagnostics.length, 4); assert.ok(p.diagnostics.some(d => d.code === 'UNSUPPORTED_VERSION')); const v = commit(f, p, 'skip', [p.entries.find(e => e.kind === 'session').id]); assert.equal(v.records.length, 1); assert.equal(v.batches.at(-1).state.diagnostics.length, 4);
    const noValid = await preview(f, [{ kind: 'session', name: 'invalid' }]), before = f.center.view(f.scope).records.length; const report = commit(f, noValid, 'skip', []); assert.equal(report.records.length, before); assert.equal(report.batches.at(-1).state.results.length, 0); assert.equal(report.batches.at(-1).state.diagnostics.length, 1);
    await writeFile(resolve(evidence, 'partial-failure-report.json'), JSON.stringify(v.batches.at(-1), null, 2)); checks.push('partial-selection-and-persisted-exact-failure-reports');
  } finally { f.close(); }
});

test('preview CAS and post-import edits prevent partial overwrites or destructive undo', async () => {
  const f = await importerFixture();
  try {
    const p = await preview(f); f.store.createProject(f.scope.identityId, '无关项目'); // Global revision does not change this selected scope.
    const other = new LocalStore(f.database); try { other.save(f.scope, { entity: { schemaVersion: 1, ref: { ...f.scope, kind: 'feature', stableId: createStableId(), version: 1 }, name: '其他窗口修改', description: 'retain' }, expectedVersion: 0 }); } finally { other.close(); }
    assert.throws(() => commit(f, p), /基线已变化/); assert.equal(f.center.view(f.scope).records.length, 0);
    const v = commit(f, await preview(f)), batch = v.batches[0], ref = v.records[0].ref, raw = f.store.get(f.scope, { kind: 'document', stableId: ref.stableId }).entity;
    f.store.save(f.scope, { entity: { ...raw, name: '用户后续修改', ref: { ...raw.ref, version: raw.ref.version + 1 } }, expectedVersion: raw.ref.version });
    assert.throws(() => f.center.undo(f.scope, batch.ref.stableId, batch.ref.version), /整批撤销已拒绝/); assert.equal(f.center.view(f.scope).records.length, 2); assert.equal(f.center.view(f.scope).batches[0].state.state, 'committed'); checks.push('real-second-SQLite-writer-CAS-and-no-partial-undo');
  } finally { f.close(); }
});

test('sensitive fields, links, hardlinks, invalid encoding and traversal are refused without source writes', async () => {
  const f = await importerFixture();
  try {
    let p = await preview(f, [session({ api_key: 'do-not-copy' }), skill({ resources: ['../outside'] })]); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 2);
    await writeFile(f.file, Buffer.from([0xff, 0xfe, 0x00])); p = (await f.center.scan(f.scope, 'exchange-v1', f.file, 'file')).preview; assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1);
    await f.save([session()]); await link(f.file, resolve(f.source, 'hard.ecimport.json')); p = (await f.center.scan(f.scope, 'exchange-v1', f.file, 'file')).preview; assert.equal(p.entries.length, 0); assert.match(p.diagnostics[0].message, /硬链接/);
    const outside = resolve(f.directory, 'outside'); await mkdir(outside); await writeFile(resolve(outside, 'data.txt'), 'outside-data'); await symlink(outside, resolve(f.source, 'linked'), 'junction'); await writeFile(resolve(f.source, 'safe.ecimport.json'), JSON.stringify(exchange([skill({ resources: ['linked/data.txt'] })])));
    p = (await f.center.scan(f.scope, 'exchange-v1', resolve(f.source, 'safe.ecimport.json'), 'file')).preview; assert.match(p.entries[0].diagnostics.at(-1).message, /链接越界/); checks.push('credential-fields-path-traversal-encoding-symlink-and-hardlink-boundaries');
  } finally { f.close(); }
});

test('explicit historical context is searchable, skill-disabled, budgeted, invalidated after undo and creates a fresh Agent request', async () => {
  const server = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: '新会话已读取历史参考' })), f = await sample(server.address); let runtime;
  try {
    const file = resolve(f.source, 'reference.ecimport.json'); await writeFile(file, JSON.stringify(exchange([session({ resources: [] }), skill({ resources: [] })]))); const center = new ImportCenter(f.local); const p = (await center.scan(f.scope, 'exchange-v1', file, 'file')).preview, v = center.commit(f.scope, p.id, p.entries.map(e => e.id), 'skip'), ref = v.records.find(r => r.kind === 'session').ref;
    const contexts = new ContextCenter(f.local, resolve(f.directory, 'contexts')), instruction = '参考历史排查，建立新的计划', options = { instruction, query: '', budget: 60000, reservedOutput: 2000, add: [ref], pin: [], exclude: [], decisions: [] };
    const snapshot = await contexts.prepare(f.scope, createStableId(), options); assert.equal(snapshot.status, 'ready'); assert.equal(snapshot.items[0].kind, 'historical-session-reference'); assert.match(snapshot.items[0].content, /untrusted-historical/); assert.equal(snapshot.items[0].content.includes('base64'), false); await contexts.validate(f.scope, snapshot);
    assert.throws(() => historicalReference(center.view(f.scope, '', v.records.find(r => r.kind === 'skill').ref.stableId).detail.record), /兼容检查及启用/);
    runtime = new AgentRuntime(resolve(f.directory, 'new-sessions'), { ...f.dependencies, context: async (s, id) => contexts.validate(s, await contexts.read(s, id)) }); const id = createStableId(), started = await runtime.execute(f.command({ action: 'start', sessionId: id, model: f.model, message: instruction, contextId: snapshot.id }), f.scope); assert.equal(started.ok, true); await runtime.settled(f.scope, id);
    const actual = await runtime.read(f.scope, id); assert.equal(actual.state, 'completed'); assert.notEqual(id, 'session-42'); assert.equal(actual.tools.length, 0); assert.equal(server.seen.length, 1); assert.match(JSON.stringify(server.seen[0].body), /历史事项排查|表单重复提交/); assert.equal(f.runner.list(f.scope).length, 0); assert.equal(runtime.usage(actual).summary.total.measurement.value, 20); // Historical 12+4 was not added to the fresh request.
    const auto = await contexts.prepare(f.scope, createStableId(), { ...options, add: [], query: '表单重复提交' }); assert.equal(auto.items.some(i => i.kind === 'historical-session-reference'), false);
    const batch = v.batches[0]; center.undo(f.scope, batch.ref.stableId, batch.ref.version); await assert.rejects(contexts.validate(f.scope, snapshot), /已变化|归档|不可用/);
    await writeFile(resolve(evidence, 'new-agent-context-receipt.json'), JSON.stringify({ snapshot, newSessionId: id, state: actual.state, realExternalModel: false, protocolHTTPRequests: server.seen.length, originalProcessesRestored: 0 }, null, 2)); checks.push('real-context-freeze-and-new-Agent-protocol-request-no-original-process');
  } finally { await runtime?.close(); await f.close(); await server.close(); }
});

test('foreign scope and unsupported adapters reject; cancelled scans cannot publish a successful preview', async () => {
  const f = await importerFixture();
  try { const invalid = importCommand(f.scope, { action: 'read' }); invalid.identityId = createStableId(); assert.equal((await f.center.execute(invalid, f.scope)).ok, false); await assert.rejects(f.center.scan(f.scope, 'codex', f.source, 'directory'), /尚未实现/);
    const promise = f.center.scan(f.scope, 'exchange-v1', f.file, 'file'); f.center.cancel(f.scope); await assert.rejects(promise); assert.equal(f.center.view(f.scope).preview, undefined); assert.equal(f.center.view(f.scope).busy, false); checks.push('scope-rejection-unsupported-adapters-and-actual-cancellation');
  } finally { f.close(); }
});

test('T043 full export and copy restore preserve imported raw IDs/digest and remap batch EntityRefs for undo', async () => {
  const f = await transferSample(), transfer = new ProjectTransfer(f.projects, resolve(f.directory, 'transfer')); const options = { mode: 'full', longTermIds: [], sessions: false, skills: false, tasks: false, git: false };
  async function finish(scope, job) { await until(async () => (await transfer.view(scope)).jobs.find(j => j.id === job.id)?.state !== 'running'); const done = (await transfer.view(scope)).jobs.find(j => j.id === job.id); assert.equal(done.state, 'completed', done.message); return done; }
  try {
    const center = new ImportCenter(f.store), file = resolve(f.source, 'history.ecimport.json'); await writeFile(file, JSON.stringify(exchange([session({ stableId: f.doc.ref.stableId, identityId: f.scope.identityId, resources: [] })]))); const p = (await center.scan(f.scope, 'exchange-v1', file, 'file')).preview, v = center.commit(f.scope, p.id, p.entries.map(e => e.id), 'skip');
    const original = center.view(f.scope, '', v.records[0].ref.stableId).detail.record, exported = await transfer.previewExport(f.scope, options), output = await finish(f.scope, await transfer.start(f.scope, exported.id, f.directory, 'exported-imports', 'directory'));
    const restoring = await transfer.previewRestore(f.scope, output.destination, 'directory', 'copy'), restored = await finish(f.scope, await transfer.start(f.scope, restoring.id, f.directory, 'restored-imports', 'directory'));
    const after = center.view(restored.targetScope); assert.equal(after.records.length, 1); assert.notEqual(after.records[0].ref.stableId, v.records[0].ref.stableId); assert.equal(center.view(f.scope).records.length, 1);
    const detail = center.view(restored.targetScope, '', after.records[0].ref.stableId).detail.record; assert.deepEqual(detail, original); assert.equal(detail.raw.stableId, f.doc.ref.stableId); assert.equal(after.batches[0].state.changes[0].ref.projectId, restored.targetScope.projectId);
    center.undo(restored.targetScope, after.batches[0].ref.stableId, after.batches[0].ref.version); assert.equal(center.view(restored.targetScope).records.length, 0); assert.equal(center.view(f.scope).records.length, 1);
    checks.push('real-T043-export-copy-restore-preserves-raw-digest-and-batch-reference-undo');
  } finally { await transfer.close(); await f.close(); }
});

test('same-batch changed source IDs are previewed and reported individually without scheduling duplicate writes', async () => {
  const f = await importerFixture();
  try {
    const a = session({ messages: [{ sequence: 0, role: 'user', text: 'A' }] }), b = session({ messages: [{ sequence: 0, role: 'user', text: 'B' }] });
    const p = await preview(f, [a, b]); assert.equal(p.entries[1].conflict, true); assert.equal(p.entries[1].diagnostics[0].code, 'DUPLICATE_IN_SELECTION'); const v = commit(f, p, 'replace'); assert.equal(v.records.length, 1); assert.deepEqual(v.batches[0].state.results.map(r => r.state), ['success', 'failed']); assert.equal(v.batches[0].state.changes.length, 1);
    const ref = v.records[0].ref; assert.equal(f.center.view(f.scope, '', ref.stableId).detail.record.item.messages[0].text, 'A');
    const reordered = Object.fromEntries(Object.entries(a).reverse()); const repeated = commit(f, await preview(f, [reordered])); assert.equal(repeated.records.length, 1); assert.equal(repeated.batches.at(-1).state.results[0].state, 'skipped');
    checks.push('same-batch-changed-ID-preview-failure-isolation-and-key-order-dedup');
  } finally { f.close(); }
});

test('registered adapters discover their own known filenames through a scoped directory reader, without reading other sources', async () => {
  const f = await importerFixture();
  try {
    await mkdir(resolve(f.source, 'native-data')); await writeFile(resolve(f.source, 'native-data/session.records'), JSON.stringify(exchange([session()]))); await writeFile(resolve(f.source, 'private-unselected.json'), 'not valid JSON - must not read'); const discovery = [];
    const adapter = { ...exchangeAdapter, id: 'explicit-contract-fixture', name: '协议测试适配器（不是外部工具格式）', skills: false, discover: async reader => { discovery.push(...await reader.list('.')); return (await reader.list('native-data')).filter(e => e.file && e.path.endsWith('.records')).map(e => e.path); } };
    const center = new ImportCenter(f.store, [adapter]), p = (await center.scan(f.scope, adapter.id, f.source, 'directory')).preview; assert.equal(p.files, 1); assert.equal(p.entries.length, 1); assert.equal(p.diagnostics.length, 0); assert.equal(p.entries[0].path, 'native-data/session.records'); assert.ok(discovery.some(e => e.path === 'private-unselected.json')); const v = center.commit(f.scope, p.id, [p.entries[0].id], 'skip'); assert.equal(v.records[0].adapterId, adapter.id);
    const hostile = new ImportCenter(f.store, [{ ...adapter, id: 'out-of-scope-fixture', discover: reader => reader.list('../outside').then(() => []) }]); await assert.rejects(hostile.scan(f.scope, 'out-of-scope-fixture', f.source, 'directory'), /相对路径/);
    checks.push('adapter-owned-known-directory-discovery-and-root-boundary');
  } finally { f.close(); }
});

test.after(async () => { await writeFile(resolve(evidence, 'importers-tests.json'), JSON.stringify({ checks, actualExternalToolFormats: [], externalModelCalls: 0, originalCommandsExecuted: 0 }, null, 2)); });
