import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { sample, command, draft, edit } from '../fixtures/changeset-service.mjs';
import { run } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/changesets'); await mkdir(evidence, { recursive: true }); const results = [];
test('source/document/memory apply and targeted undo preserve bytes, anchors, all immutable history and unrelated later edits', async () => {
  const s = await sample(); try {
    const anchor = s.doc.documentInfo.anchors[1].id; const plan = await s.service.plan(s.scope, s.proposal); const id = plan.current.ref.stableId;
    await s.service.apply(s.scope, id, plan.selected); const version = s.service.view(s.scope, id).current.ref.version;
    await s.service.apply(s.scope, id, plan.selected); assert.equal(s.service.view(s.scope, id).current.ref.version, version);
    assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).body, '修改要求\n\n保留段落'); assert.equal(s.memory.read(s.scope, s.mem.ref.stableId).memory.body, '修改记忆'); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).documentInfo.anchors.find(a => a.id === anchor).state, 'exact');
    const unrelated = s.documents.create(s.scope, '其他作者', 'other', '后续无关改动', 'text'); const undone = await s.service.undo(s.scope, id); assert.equal(undone.phase, 'recovered');
    assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).body, s.doc.body); assert.equal(s.memory.read(s.scope, s.mem.ref.stableId).memory.body, s.mem.body);
    assert.equal(s.documents.read(s.scope, unrelated.ref.stableId).body, '后续无关改动'); assert.deepEqual(s.store.historyVersion(s.scope, { kind: 'document', stableId: s.doc.ref.stableId }, 1).entity, s.doc); assert.equal(s.store.history(s.scope, { kind: 'memory', stableId: s.mem.ref.stableId }).length, 3);
    const repeated = await s.service.undo(s.scope, id); assert.equal(repeated.current.ref.version, undone.current.ref.version);
    results.push({ name: 'joint-apply-targeted-undo-history-anchors-idempotency', result: 'passed', directory: s.directory });
  } finally { await s.close(); }
});
test('stale file and SQLite baselines refuse overwrite; dependency-breaking partial selection and unsafe automatic application refuse', async () => {
  const s = await sample(); try {
    const dependency = { item: `entity:memory:${s.mem.ref.stableId}`, requires: ['file:main.ts'] }; s.proposal.dependencies.push(dependency);
    const plan = await s.service.plan(s.scope, s.proposal); const id = plan.current.ref.stableId;
    await assert.rejects(s.service.apply(s.scope, id, [dependency.item]), /破坏条目依赖/); await assert.rejects(s.service.apply(s.scope, id, plan.selected, true), /自动应用/);
    await writeFile(resolve(s.source, 'main.ts'), '用户新改动'); await assert.rejects(s.service.apply(s.scope, id, plan.selected), /文件基线/); assert.equal(await readFile(resolve(s.source, 'main.ts'), 'utf8'), '用户新改动');
    await writeFile(resolve(s.source, 'main.ts'), s.original); const other = new LocalStore(s.database); try { const doc = s.documents.read(s.scope, s.doc.ref.stableId); other.save(s.scope, edit(doc, '其他连接内容')); } finally { other.close(); }
    await assert.rejects(s.service.apply(s.scope, id, plan.selected), /基线/); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original);
    const partial = await s.service.plan(s.scope, draft([{ path: 'new.ts', operation: 'create', content: '新文件' }], [edit(s.memory.read(s.scope, s.mem.ref.stableId).memory, '单项记忆')]));
    const result = await s.service.apply(s.scope, partial.current.ref.stableId, [`entity:memory:${s.mem.ref.stableId}`]); assert.ok(result.current.validations.every(v => v.result === 'not_run')); assert.equal(await readFile(resolve(s.source, 'unrelated.ts'), 'utf8'), '手工业务逻辑\r\n');
    results.push({ name: 'files-and-db-cas-dependency-closure-selection-revalidation', result: 'passed' });
  } finally { await s.close(); }
});
test('guarded SQLite transaction rejects invalid references with full rollback; selected new and archived entities restore safely', async () => {
  const s = await sample(); try {
    const invalid = edit(s.mem, '失败记忆'); invalid.entity.objects = [{ ...s.doc.ref, stableId: createStableId() }]; const before = s.store.revision(s.scope);
    assert.throws(() => s.store.saveBatchAtRevision(s.scope, [edit(s.doc, '失败正文'), invalid], before), /Referenced/); assert.equal(s.store.revision(s.scope), before); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).body, s.doc.body);
    const entity = { schemaVersion: 1, name: '新功能', ref: { ...s.scope, kind: 'feature', stableId: createStableId(), version: 1 }, description: '真实功能' };
    const plan = await s.service.plan(s.scope, draft([], [{ entity, expectedVersion: 0 }, { ...edit(s.mem, s.mem.body), archived: true }])); await s.service.apply(s.scope, plan.current.ref.stableId, plan.selected); assert.equal(s.store.get(s.scope, { kind: 'memory', stableId: s.mem.ref.stableId }).archived, true);
    await s.service.undo(s.scope, plan.current.ref.stableId); assert.equal(s.store.get(s.scope, { kind: 'feature', stableId: entity.ref.stableId }).archived, true); assert.equal(s.store.get(s.scope, { kind: 'memory', stableId: s.mem.ref.stableId }).archived, false);
    results.push({ name: 'actual-db-atomic-reference-rollback-create-archive-undo', result: 'passed' });
  } finally { await s.close(); }
});
test('injected disk failure, cancel and a second writer before commit restore source without overwriting independent material', async () => {
  for (const mode of ['disk', 'cancel', 'db']) {
    const s = await sample(); try {
      let injected = false; const service = new ChangeSetService(s.projects, s.journals, async point => { if (point !== 'file:0' || injected) return; injected = true;
        if (mode === 'disk') throw new Error('injected disk failure');
        if (mode === 'cancel') await service.execute(command(s.scope, { action: 'cancel', id }), s.scope);
        if (mode === 'db') { const other = new LocalStore(s.database); try { other.save(s.scope, edit(s.mem, '并发资料必须保留')); } finally { other.close(); } }
      });
      const plan = await service.plan(s.scope, s.proposal); const id = plan.current.ref.stableId; const result = await service.execute(command(s.scope, { action: 'apply', id, selected: plan.selected, automatic: false }), s.scope);
      assert.equal(result.ok, false); assert.equal(mode === 'cancel' ? result.error.code : true, mode === 'cancel' ? 'CANCELLED' : true); assert.equal(service.view(s.scope, id).phase, 'recovered'); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).body, s.doc.body); assert.equal(s.memory.read(s.scope, s.mem.ref.stableId).memory.body, mode === 'db' ? '并发资料必须保留' : s.mem.body);
    } finally { await s.close(); }
  }
  results.push({ name: 'real-files-db-fault-cancellation-and-racing-writer-recovery', result: 'passed' });
});
test('actual process crash before/after SQLite commit and during undo is detected; recovery never repeats committed work', async () => {
  for (const [point, mode] of [['file:0', 'apply'], ['after-commit', 'apply'], ['file:0', 'undo'], ['after-commit', 'undo']]) {
    const s = await sample(); let projects, runner; try {
      const plan = await s.service.plan(s.scope, s.proposal); const id = plan.current.ref.stableId; if (mode === 'undo') await s.service.apply(s.scope, id, plan.selected);
      await s.projects.close(); await s.runner.close(); const crash = await run(process.execPath, ['tests/fixtures/changeset-crash.mjs', s.database, JSON.stringify(s.scope), s.journals, id, point, mode], { echo: false, timeout: 30000 }); assert.equal(crash.exitCode, 73, crash.output);
      runner = new JobRunner(s.database, { roots: [s.source], tools: { node: process.execPath } }); projects = new ProjectService(s.database, runner); const service = new ChangeSetService(projects, s.journals);
      const outcome = await service.recover(s.scope, id); const applied = mode === 'apply' ? point === 'after-commit' : point !== 'after-commit'; assert.equal(outcome.phase, applied ? 'applied' : 'recovered'); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).body, applied ? '修改要求\n\n保留段落' : s.doc.body); assert.equal(await readFile(resolve(s.source, 'main.ts'), 'utf8'), applied ? s.proposal.files[0].content : s.original.toString());
      const version = outcome.current.ref.version; assert.equal((await service.recover(s.scope, id)).current.ref.version, version);
      results.push({ name: `native-crash-${mode}-${point}`, result: 'passed', crashExitCode: 73, directory: s.directory });
    } finally { await projects?.close(); await runner?.close(); s.store.close(); }
  }
});
test('crash recovery with later external edit blocks all reversion until reconciled, and preserves unknown external effects', async () => {
  const s = await sample(); let projects, runner; try {
    s.proposal.externalEffects.push({ id: createStableId(), description: '远程操作结果未知', state: 'unknown', recovery: '先人工查询远程状态，禁止自动重复执行' });
    const plan = await s.service.plan(s.scope, s.proposal); const id = plan.current.ref.stableId; await s.projects.close(); await s.runner.close(); assert.equal((await run(process.execPath, ['tests/fixtures/changeset-crash.mjs', s.database, JSON.stringify(s.scope), s.journals, id, 'file:0'], { echo: false })).exitCode, 73);
    runner = new JobRunner(s.database, { roots: [s.source], tools: { node: process.execPath } }); projects = new ProjectService(s.database, runner); const service = new ChangeSetService(projects, s.journals);
    assert.throws(() => projects.acquireSource(s.scope), /未完成变更集/); await writeFile(resolve(s.source, 'main.ts'), '崩溃后用户编辑'); await assert.rejects(service.recover(s.scope, id), /第三方修改/); assert.equal(await readFile(resolve(s.source, 'main.ts'), 'utf8'), '崩溃后用户编辑'); assert.equal(service.view(s.scope, id).phase, 'blocked');
    await writeFile(resolve(s.source, 'main.ts'), s.proposal.files[0].content); const recovered = await service.recover(s.scope, id); assert.equal(recovered.phase, 'recovered'); assert.equal(recovered.current.externalEffects[0].state, 'unknown'); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original);
    results.push({ name: 'native-crash-external-edit-conflict-no-overwrite-unknown-effects', result: 'passed' });
  } finally { await projects?.close(); await runner?.close(); s.store.close(); }
});
test('design state, confirmation invalidation and local automatic policy use real owner contracts; scope/paths refuse unsafe inputs', async () => {
  const s = await sample(); try {
    const engine = new DesignEngine(s.store); const state = engine.create(s.scope, 'Android设计', 'android'); const doc = engine.read(s.scope, state.design.ref.stableId).document; const next = structuredClone(state); next.design.name = '改名保持ID';
    const plan = await s.service.plan(s.scope, draft([], [edit(doc, JSON.stringify(next))])); await s.service.apply(s.scope, plan.current.ref.stableId, plan.selected, true); assert.equal(engine.read(s.scope, doc.ref.stableId).state.design.name, '改名保持ID'); await s.service.undo(s.scope, plan.current.ref.stableId); assert.equal(engine.read(s.scope, doc.ref.stableId).state.design.name, 'Android设计');
    let tech = s.documents.create(s.scope, '技术方案', 'technical', '技术正文', 'text'); tech = s.documents.associate(s.scope, tech.ref.stableId, tech.ref.version, s.doc.ref); tech = s.documents.confirm(s.scope, tech.ref.stableId, tech.ref.version);
    const p = await s.service.plan(s.scope, draft([], [edit(s.doc, '要求改版')])); assert.equal(p.items.length, 2); await assert.rejects(s.service.apply(s.scope, p.current.ref.stableId, [p.items[0].id]), /依赖/); await s.service.apply(s.scope, p.current.ref.stableId, p.selected); assert.equal(s.documents.read(s.scope, tech.ref.stableId).status, 'review_required');
    const wrong = await s.service.execute(command({ ...s.scope, projectId: createStableId() }, { action: 'list' }), s.scope); assert.equal(wrong.error.code, 'CONFLICT'); await assert.rejects(s.service.plan(s.scope, draft([{ path: '../outside', operation: 'create', content: 'no' }])), /INVALID/);
    const outside = resolve(s.directory, 'outside'); await mkdir(outside); await symlink(outside, resolve(s.source, 'linked'), 'junction'); await assert.rejects(s.service.plan(s.scope, draft([{ path: 'linked/file.ts', operation: 'create', content: 'no' }])), /链接/);
    results.push({ name: 'real-design-confirmation-consumers-automatic-policy-scope-paths', result: 'passed' });
  } finally { await s.close(); }
});
test('automatic code policy executes reviewed real Runtime validation against staged code; failed and cancelled jobs restore code', async () => {
  for (const mode of ['passed', 'failed', 'cancelled']) {
    const s = await sample(); try {
      const proposal = draft([{ path: 'checked.js', operation: 'create', content: mode === 'failed' ? 'export const = broken;' : 'export const value = 42;' }]);
      proposal.checks = [{ name: '实际 Node 语法检查', tool: 'node', argv: mode === 'cancelled' ? ['-e', 'setTimeout(()=>{},30000)'] : ['--check', 'checked.js'], timeoutMs: 60000 }];
      const p = await s.service.plan(s.scope, proposal); const id = p.current.ref.stableId;
      const applying = s.service.execute(command(s.scope, { action: 'apply', id, selected: p.selected, automatic: true }), s.scope);
      if (mode === 'cancelled') { for (let i = 0; i < 200 && !s.runner.list(s.scope).some(j => j.state === 'running'); i++) await new Promise(r => setTimeout(r, 20)); await s.service.execute(command(s.scope, { action: 'cancel', id }), s.scope); }
      const result = await applying; const job = s.runner.list(s.scope)[0]; assert.equal(job.state, mode === 'passed' ? 'completed' : mode === 'failed' ? 'failed' : 'cancelled');
      assert.equal(result.ok, mode === 'passed'); const view = s.service.view(s.scope, id); assert.equal(view.current.validations.find(v => v.name === 'project-runtime-validation').result, mode === 'passed' ? 'passed' : 'failed');
      if (mode === 'passed') { assert.equal(await readFile(resolve(s.source, 'checked.js'), 'utf8'), proposal.files[0].content); await s.service.undo(s.scope, id); }
      else assert.equal(view.phase, 'recovered');
      await assert.rejects(readFile(resolve(s.source, 'checked.js')), error => error.code === 'ENOENT');
      results.push({ name: 'real-runtime-automatic-validation-' + mode, result: 'passed', jobId: job.spec.jobId, state: job.state, steps: job.steps });
    } finally { await s.close(); }
  }
});
test('snapshot corruption and pending changes on a shared source root refuse recovery and cross-identity writers', async () => {
  const s = await sample(); try {
    const plan = await s.service.plan(s.scope, s.proposal); const id = plan.current.ref.stableId; const path = resolve(s.journals, s.scope.identityId, s.scope.projectId, id + '.json'); const original = await readFile(path, 'utf8'); const corrupt = JSON.parse(original); corrupt.files[0].before = Buffer.from('损坏快照').toString('base64'); await writeFile(path, JSON.stringify(corrupt));
    assert.throws(() => s.service.view(s.scope, id), /快照校验/); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original); await writeFile(path, original);
    const second = s.store.createIdentity('另一身份'); const project = s.store.createProject(second.ref.stableId, '共享源码', { schemaVersion: 1, root: s.source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const otherScope = { identityId: second.ref.stableId, projectId: project.ref.stableId };
    const change = s.service.view(s.scope, id).current; s.store.save(s.scope, { entity: { ...change, status: 'applying', ref: { ...change.ref, version: 2 } }, expectedVersion: 1 }); assert.throws(() => s.projects.acquireSource(otherScope), /未完成变更集/);
    const result = await s.projects.execute({ ...command(s.scope, { action: 'bind-directory', expectedVersion: 1 }), name: 'projects.execute' }, s.scope, s.source); assert.equal(result.ok, false);
    results.push({ name: 'snapshot-sha256-and-cross-identity-persistent-source-guard', result: 'passed' });
  } finally { await s.close(); }
});
test('last-moment cancellation still restores, and undo refuses later selected-object edits while accepting unrelated project metadata', async () => {
  const s = await sample(); try {
    let id; const cancelService = new ChangeSetService(s.projects, s.journals, async point => { if (point === 'before-commit') await cancelService.execute(command(s.scope, { action: 'cancel', id }), s.scope); });
    const p = await cancelService.plan(s.scope, s.proposal); id = p.current.ref.stableId; const cancelled = await cancelService.execute(command(s.scope, { action: 'apply', id, selected: p.selected, automatic: false }), s.scope); assert.equal(cancelled.error.code, 'CANCELLED'); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original); assert.equal(s.documents.read(s.scope, s.doc.ref.stableId).body, s.doc.body);
    const next = await s.service.plan(s.scope, s.proposal); await s.service.apply(s.scope, next.current.ref.stableId, next.selected);
    const settings = s.projects.settings(s.scope); s.store.saveProjectManagement(s.scope, { ...settings.value, lastOpenedAt: new Date().toISOString() }, settings.version); await s.service.undo(s.scope, next.current.ref.stableId); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original);
    const doc = s.documents.read(s.scope, s.doc.ref.stableId); const later = await s.service.plan(s.scope, draft([], [edit(doc, '准备接受内容')])); await s.service.apply(s.scope, later.current.ref.stableId, later.selected); const current = s.documents.read(s.scope, doc.ref.stableId); s.documents.edit(s.scope, doc.ref.stableId, current.ref.version, current.name, '另一作者后续修改', '手工编辑');
    await assert.rejects(s.service.undo(s.scope, later.current.ref.stableId), /应用后资料已被修改/); assert.equal(s.documents.read(s.scope, doc.ref.stableId).body, '另一作者后续修改'); results.push({ name: 'precommit-cancel-metadata-safe-undo-and-postcommit-user-edits-refused', result: 'passed' });
  } finally { await s.close(); }
});
test('owner validation refuses corrupted baseline document metadata before file or material changes', async () => {
  const s = await sample(); try {
    s.store.save(s.scope, edit(s.doc, '绕过文档中心的外部改写')); const bad = s.store.get(s.scope, { kind: 'document', stableId: s.doc.ref.stableId }).entity;
    await assert.rejects(s.service.plan(s.scope, draft(s.proposal.files, [edit(bad, '不能静默修复')])), /changed outside|元数据/); assert.deepEqual(await readFile(resolve(s.source, 'main.ts')), s.original); assert.equal(s.store.scan(s.scope).filter(r => r.entity.ref.kind === 'changeset').length, 0); results.push({ name: 'owner-contract-corrupted-baseline-refused-before-mutation', result: 'passed' });
  } finally { await s.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'changesets-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results }, null, 2)); });
