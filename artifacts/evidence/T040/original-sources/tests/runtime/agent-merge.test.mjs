import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { mergeFixture, check } from '../fixtures/agent-merge.mjs';
import { createStableId } from '../../packages/domain/dist/index.js';
import { mergeCommand } from '../../packages/agent-orchestrator/dist/merge/protocol.js';
import { AgentMergeService } from '../../packages/agent-orchestrator/dist/merge/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { aggregateUsage } from '../../packages/usage/dist/index.js';
import { calculateQuote, sumQuotes } from '../../packages/pricing/dist/index.js';
import { until } from '../fixtures/agent.mjs';
import { root } from '../../tooling/process.mjs';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { GitService } from '../../packages/git/dist/index.js';
import { WorkspaceService } from '../../packages/agent-orchestrator/dist/workspace.js';
import { usage as pricedUsage, source as priceSource } from '../fixtures/pricing.mjs';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { componentClaims, concurrentConflicts } from '../../packages/consistency/dist/merge.js';
const receipts = [];
test('different page files merge through one real ChangeSet, execute joint behavior, retain dirty user bytes, and aggregate bottom requests once', async () => {
  const f = await mergeFixture();
  try {
    await writeFile(resolve(f.source, 'user-uncommitted.txt'), '用户未提交内容，必须保留');
    const selections = await f.produce([{ contents: { 'page-0.mjs': 'export const pageValue=10;\n' } }, { contents: { 'page-1.mjs': 'export const pageValue=20;\n' } }]);
    let v = await f.analyze(selections); assert.equal(v.current.record.conflicts.length, 0);
    await assert.rejects(f.plan(v), /联合|命令|冲突/);
    const command = check(['-e', "const a=await import('./page-0.mjs'),b=await import('./page-1.mjs');if(a.pageValue+b.pageValue!==30)process.exit(9);console.log('joint-page-behavior=30')"]);
    v = await f.resolveReview(v, [command]); v = await f.plan(v);
    const id = v.current.record.id, changeId = v.change.current.ref.stableId;
    assert.equal(v.state, 'ready'); v = await f.mergeCall({ action: 'apply', id }); assert.equal(v.state, 'verified'); assert.equal(v.change.current.validations.find(v => v.name === 'project-runtime-validation').result, 'passed');
    assert.equal((await f.sourceFile(0)).trim(), 'export const pageValue=10;'); assert.equal((await f.sourceFile(1)).trim(), 'export const pageValue=20;'); assert.equal(await readFile(resolve(f.source, 'user-uncommitted.txt'), 'utf8'), '用户未提交内容，必须保留');
    const version = f.store.revision(f.scope); await f.mergeCall({ action: 'apply', id }); assert.equal(f.store.revision(f.scope), version);
    const double = [...v.usage.records, ...v.usage.records]; assert.equal(aggregateUsage(double).requests, v.usage.summary.requests); assert.equal(aggregateUsage(double).duplicates, v.usage.summary.requests);
    const quotes = v.usage.records.map(u => calculateQuote(u)); assert.deepEqual(sumQuotes([...quotes, ...quotes]), sumQuotes(quotes)); assert.equal(sumQuotes(quotes).unknownCount, v.usage.summary.requests);
    const priceModel = { ...f.model, endpointType: 'anthropic-messages' }, prices = priceSource(priceModel), known = [0, 1].map(() => calculateQuote(pricedUsage(priceModel, undefined, f.scope), prices));
    assert.equal(sumQuotes([...known, ...known]).currencies[0].amount, '12'); assert.equal(sumQuotes([...known, ...known]).unknownCount, 0);
    const beforeCalls = f.server.seen.length; const restarted = new AgentMergeService(f.workspace, new ChangeSetService(f.projects, f.changes.journalRoot));
    const read = await restarted.execute(mergeCommand(f.scope, { action: 'read', id }), f.scope, await f.entries()); assert.equal(read.value.state, 'verified'); assert.equal(f.server.seen.length, beforeCalls);
    await f.mergeCall({ action: 'undo', id }); assert.equal(await f.sourceFile(0), 'export const pageValue=0;\n'); assert.equal(await f.sourceFile(1), 'export const pageValue=1;\n');
    for (const e of await f.entries()) assert.match(await readFile(resolve(e.workspace.root, e.workspace.files[0]), 'utf8'), /(?:10|20)/);
    receipts.push({ name: 'two-pages-real-ChangeSet-joint-process-idempotence-undo-isolated-products-and-request-cost-dedup', result: 'passed', changeId, requests: v.usage.summary.requests, usage: v.usage.summary, calls: beforeCalls });
  } finally { await f.close(); }
});
test('different files changing one interface contract conflict, and independent tests cannot make a failing combined behavior pass', async () => {
  const f = await mergeFixture();
  try {
    await writeFile(resolve(f.source, 'page-0.mjs'), "export const amount=1; export async function submit(){return fetch('/items',{method:'POST',body:JSON.stringify({amount})});}\n");
    await writeFile(resolve(f.source, 'page-1.mjs'), 'export const limit=2;\n');
    // server.ts imports this real symbol; route dependency follows TS symbol bindings across files.
    await writeFile(resolve(f.source, 'server.ts'), "import Fastify from 'fastify';import {limit} from './page-1.mjs';const app=Fastify();function handle(){return {limit};}app.post('/items',handle);\n");
    await f.configure([{}, {}]);
    const selections = await f.produce([{ contents: { 'page-0.mjs': "export const amount=3; export async function submit(){return fetch('/items',{method:'POST',body:JSON.stringify({amount})});}\n" } }, { contents: { 'page-1.mjs': 'export const limit=4;\n' } }]);
    let v = await f.analyze(selections), semantic = v.current.record.conflicts.find(c => c.key === 'interface:POST:/items'); assert.ok(semantic, JSON.stringify(v.current.record.conflicts)); assert.equal(semantic.owners.length, 2);
    const isolated = [];
    for (const e of await f.entries()) { const { execFileSync } = await import('node:child_process'); isolated.push(execFileSync(process.execPath, ['-e', "const a=await import('./page-0.mjs'),b=await import('./page-1.mjs');if(a.amount+b.limit>6)process.exit(8);console.log('individual-pass')"], { cwd: e.workspace.root, encoding: 'utf8' }).trim()); }
    assert.deepEqual(isolated, ['individual-pass', 'individual-pass']);
    const checks = [check(['-e', "const a=await import('./page-0.mjs'),b=await import('./page-1.mjs');if(a.amount+b.limit>6)process.exit(9);console.log('joint-pass')"])];
    v = await f.resolveReview(v, checks); await assert.rejects(f.plan(v), /冲突/);
    v = await f.resolveReview(v, checks, v.current.record.conflicts.map(c => ({ key: c.key, choice: 'reviewed', reason: '明确核对共同接口并运行组合业务规则断言' }))); v = await f.plan(v); const id = v.current.record.id;
    await assert.rejects(f.mergeCall({ action: 'apply', id }), /验证未通过|Runtime|项目验证/);
    v = await f.mergeCall({ action: 'read', id }); assert.equal(v.state, 'needs-repair'); assert.equal(v.change.phase, 'recovered'); assert.equal(v.change.current.validations.find(v => v.name === 'project-runtime-validation').result, 'failed');
    assert.match(await f.sourceFile(0), /amount=1/); assert.match(await f.sourceFile(1), /limit=2/); for (const e of await f.entries()) assert.equal(e.products[0].phase, 'applied');
    receipts.push({ name: 'cross-file-TS-interface-dependency-conflict-and-individual-pass-joint-exit9-needs-repair', result: 'passed', independentOutputs: isolated, independentRule: 'amount + limit <= 6', conflicts: v.current.record.conflicts, phase: v.change.phase, validations: v.change.current.validations });
  } finally { await f.close(); }
});
test('same memory and confirmed document use explicit version conflict decisions, never last writer wins', async () => {
  const f = await mergeFixture();
  try {
    const memory = { schemaVersion: 1, ref: { ...f.scope, kind: 'memory', stableId: createStableId(), version: 1 }, name: '同一项目规则', category: 'project', body: 'old-rule', objects: [], status: 'candidate' };
    const docs = new DocumentCenter(f.store), draftDoc = docs.create(f.scope, '共同说明', 'other', 'original-document', 'text');
    docs.confirm(f.scope, draftDoc.ref.stableId, draftDoc.ref.version); const doc = docs.read(f.scope, draftDoc.ref.stableId);
    f.store.save(f.scope, { entity: memory, expectedVersion: 0 });
    const base = (await f.planCall({ action: 'read', id: f.planId })).current.state.draft;
    await f.configure([0, 1].map(i => ({ objects: [...base.tasks[i].objects, memory.ref, doc.ref] })));
    const selections = await f.produce([0, 1].map(i => ({ contents: { [`page-${i}.mjs`]: `export const pageValue=${i + 10};\n` }, updates: [memory, doc].map(e => ({ expectedVersion: e.ref.version, entity: { ...e, status: e.ref.kind === 'document' ? 'draft' : e.status, ref: { ...e.ref, version: e.ref.version + 1 }, body: i === 0 ? 'first-agent' : 'second-agent' } })) })));
    let v = await f.analyze(selections); assert.ok(v.current.record.conflicts.find(c => c.key === 'entity:memory:' + memory.ref.stableId)); assert.ok(v.current.record.conflicts.find(c => c.key === 'entity:document:' + doc.ref.stableId));
    const resolutions = v.current.record.conflicts.map(c => ({ key: c.key, choice: 'agent', assignmentId: selections[0].assignmentId, reason: '选用第一方已核对规则，另一方保留隔离成果' }));
    v = await f.resolveReview(v, [check(['-e', "const a=await import('./page-0.mjs');if(a.pageValue!==10)process.exit(8)"])], resolutions); v = await f.plan(v); v = await f.mergeCall({ action: 'apply', id: v.current.record.id });
    assert.equal(v.state, 'verified'); assert.equal(f.store.get(f.scope, { kind: 'memory', stableId: memory.ref.stableId }).entity.body, 'first-agent'); assert.equal(f.store.get(f.scope, { kind: 'document', stableId: doc.ref.stableId }).entity.body, 'first-agent');
    assert.equal(f.store.scan(f.scope).filter(r => r.entity.ref.kind === 'memory' && r.entity.name === memory.name).length, 1);
    assert.equal(f.store.get(f.scope, { kind: 'document', stableId: doc.ref.stableId }).entity.status, 'review_required');
    receipts.push({ name: 'same-memory-and-document-CAS-explicit-choice-no-silent-overwrite', result: 'passed', conflicts: v.current.record.conflicts.map(c => c.key) });
  } finally { await f.close(); }
});
test('different UUID memories with the same project/object/content require explicit dedup and preserve only one candidate', async () => {
  const f = await mergeFixture();
  try {
    const tasks = (await f.planCall({ action: 'read', id: f.planId })).current.state.draft.tasks, common = tasks[0].objects.find(o => o.kind === 'feature'); assert.ok(common);
    const selections = await f.produce([0, 1].map(i => ({ contents: { [`page-${i}.mjs`]: `export const pageValue=${i + 10};\n` }, updates: [{ expectedVersion: 0, entity: { schemaVersion: 1, ref: { ...f.scope, kind: 'memory', stableId: createStableId(), version: 1 }, name: '不同名称也按正文及范围去重 ' + i, category: 'feature', objects: [common], body: 'shared-rule', status: 'candidate' } }] })));
    let v = await f.analyze(selections), conflict = v.current.record.conflicts.find(c => c.kind === 'duplicate-memory'); assert.ok(conflict);
    v = await f.resolveReview(v, [check(['-e', "if((await import('./page-0.mjs')).pageValue!==10)process.exit(8)"])], [{ key: conflict.key, choice: 'agent', assignmentId: selections[0].assignmentId, reason: '保留一个候选；第二份在隔离库保留' }]); v = await f.plan(v); v = await f.mergeCall({ action: 'apply', id: v.current.record.id }); assert.equal(v.state, 'verified');
    assert.equal(f.store.scan(f.scope).filter(r => r.entity.ref.kind === 'memory' && r.entity.body === 'shared-rule').length, 1);
    receipts.push({ name: 'distinct-memory-UUID-semantic-duplicate-explicit-dedup', result: 'passed', conflict: conflict.key });
  } finally { await f.close(); }
});
test('main code/material drift, foreign scope, fake product and modified isolated output refuse without destroying artifacts', async () => {
  const f = await mergeFixture();
  try {
    const selections = await f.produce([{ contents: { 'page-0.mjs': 'export const pageValue=10;\n' } }]); let v = await f.analyze(selections);
    v = await f.resolveReview(v, [check(['-e', 'process.exit(0)'])]); v = await f.plan(v); const id = v.current.record.id;
    await writeFile(resolve(f.source, 'new-user-file.txt'), 'post-review-user-data'); await assert.rejects(f.mergeCall({ action: 'apply', id }), /后续修改|基线/); assert.equal(await f.sourceFile(0), 'export const pageValue=0;\n');
    assert.equal(await readFile(resolve(f.source, 'new-user-file.txt'), 'utf8'), 'post-review-user-data');
    const foreign = await f.service.execute(mergeCommand({ ...f.scope, projectId: createStableId() }, { action: 'read', id }), f.scope, await f.entries()); assert.equal(foreign.ok, false);
    await assert.rejects(f.analyze([{ ...selections[0], changeSetId: createStableId() }]), /产物/);
    const e = (await f.entries())[0]; await writeFile(resolve(e.workspace.root, 'page-0.mjs'), 'isolated user follow-up'); await assert.rejects(f.service.plan(f.scope, id, v.current.version, await f.entries()), /已计划|基线|产物/); assert.equal(await readFile(resolve(e.workspace.root, 'page-0.mjs'), 'utf8'), 'isolated user follow-up');
    receipts.push({ name: 'source-full-manifest-foreign-scope-provenance-and-artifact-preservation', result: 'passed', id, retained: e.workspace.root });
  } finally { await f.close(); }
});
test('real Dart analyzer joins mobile and Web interface impacts, and stable shared component instances conflict', async () => {
  const f = await mergeFixture();
  try {
    const dart = "import 'package:http/http.dart' as http; Future<void> submit() async { await http.post(Uri.parse('http://127.0.0.1:12345/items'), body: {'title':'old'}); }\n";
    await writeFile(resolve(f.source, 'client.dart'), dart); await f.configure([{}, { files: ['client.dart'] }]);
    const selections = await f.produce([{ contents: { 'page-0.mjs': "export const submit=()=>fetch('/items',{method:'POST',body:JSON.stringify({title:'new'})});\n" } }, { contents: { 'client.dart': dart.replace("'old'", "'new'") } }]);
    const v = await f.analyze(selections), conflict = v.current.record.conflicts.find(c => c.key === 'interface:POST:/items'); assert.ok(conflict); assert.equal(conflict.owners.length, 2); assert.match(conflict.evidence, /client.dart/);
    const engine = new DesignEngine(f.store), saved = engine.read(f.scope, engine.list(f.scope)[0].id), state = structuredClone(saved.state), design = state.design;
    const template = createStableId(), instances = [createStableId(), createStableId()], node = { kind: 'button', name: '共享按钮', children: [], layout: { mode: 'flow', axis: 'vertical', gap: 0, align: 'start' }, props: {}, events: [], bindings: [], platformExtensions: {} };
    design.nodes.push({ ...node, id: template }); design.components.push({ nodeId: template, name: '共享按钮模板' });
    for (const id of instances) { design.nodes.push({ ...node, kind: 'instance', id, instance: { componentId: template, overrides: [] } }); design.nodes.find(n => n.id === design.pages[0].rootNodeId).children.push(id); }
    const document = { ...saved.document, body: JSON.stringify(state) }, shared = concurrentConflicts(instances.flatMap((id, i) => componentClaims([document], [id], new Set(), new Map(), selections[i].assignmentId)));
    assert.equal(shared.length, 1); assert.equal(shared[0].key, 'shared:component:' + template); assert.equal(shared[0].owners.length, 2);
    receipts.push({ name: 'native-Dart-analyzer-and-Web-static-interface-stable-component-instance-conflicts', result: 'passed', nativeApple: false, nativeAndroid: false, interfaceConflict: conflict, shared });
  } finally { await f.close(); }
});
test('same file manual synthesis is explicit and a later user edit expires the joint result without being overwritten', async () => {
  const f = await mergeFixture();
  try {
    await f.configure([{}, { files: ['page-0.mjs'] }]); const selections = await f.produce([{ contents: { 'page-0.mjs': 'export const pageValue=10;\n' } }, { contents: { 'page-0.mjs': 'export const pageValue=20;\n' } }]);
    let v = await f.analyze(selections); assert.ok(v.current.record.conflicts.some(c => c.kind === 'file'));
    const resolutions = v.current.record.conflicts.map(c => c.kind === 'file' ? { key: c.key, choice: 'manual', content: 'export const pageValue=30;\n', reason: '人工合成共同文件的业务结果' } : { key: c.key, choice: 'reviewed', reason: '同模块共同影响已核对，运行组合行为' });
    v = await f.resolveReview(v, [check(['-e', "if((await import('./page-0.mjs')).pageValue!==30)process.exit(9)"])], resolutions); v = await f.plan(v); const id = v.current.record.id; v = await f.mergeCall({ action: 'apply', id }); assert.equal(v.state, 'verified'); assert.equal(await f.sourceFile(0), 'export const pageValue=30;\n'); assert.equal(await f.sourceFile(1), 'export const pageValue=1;\n');
    await writeFile(resolve(f.source, 'later-user.txt'), 'later-user-content'); v = await f.mergeCall({ action: 'read', id }); assert.equal(v.state, 'needs-repair'); assert.match(v.message, /过期|后续更改/);
    await f.mergeCall({ action: 'undo', id }); assert.equal(await readFile(resolve(f.source, 'later-user.txt'), 'utf8'), 'later-user-content'); assert.equal(await f.sourceFile(0), 'export const pageValue=0;\n');
    receipts.push({ name: 'same-file-manual-synthesis-joint-pass-later-user-change-expiry-preserved-on-undo', result: 'passed', conflicts: v.current.record.conflicts });
  } finally { await f.close(); }
});
test('real in-flight validation cancellation and validation-created unreviewed source both rollback and retain isolated work', async () => {
  for (const mode of ['cancel', 'extra-source']) {
    const f = await mergeFixture();
    try {
      const selections = await f.produce([{ contents: { 'page-0.mjs': 'export const pageValue=10;\n' } }]); let v = await f.analyze(selections);
      v = await f.resolveReview(v, [check(['-e', mode === 'cancel' ? 'console.log("joint-running");await new Promise(r=>setTimeout(r,20000))' : "await (await import('node:fs/promises')).writeFile('unreviewed.txt','actual-extra-side-effect')"])]); v = await f.plan(v); const id = v.current.record.id;
      const apply = f.mergeCall({ action: 'apply', id }); const failure = assert.rejects(apply, /已取消|验证未通过|额外变化|项目验证/);
      if (mode === 'cancel') { await until(() => f.runner.list(f.scope).some(j => j.state === 'running' && j.spec.correlation.changeSetId === v.change.current.ref.stableId)); await f.mergeCall({ action: 'cancel', id }); }
      await failure; v = await f.mergeCall({ action: 'read', id }); assert.equal(await f.sourceFile(0), 'export const pageValue=0;\n'); assert.equal(v.change.phase, 'recovered'); assert.equal(v.state, 'needs-repair');
      if (mode === 'extra-source') assert.equal(await readFile(resolve(f.source, 'unreviewed.txt'), 'utf8'), 'actual-extra-side-effect');
      const e = (await f.entries())[0]; assert.equal(await readFile(resolve(e.workspace.root, 'page-0.mjs'), 'utf8'), 'export const pageValue=10;\n');
      receipts.push({ name: 'real-validation-' + mode + '-rollback-no-artifact-loss', result: 'passed', phase: v.change.phase });
    } finally { await f.close(); }
  }
});
test('actual subprocess crash before and after SQLite commit recovers once without replaying model or validation', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const point of ['file:0', 'after-commit']) {
    const f = await mergeFixture(); let recoveryRunner, recoveryProjects;
    try {
      const selections = await f.produce([{ contents: { 'page-0.mjs': 'export const pageValue=10;\n' } }]); let v = await f.analyze(selections);
      v = await f.resolveReview(v, [check(['-e', "if((await import('./page-0.mjs')).pageValue!==10)process.exit(8)"])]); v = await f.plan(v); const id = v.current.record.id;
      const configPath = resolve(f.directory, 'merge-crash.json'); await writeFile(configPath, JSON.stringify({ database: f.database, directory: f.directory, source: f.source, scope: f.scope, entries: await f.entries(), point, id }));
      await f.runner.close();
      const count = f.server.seen.length, child = spawnSync(process.execPath, ['tests/fixtures/agent-merge-crash.mjs', configPath], { cwd: root, encoding: 'utf8', timeout: 60000 }); assert.equal(child.status, 73, child.stdout + child.stderr);
      recoveryRunner = new JobRunner(f.database, { roots: [f.source], tools: { node: process.execPath } }); recoveryProjects = new ProjectService(f.database, recoveryRunner);
      const recoveryChanges = new ChangeSetService(recoveryProjects, f.changes.journalRoot), recoveryWorkspace = new WorkspaceService(recoveryProjects, new GitService(recoveryProjects, recoveryRunner, undefined, recoveryChanges), resolve(f.directory, 'storage/agent-workspaces'));
      const reopened = new AgentMergeService(recoveryWorkspace, recoveryChanges), call = async () => reopened.execute(mergeCommand(f.scope, { action: 'recover', id }), f.scope, await f.entries());
      const recovered = await call(); assert.equal(recovered.ok, true, JSON.stringify(recovered)); assert.equal(recovered.value.state, point === 'file:0' ? 'recovered' : 'verified'); const revision = f.store.revision(f.scope); await call(); assert.equal(f.store.revision(f.scope), revision); assert.equal(f.server.seen.length, count);
      assert.equal(await f.sourceFile(0), point === 'file:0' ? 'export const pageValue=0;\n' : 'export const pageValue=10;\n');
      receipts.push({ name: 'actual-subprocess-exit73-' + point + '-durable-recovery-idempotent', result: 'passed', status: child.status, state: recovered.value.state });
    } finally { await recoveryProjects?.close(); await recoveryRunner?.close(); await f.close(); }
  }
});
test.after(async () => { const dir = process.env.EVERYONECODE_TEST_EVIDENCE_DIR; if (dir) { await mkdir(dir, { recursive: true }); await writeFile(resolve(dir, 'agent-merge-receipts.json'), JSON.stringify({ checks: receipts }, null, 2)); } });
