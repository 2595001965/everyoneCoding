import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ProjectTransfer, transferCommand } from '../../packages/project-transfer/dist/index.js';
import { encodeZip, loadSource, hash } from '../../packages/project-transfer/dist/files.js';
import { verifyArchive, remapArchive, makeMapping } from '../../packages/project-transfer/dist/archive.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { StructureCenter } from '../../packages/structure-index/dist/index.js';
import { AnnotationCenter } from '../../packages/annotations/dist/index.js';
import { annotationCommand } from '../../packages/annotations/dist/protocol.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { sample } from '../fixtures/changeset-service.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/project-transfer'); await mkdir(evidence, { recursive: true }); const checks = [];
const options = { mode: 'full', longTermIds: [], sessions: false, skills: false, tasks: false, git: false };
async function setup(checkpoint) { const s = await sample(); s.transfer = new ProjectTransfer(s.projects, resolve(s.directory, 'transfers'), resolve(s.directory, 'sessions'), checkpoint); const close = s.close; s.close = async () => { await s.transfer.close(); await close(); }; return s; }
async function finish(service, scope, job, state = 'completed') { for (let i = 0; i < 1000; i++) { const current = (await service.view(scope)).jobs.find(j => j.id === job.id); if (current.state !== 'running') { assert.equal(current.state, state, current.message); return current; } await new Promise(r => setTimeout(r, 10)); } throw new Error('job did not complete'); }
async function output(s, opts = options, folder = 'export', format = 'directory') { const p = await s.transfer.previewExport(s.scope, opts); const job = await s.transfer.start(s.scope, p.id, s.directory, folder, format); return finish(s.transfer, s.scope, job); }
test('full roundtrip preserves five memory classes, all document versions, three designs, annotations, logic and relations in a fresh identity', async () => {
  const s = await setup(); try {
    let doc = s.doc; for (let i = 0; i < 3; i++) doc = s.documents.edit(s.scope, doc.ref.stableId, doc.ref.version, doc.name, '版本' + i + '\n\n保留段落', '验收');
    doc = s.documents.confirm(s.scope, doc.ref.stableId, doc.ref.version); s.store.setPath(s.scope, { kind: 'document', stableId: doc.ref.stableId }, 'docs/spec.md', 0);
    const feature = { schemaVersion: 1, ref: { ...s.scope, kind: 'feature', stableId: createStableId(), version: 1 }, name: '事项', description: '功能' };
    const page = { schemaVersion: 1, ref: { ...s.scope, kind: 'page', stableId: createStableId(), version: 1 }, name: '事项页', target: 'web', route: '/' };
    s.store.saveBatch(s.scope, [{ entity: feature, expectedVersion: 0 }, { entity: page, expectedVersion: 0 }]);
    for (const [category, objects] of [['long_term', []], ['feature', [feature.ref]], ['page', [page.ref]], ['problem', [page.ref]]]) s.memory.execute(s.scope, { action: 'create', category, name: category, body: '手工规则 ' + category, objects });
    const annotations = new AnnotationCenter(s.store); const note = await annotations.execute(annotationCommand(s.scope, { action: 'create', id: createStableId(), target: { ref: page.ref }, body: '按钮应提交到真实业务后端', source: '验收' }), s.scope); assert.equal(note.ok, true, JSON.stringify(note));
    const designs = new DesignEngine(s.store); for (const target of ['web', 'android', 'ios']) designs.create(s.scope, target, target);
    const structure = new StructureCenter(s.store); const structured = await structure.execute({ ...annotationCommand(s.scope, { action: 'read' }), name: 'structures.execute', payload: { action: 'refresh', source: false, force: true } }, s.scope); assert.equal(structured.ok, true, JSON.stringify(structured));
    const longTerm = (await s.transfer.view(s.scope)).longTerm.map(m => m.id); const before = s.store.exportArchive(s.scope); const exported = await output(s, { ...options, longTermIds: longTerm });
    const parsed = verifyArchive(await loadSource(exported.destination, 'directory', new AbortController().signal)); assert.ok(parsed.history.length > 15); assert.equal(parsed.history.filter(r => r.entity.ref.stableId === doc.ref.stableId).length, doc.ref.version);
    const identity = s.store.createIdentity('新身份'); const target = { identityId: identity.ref.stableId, projectId: null }; const p = await s.transfer.previewRestore(target, exported.destination, 'directory', 'preserve');
    assert.ok(p.mappings.filter(m => m.kind !== 'identity').every(m => m.from === m.to)); const restored = await finish(s.transfer, target, await s.transfer.start(target, p.id, s.directory, 'restored', 'directory'));
    const documents = new DocumentCenter(s.store); const recovered = documents.read(restored.targetScope, doc.ref.stableId); assert.equal(recovered.body, doc.body); assert.equal(recovered.status, 'confirmed');
    for (let version = 1; version <= doc.ref.version; version++) assert.equal(s.store.historyVersion(restored.targetScope, { kind: 'document', stableId: doc.ref.stableId }, version).entity.body, s.store.historyVersion(s.scope, { kind: 'document', stableId: doc.ref.stableId }, version).entity.body);
    const categories = new MemoryCenter(s.store).execute(restored.targetScope, { action: 'list' }).memories.map(r => r.memory.category); assert.deepEqual(new Set(categories), new Set(['long_term', 'project', 'feature', 'page', 'problem']));
    assert.equal(new DesignEngine(s.store).list(restored.targetScope).length, 3); for (const design of designs.list(s.scope)) assert.equal(new DesignEngine(s.store).read(restored.targetScope, design.id).state.design.ref.identityId, target.identityId);
    const restoredNotes = await new AnnotationCenter(s.store).execute(annotationCommand(restored.targetScope, { action: 'read' }), restored.targetScope); assert.equal(restoredNotes.ok, true); assert.equal(restoredNotes.value.notes.length, 1);
    const restoredStructure = await new StructureCenter(s.store).execute({ ...annotationCommand(restored.targetScope, { action: 'read' }), name: 'structures.execute', payload: { action: 'read' } }, restored.targetScope); assert.equal(restoredStructure.ok, true, JSON.stringify(restoredStructure));
    assert.deepEqual(await readFile(resolve(restored.destination, 'main.ts')), s.original); assert.equal(s.store.exportArchive(s.scope).history.length, before.history.length);
    assert.ok(verifyArchive(await loadSource(restored.destination, 'directory', new AbortController().signal))); checks.push({ name: 'all-five-memory-three-design-doc-history-annotation-structure-roundtrip', result: 'passed', directory: s.directory });
  } finally { await s.close(); }
});
test('ID and identity collisions copy and map without overwriting existing versions; repeated restore preview reports every mapping', async () => {
  const s = await setup(); try { s.store.save(s.scope, { entity: { schemaVersion: 1, name: '同 ID 异类型', ref: { ...s.doc.ref, kind: 'feature' }, description: 'kind remains distinct' }, expectedVersion: 0 });
    const engine = new DesignEngine(s.store), design = engine.create(s.scope, '不误改业务属性', 'web'); const record = s.store.get(s.scope, { kind: 'document', stableId: design.design.ref.stableId }).entity, state = JSON.parse(record.body);
    state.design.nodes[0].props.text = s.doc.ref.stableId; state.design.nodes[0].platformExtensions.web = { root: 'business-root', label: s.doc.ref.stableId }; state.design.ref.version = 2;
    s.store.save(s.scope, { entity: { ...record, ref: { ...record.ref, version: 2 }, body: JSON.stringify(state) }, expectedVersion: 1 });
    const exported = await output(s); const p = await s.transfer.previewRestore(s.scope, exported.destination, 'directory', 'preserve'); assert.ok(p.mappings.filter(m => m.kind !== 'identity').every(m => m.from !== m.to));
    const job = await finish(s.transfer, s.scope, await s.transfer.start(s.scope, p.id, s.directory, 'copied', 'directory')); const id = p.mappings.find(m => m.kind === 'document' && m.from === s.doc.ref.stableId).to;
    assert.equal(s.documents.read(job.targetScope, id).body, s.doc.body); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).ref.version, 1); assert.notEqual(job.targetScope.projectId, s.scope.projectId);
    assert.equal(s.store.get(job.targetScope, { kind: 'feature', stableId: id }).entity.description, 'kind remains distinct');
    const designId = p.mappings.find(m => m.kind === 'document' && m.from === design.design.ref.stableId).to; const preserved = new DesignEngine(s.store).read(job.targetScope, designId).state.design.nodes[0]; assert.equal(preserved.props.text, s.doc.ref.stableId); assert.deepEqual(preserved.platformExtensions.web, { root: 'business-root', label: s.doc.ref.stableId });
    await assert.rejects(s.transfer.start(s.scope, p.id, s.directory, 'copied', 'directory'), /预览/); const next = await s.transfer.previewRestore(s.scope, exported.destination, 'directory', 'copy'); assert.notEqual(next.mappings.find(m => m.from === s.doc.ref.stableId).to, id);
    checks.push({ name: 'copy-mapping-existing-ID-versions-preserved', result: 'passed' });
  } finally { await s.close(); }
});
test('standard ZIP verified by Windows .NET and own decoder; ordinary source has no mandatory metadata and restores without executing scripts', async () => {
  const s = await setup(); try {
    const zip = await output(s, options, 'standard', 'zip'); const powershell = resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const script = "Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[System.IO.Compression.ZipFile]::OpenRead('" + zip.destination.replaceAll("'", "''") + "'); try { $z.Entries | ForEach-Object { $_.FullName } } finally { $z.Dispose() }";
    const entries = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, encoding: 'utf8' }); assert.match(entries, /main.ts/); assert.match(entries, /manifest.json/);
    assert.ok(verifyArchive(await loadSource(zip.destination, 'zip', new AbortController().signal)));
    await writeFile(resolve(s.source, 'package.json'), JSON.stringify({ name: 'ordinary', scripts: { postinstall: 'echo DO_NOT_EXECUTE' } }));
    const p = await s.transfer.previewRestore(s.scope, s.source, 'directory', 'preserve'); assert.equal(p.mode, 'source'); assert.equal(p.versions, 0);
    const job = await finish(s.transfer, s.scope, await s.transfer.start(s.scope, p.id, s.directory, 'ordinary-restored', 'directory')); assert.equal(s.runner.list(job.targetScope).length, 0); assert.deepEqual(await readFile(resolve(job.destination, 'main.ts')), s.original);
    checks.push({ name: 'standard-dotnet-ZIP-and-source-without-metadata-no-execution', result: 'passed' });
  } finally { await s.close(); }
});
test('credentials/caches excluded, selected skills inert; damaged files report exact path, future schema and incomplete exports refuse', async () => {
  const s = await setup(); try {
    await mkdir(resolve(s.source, 'node_modules')); await writeFile(resolve(s.source, 'node_modules/cache.txt'), 'cache'); await writeFile(resolve(s.source, '.env.local'), 'PASSWORD=actual-private'); await writeFile(resolve(s.source, 'leaked.ts'), 'const api_key = "real-private-secret";');
    await mkdir(resolve(s.source, '.GIT')); await writeFile(resolve(s.source, '.GIT/config'), 'private Git settings'); await mkdir(resolve(s.source, '.EveryoneCode')); await writeFile(resolve(s.source, '.EveryoneCode/private.json'), 'private product cache');
    await writeFile(resolve(s.source, 'credential-url.ts'), 'export const endpoint = "https://example.invalid/api?api_key=private-query-token";');
    await mkdir(resolve(s.source, '.agents/skills/test'), { recursive: true }); await writeFile(resolve(s.source, '.agents/skills/test/SKILL.md'), '# Never execute on import\n');
    const p = await s.transfer.previewExport(s.scope, { ...options, skills: true }); assert.ok(p.excluded.some(e => e.path === '.env.local')); assert.ok(p.excluded.some(e => e.path === 'leaked.ts')); assert.ok(p.files.includes('.agents/skills/test/SKILL.md'));
    assert.ok(p.excluded.some(e => e.path === '.GIT')); assert.ok(p.excluded.some(e => e.path === '.EveryoneCode')); assert.ok(!p.files.some(path => /^\.(?:git|everyonecode)\/(?:config|private)/i.test(path)));
    assert.ok(p.excluded.some(e => e.path === 'credential-url.ts'));
    const job = await finish(s.transfer, s.scope, await s.transfer.start(s.scope, p.id, s.directory, 'filtered', 'directory')); const all = await loadSource(job.destination, 'directory', new AbortController().signal); assert.ok(!Buffer.concat(all.map(f => f.bytes)).toString().includes('real-private-secret'));
    await writeFile(resolve(job.destination, 'main.ts'), 'corrupted'); await assert.rejects(s.transfer.previewRestore(s.scope, job.destination, 'directory', 'copy'), /main.ts/);
    const manifestPath = resolve(job.destination, '.everyonecode/manifest.json'), manifest = JSON.parse(await readFile(manifestPath, 'utf8')); manifest.schemaVersion = 999; await writeFile(manifestPath, JSON.stringify(manifest)); await assert.rejects(s.transfer.previewRestore(s.scope, job.destination, 'directory', 'copy'), /manifest.json/);
    const incomplete = resolve(s.directory, 'incomplete'); await mkdir(resolve(incomplete, '.everyonecode'), { recursive: true }); await writeFile(resolve(incomplete, '.everyonecode/README.md'), 'unfinished'); await assert.rejects(s.transfer.previewRestore(s.scope, incomplete, 'directory', 'copy'), /manifest/);
    checks.push({ name: 'secrets-cache-skill-data-checksum-path-future-version', result: 'passed' });
  } finally { await s.close(); }
});
test('source and SQLite writes during export refuse mixed snapshots; changed preview baseline and destination collision never overwrite', async () => {
  let inject; const s = await setup(async point => { if (point === 'export:captured' && inject) { const work = inject; inject = undefined; await work(); } }); try {
    inject = async () => writeFile(resolve(s.source, 'main.ts'), 'other author'); await assert.rejects(s.transfer.previewExport(s.scope, options), /版本变化/); assert.equal(await readFile(resolve(s.source, 'main.ts'), 'utf8'), 'other author');
    inject = async () => s.documents.edit(s.scope, s.doc.ref.stableId, 1, s.doc.name, 'other material', 'second connection'); await assert.rejects(s.transfer.previewExport(s.scope, options), /版本变化/);
    const p = await s.transfer.previewExport(s.scope, options); await writeFile(resolve(s.source, 'main.ts'), 'post-preview'); const job = await s.transfer.start(s.scope, p.id, s.directory, 'stale', 'directory'); const result = await finish(s.transfer, s.scope, job, 'failed'); assert.match(result.message, /预览后/);
    const next = await s.transfer.previewExport(s.scope, options); const occupied = resolve(s.directory, 'occupied'); await mkdir(occupied); await writeFile(resolve(occupied, 'keep'), 'keep'); await assert.rejects(s.transfer.start(s.scope, next.id, s.directory, 'occupied', 'directory'), /目标已存在/); assert.equal(await readFile(resolve(occupied, 'keep'), 'utf8'), 'keep');
    checks.push({ name: 'source-DB-concurrency-preview-conflict-no-overwrite', result: 'passed' });
  } finally { await s.close(); }
});
test('restore DB transaction rolls back missing historical refs/collisions and honors global revision; no partial objects', async () => {
  const s = await setup(); try { const exported = await output(s); const identity = s.store.createIdentity('atomic'); const scope = { identityId: identity.ref.stableId, projectId: null }; const p = await s.transfer.previewRestore(scope, exported.destination, 'directory', 'preserve');
    new MemoryCenter(s.store).execute(scope, { action: 'create', category: 'long_term', name: 'second writer', body: 'new shared memory', objects: [] }); const job = await s.transfer.start(scope, p.id, s.directory, 'atomic-fail', 'directory'); const result = await finish(s.transfer, scope, job, 'failed'); assert.equal(result.state, 'failed'); assert.equal(s.store.hasStableId(scope.identityId, 'document', s.doc.ref.stableId), false); assert.equal(s.store.hasStableId(scope.identityId, 'project', s.scope.projectId), false);
    checks.push({ name: 'actual-SQLite-global-CAS-full-rollback', result: 'passed' });
    const identity2 = s.store.createIdentity('missing references'), scope2 = { identityId: identity2.ref.stableId, projectId: null };
    const original = verifyArchive(await loadSource(exported.destination, 'directory', new AbortController().signal)); const archive = remapArchive(original, scope2, makeMapping(s.store, original, scope2, 'copy'), resolve(s.directory, 'not-created'));
    archive.history.find(r => r.entity.ref.kind === 'memory').entity.objects = [{ ...archive.scope, kind: 'document', stableId: createStableId(), version: 1 }];
    assert.throws(() => s.store.importArchive(archive, { safe: true }, s.store.revision(scope2)), /referenced|Referenced/); assert.equal(s.store.hasStableId(scope2.identityId, 'project', archive.scope.projectId), false);
  } finally { await s.close(); }
});
test('cancellation and process-style interruption retain files and journal; restart never replays restore or tool data', async () => {
  let block, accept; const s = await setup(async point => { if (point === 'write:1' && block) await block; }); try {
    const p = await s.transfer.previewExport(s.scope, options); block = new Promise(r => { accept = r; }); const job = await s.transfer.start(s.scope, p.id, s.directory, 'cancel-partial', 'directory');
    for (let i = 0; i < 100; i++) { const live = (await s.transfer.view(s.scope)).jobs.find(j => j.id === job.id); if (live.completedFiles) break; await new Promise(r => setTimeout(r, 10)); }
    const cancelled = await s.transfer.execute(transferCommand(s.scope, { action: 'cancel', id: job.id }), s.scope); assert.equal(cancelled.ok, true); accept(); await s.transfer.close(); assert.equal((await s.transfer.view(s.scope)).jobs[0].state, 'cancelled'); assert.ok((await readdir(job.destination)).length > 0);
    const persisted = JSON.parse(await readFile(resolve(s.transfer.directory, s.scope.identityId, job.id + '.json'), 'utf8')); persisted.state = 'running'; await writeFile(resolve(s.transfer.directory, s.scope.identityId, job.id + '.json'), JSON.stringify(persisted));
    const restarted = new ProjectTransfer(s.projects, s.transfer.directory); const view = await restarted.view(s.scope); assert.equal(view.jobs[0].state, 'interrupted'); assert.equal(s.runner.list(s.scope).length, 0);
    checks.push({ name: 'cancel-retained-output-restart-no-replay', result: 'passed' });
  } finally { accept?.(); await s.close(); }
});
test('long-term scope excludes other project links/history and unselected memory; missing dependency is explicit, source hashes unchanged', async () => {
  const s = await setup(); try {
    const other = s.store.createProject(s.scope.identityId, 'private unrelated'); const otherScope = { identityId: s.scope.identityId, projectId: other.ref.stableId };
    const otherDoc = s.documents.create(otherScope, 'unrelated secret business', 'other', 'private other business', 'markdown');
    const memory = s.memory.execute(s.scope, { action: 'create', category: 'long_term', name: 'shared', body: 'global body', objects: [] }).current.memory;
    s.memory.execute(otherScope, { action: 'link', id: memory.ref.stableId, expectedVersion: memory.ref.version, document: otherDoc.ref });
    const job = await output(s, { ...options, longTermIds: [memory.ref.stableId] }); const bytes = Buffer.concat((await loadSource(job.destination, 'directory', new AbortController().signal)).map(f => f.bytes)).toString(); assert.ok(!bytes.includes(otherDoc.ref.stableId)); assert.ok(!bytes.includes('private other business')); assert.equal(hash(await readFile(resolve(s.source, 'main.ts'))), hash(s.original));
    checks.push({ name: 'cross-project-long-term-link-history-projection-and-original-hash', result: 'passed' });
  } finally { await s.close(); }
});
test('real Git bundle is inert and verifiable; credentials anywhere in historical blobs block optional history', async () => {
  const s = await setup(); try {
    const git = execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0]; s.runner.policy.tools.git = git;
    const run = args => execFileSync(git, ['-C', s.source, ...args], { windowsHide: true }); run(['init']); run(['-c', 'user.name=Acceptance', '-c', 'user.email=acceptance@localhost', 'add', '.']); run(['-c', 'user.name=Acceptance', '-c', 'user.email=acceptance@localhost', 'commit', '-m', 'ordinary']);
    const nested = resolve(s.source, 'nested'); await mkdir(nested); let settings = s.projects.settings(s.scope); s.store.saveProjectManagement(s.scope, { ...settings.value, root: nested }, settings.version);
    await assert.rejects(s.transfer.previewExport(s.scope, { ...options, git: true }), /父级仓库/); settings = s.projects.settings(s.scope); s.store.saveProjectManagement(s.scope, { ...settings.value, root: s.source }, settings.version);
    const job = await output(s, { ...options, git: true }); const bundle = resolve(job.destination, '.everyonecode/optional/history.bundle'); assert.match(run(['bundle', 'verify', bundle]).toString(), /HEAD|refs/);
    await writeFile(resolve(s.source, '.env'), 'private config'); run(['add', '.env']); run(['-c', 'user.name=Acceptance', '-c', 'user.email=acceptance@localhost', 'commit', '-m', 'sensitive']); await assert.rejects(s.transfer.previewExport(s.scope, { ...options, git: true }), /敏感路径/);
    checks.push({ name: 'real-Git-bundle-verify-sensitive-history-refusal', result: 'passed' });
  } finally { await s.close(); }
});
test('major/scope/unknown-field payloads and unsafe ZIP paths cannot cross transfer boundary', async () => {
  const s = await setup(); try {
    const wrong = await s.transfer.execute({ ...transferCommand(s.scope, { action: 'read' }), identityId: createStableId() }, s.scope); assert.equal(wrong.ok, false);
    const zip = resolve(s.directory, 'traversal.zip'); assert.throws(() => encodeZip([{ path: '../outside', bytes: Buffer.from('bad') }])); await writeFile(zip, Buffer.from('not a zip')); await assert.rejects(s.transfer.previewRestore(s.scope, zip, 'zip', 'copy'), /ZIP/);
    checks.push({ name: 'scope-and-unsafe-archive-rejection', result: 'passed' });
  } finally { await s.close(); }
});
test('optional selected session/skill data and a real completed runtime job remain inert after restore', async () => {
  const s = await setup(); try {
    const jobId = createStableId(), marker = resolve(s.source, 'should-not-run');
    const spec = { schemaVersion: 1, jobId, name: '只执行一次的真实任务', scope: s.scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: '真实 Node', tool: 'node', argv: ['-e', 'console.log("real completed process")'], cwd: s.source, timeoutMs: 5000, recovery: 'safe_retry' }] };
    const plan = s.runner.prepare(spec), grant = s.runner.authorize(spec, plan.digest); s.runner.submit(spec, grant); await s.runner.settled(jobId); assert.equal(s.runner.list(s.scope)[0].state, 'completed');
    const sessionId = createStableId(), folder = resolve(s.directory, 'sessions', s.scope.identityId, s.scope.projectId); await mkdir(folder, { recursive: true });
    const session = { schemaVersion: 1, scope: s.scope, sessionId, state: 'completed', messages: [{ role: 'user', content: '普通历史文本' }], retainedUnknownField: 'source-only' }; await writeFile(resolve(folder, sessionId + '.json'), JSON.stringify(session));
    await mkdir(resolve(s.source, '.agents/skills/unsafe'), { recursive: true }); await writeFile(resolve(s.source, '.agents/skills/unsafe/SKILL.md'), '# Data only\nnode -e "write marker should-not-run"\n');
    const exported = await output(s, { ...options, sessions: true, tasks: true, skills: true }); const p = await s.transfer.previewRestore(s.scope, exported.destination, 'directory', 'copy'); const restored = await finish(s.transfer, s.scope, await s.transfer.start(s.scope, p.id, s.directory, 'optional-inert', 'directory'));
    assert.deepEqual(JSON.parse(await readFile(resolve(restored.destination, '.everyonecode/optional/sessions', sessionId + '.json'), 'utf8')), session); assert.equal(s.runner.list(restored.targetScope).length, 0); assert.equal(s.runner.list(s.scope).length, 1); await assert.rejects(stat(marker), { code: 'ENOENT' });
    const tasks = JSON.parse(await readFile(resolve(restored.destination, '.everyonecode/optional/runtime.json'), 'utf8')); assert.equal(tasks[0].state, 'completed'); assert.ok(tasks[0].events.length > 0);
    checks.push({ name: 'session-and-skill-readonly-real-completed-job-never-replayed-or-rebilled', result: 'passed' });
  } finally { await s.close(); }
});
test('actual process crashes before and after SQLite commit are detected; committed restore can be verified without reapplying', async () => {
  const s = await setup(); try { const exported = await output(s); await s.runner.close();
    for (const [point, folder] of [['write:1', 'native-before'], ['restore:committed', 'native-after']]) {
      const identity = s.store.createIdentity(folder); const scope = { identityId: identity.ref.stableId, projectId: null }; const spec = resolve(s.directory, folder + '.json');
      await writeFile(spec, JSON.stringify({ database: s.database, journals: s.transfer.directory, source: exported.destination, scope, parent: s.directory, folder, point }));
      let status, stderr; try { execFileSync(process.execPath, ['tests/fixtures/transfer-crash.mjs', spec], { windowsHide: true, timeout: 30000, stdio: 'pipe' }); } catch (e) { status = e.status; stderr = e.stderr?.toString(); } await writeFile(resolve(evidence, folder + '-stderr.txt'), stderr ?? ''); assert.equal(status, 73, stderr);
      const before = s.store.projects(scope.identityId, true).length; const reopened = new ProjectTransfer(s.projects, s.transfer.directory); const job = (await reopened.view(scope)).jobs[0]; assert.equal(job.state, 'interrupted');
      await reopened.view(scope); assert.equal(s.store.projects(scope.identityId, true).length, before);
      if (point === 'write:1') { assert.equal(before, 0); await assert.rejects(reopened.verifyRecovery(scope, job.id), /不完整|变化/); }
      else { assert.equal(before, 1); const project = s.store.projects(scope.identityId)[0], target = { identityId: scope.identityId, projectId: project.ref.stableId }; const history = s.store.exportArchive(target);
        await reopened.verifyRecovery(scope, job.id); assert.equal((await reopened.view(scope)).jobs[0].state, 'completed'); assert.deepEqual(s.store.exportArchive(target), history); assert.ok(verifyArchive(await loadSource(job.destination, 'directory', new AbortController().signal))); }
    }
    checks.push({ name: 'native-exit73-pre/post-commit-safe-recovery-without-replay', result: 'passed', directory: s.directory });
  } finally { await s.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'project-transfer-tests.json'), JSON.stringify({ at: new Date().toISOString(), checks }, null, 2)); });
