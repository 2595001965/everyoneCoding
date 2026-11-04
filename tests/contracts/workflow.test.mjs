import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { WorkflowCenter, workflowCommand } from '../../packages/workflows/dist/index.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { workflowFixture, workflowOutput } from '../fixtures/workflow.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/workflow'); await mkdir(evidence, { recursive: true }); const checks = [];
async function verify(name, work) { await test(name, async () => { const f = await workflowFixture(); try { await work(f); checks.push({ name, result: 'passed' }); } finally { f.store.close(); } }); }
await verify('three independent explicit confirmations produce real versioned documents and editable Web-Android designs', async f => {
  let v = await f.call({ action: 'create', name: '三端事项', mode: 'new' }), id = v.current.ref.stableId;
  await assert.rejects(f.generate(id, 'technical'), /先明确确认/);
  for (const stage of ['requirements', 'interface', 'technical']) {
    ({ v } = await f.finish(id, stage)); assert.equal(v.current.stages.find(s => s.stage === stage).status, 'draft');
    v = await f.confirm(id, stage); assert.equal(v.current.stages.find(s => s.stage === stage).status, 'confirmed');
    const version = v.current.ref.version; assert.equal((await f.confirm(id, stage)).current.ref.version, version, 'confirmation is idempotent');
  }
  const ds = new DesignEngine(f.store).list(f.scope); assert.equal(ds.length, 2); assert.deepEqual(ds.map(d => d.target).sort(), ['android', 'web']); for (const d of ds) assert.ok(new DesignEngine(f.store).read(f.scope, d.id).state.design.nodes.some(n => n.kind === 'button'));
  const docs = new DocumentCenter(f.store).list(f.scope); assert.equal(docs.length, 2); assert.ok(docs.every(d => d.status === 'confirmed')); assert.match(docs.find(d => d.documentType === 'technical').body, /技术选型及理由|数据模型|ios/);
  const req = v.current.state.stages[0].artifacts[0]; assert.ok(f.store.historyVersion(f.scope, { kind: req.ref.kind, stableId: req.ref.stableId }, 1));
  await writeFile(resolve(evidence, 'three-stage-receipt.json'), JSON.stringify(v, null, 2));
});
await verify('invalid and blank outputs never replace confirmed content; manual correction is validated and preserves historical output', async f => {
  let v = await f.call({ action: 'create', name: '错误恢复', mode: 'new' }), id = v.current.ref.stableId; await f.finish(id, 'requirements'); v = await f.confirm(id, 'requirements');
  const before = new DocumentCenter(f.store).read(f.scope, v.current.state.stages[0].artifacts[0].ref.stableId);
  v = await f.generate(id, 'requirements'); const r = v.current.state.runs.at(-1), valid = workflowOutput(JSON.parse(v.dispatch.prompt).expectedShape);
  v = await f.call({ action: 'receive', id, runId: r.id, state: 'completed', raw: '', reason: '空回复' }, true); assert.equal(v.current.state.runs.at(-1).state, 'invalid'); assert.equal(v.current.stages[0].status, 'confirmed');
  await assert.rejects(f.call({ action: 'adopt', id, runId: r.id, expectedVersion: v.current.ref.version, reason: '不能采纳空回复' }), /完整输出/);
  await assert.rejects(f.call({ action: 'correct', id, runId: r.id, expectedVersion: v.current.ref.version, raw: '{"schemaVersion":999}' }), /字段|field|JSON|version|literal/i);
  valid.goals += '，新目标'; v = await f.call({ action: 'correct', id, runId: r.id, expectedVersion: v.current.ref.version, raw: JSON.stringify(valid) });
  assert.deepEqual(new DocumentCenter(f.store).read(f.scope, before.ref.stableId), before);
  const badVersion = v.current.ref.version - 1; await assert.rejects(f.call({ action: 'adopt', id, runId: r.id, expectedVersion: badVersion, reason: '旧窗口' }), /另一写入者/);
  v = await f.call({ action: 'adopt', id, runId: r.id, expectedVersion: v.current.ref.version, reason: '确认差异后修订' }); assert.equal(v.current.stages[0].status, 'draft'); assert.match(new DocumentCenter(f.store).read(f.scope, before.ref.stableId).body, /新目标/);
  assert.equal(f.store.historyVersion(f.scope, { kind: before.ref.kind, stableId: before.ref.stableId }, before.ref.version).entity.body, before.body);
});
await verify('upstream revision invalidates related downstream stages and keeps unrelated local workflow confirmation', async f => {
  let v = await f.call({ action: 'create', name: '依赖图', mode: 'new' }), id = v.current.ref.stableId;
  for (const s of ['requirements', 'interface', 'technical']) { await f.finish(id, s); v = await f.confirm(id, s); }
  const second = await f.call({ action: 'create', name: '独立局部资料', mode: 'local' }), otherId = second.current.ref.stableId; await f.finish(otherId, 'technical'); await f.confirm(otherId, 'technical');
  await f.finish(id, 'requirements'); v = await f.call({ action: 'read', id }); assert.equal(v.current.stages[1].status, 'review_required'); assert.equal(v.current.stages[2].status, 'review_required');
  assert.equal((await f.call({ action: 'read', id: otherId })).current.stages[2].status, 'confirmed');
  const req = v.current.state.stages[0].artifacts[0].ref; const docs = new DocumentCenter(f.store), current = docs.read(f.scope, req.stableId); docs.edit(f.scope, req.stableId, req.version, current.name, current.body + '\n\n新约束', '文档中心编辑'); assert.equal((await f.call({ action: 'read', id })).current.stages[0].status, 'review_required');
});
await verify('selected page revision protects unrelated nodes and design IDs; stale source prevents any partial adoption', async f => {
  let v = await f.call({ action: 'create', name: '局部修订', mode: 'new' }), id = v.current.ref.stableId; await f.finish(id, 'requirements'); await f.confirm(id, 'requirements'); await f.finish(id, 'interface'); v = await f.confirm(id, 'interface');
  const design = new DesignEngine(f.store).read(f.scope, v.current.state.stages[1].artifacts[0].ref.stableId).state.design;
  // Register an explicit page identity, as the annotations/selection service does for the canvas.
  const page = { schemaVersion: 1, ref: { ...f.scope, kind: 'page', stableId: design.pages[0].id, version: 1 }, name: design.pages[0].name, target: design.target, route: design.pages[0].route }; f.store.save(f.scope, { entity: page, expectedVersion: 0 });
  v = await f.generate(id, 'interface', { target: page.ref }); const r = v.current.state.runs.at(-1), output = JSON.parse(v.dispatch.prompt).expectedShape;
  output.designs.find(d => d.target !== design.target).nodes[1].props.text = '越界修改';
  v = await f.call({ action: 'receive', id, runId: r.id, state: 'completed', raw: JSON.stringify(output), reason: '选区外输出' }, true); assert.equal(v.current.state.runs.at(-1).state, 'invalid');
  const correct = structuredClone(r.seeds); correct[0].nodes[1].props.text = '仅当前页';
  v = await f.call({ action: 'correct', id, runId: r.id, expectedVersion: v.current.ref.version, raw: JSON.stringify({ schemaVersion: 1, stage: 'interface', designs: correct }) });
  new DesignEngine(f.store).commit(f.scope, design.ref.stableId, design.ref.version, design); const revision = f.store.revision(f.scope);
  await assert.rejects(f.call({ action: 'adopt', id, runId: r.id, expectedVersion: v.current.ref.version, reason: '拒绝过期源' }), /来源版本/); assert.equal(f.store.revision(f.scope), revision);
});
await verify('local workflow starts from imported draft without confirming skipped stages; external text is data', async f => {
  let v = await f.call({ action: 'create', name: '导入后局部', mode: 'local' }), id = v.current.ref.stableId;
  const docs = new DocumentCenter(f.store), doc = docs.create(f.scope, '导入技术草案', 'technical', '# 根据现有项目推导\n\n构建和测试待核对。', 'markdown');
  v = await f.call({ action: 'attach', id, expectedVersion: v.current.ref.version, stage: 'technical', artifacts: [doc.ref] }); assert.equal(v.current.stages[2].status, 'draft');
  v = await f.confirm(id, 'technical'); assert.equal(v.current.stages[2].status, 'confirmed'); assert.deepEqual(v.current.stages.slice(0, 2).map(s => s.status), ['empty', 'empty']);
  await f.finish(id, 'technical'); assert.equal((await f.call({ action: 'read', id })).current.stages[2].status, 'draft');
});
await verify('scope, stale context, forged receive, cancellation and restart preserve no-replay semantics', async f => {
  let v = await f.call({ action: 'create', name: '中断与范围', mode: 'new' }), id = v.current.ref.stableId; const fixed = await f.context();
  new DocumentCenter(f.store).create(f.scope, '导致快照过期', 'other', '普通内容', 'text');
  await assert.rejects(f.call({ action: 'generate', id, expectedVersion: v.current.ref.version, stage: 'requirements', model: f.model, contextId: fixed.id }), /资料或记忆策略已变化/);
  v = await f.generate(id, 'requirements'); const run = v.current.state.runs.at(-1);
  assert.equal((await f.center.execute({ ...workflowCommand(f.scope, { action: 'read' }), payload: { action: 'receive', id, runId: run.id, state: 'completed', raw: '{}', reason: '伪造' } }, f.scope)).ok, false);
  const other = f.store.createProject(f.scope.identityId, '另一范围'); assert.equal((await f.center.execute(workflowCommand(f.scope, { action: 'read', id }), { ...f.scope, projectId: other.ref.stableId })).ok, false);
  const reopened = new WorkflowCenter(f.store, f.contexts); assert.equal((await reopened.execute(workflowCommand(f.scope, { action: 'read', id }), f.scope)).value.current.state.runs[0].state, 'prepared');
  await assert.rejects(f.generate(id, 'requirements'), /未知请求/);
  v = await f.call({ action: 'cancel', id, runId: run.id }); assert.equal(v.current.state.runs[0].state, 'cancelled');
  const revision = f.store.revision(f.scope); await f.call({ action: 'receive', id, runId: run.id, state: 'completed', raw: '{}', reason: '迟到完成' }, true); assert.equal(f.store.revision(f.scope), revision); assert.equal((await f.call({ action: 'read', id })).current.stages[0].status, 'empty');
});
await verify('manual canvas edits are explicitly reviewed against current versions before reconfirmation; unseen edits conflict', async f => {
  let v = await f.call({ action: 'create', name: '手工画布复核', mode: 'new' }), id = v.current.ref.stableId;
  for (const stage of ['requirements', 'interface', 'technical']) { await f.finish(id, stage); v = await f.confirm(id, stage); }
  const saved = v.current.state.stages[1]; const engine = new DesignEngine(f.store), design = engine.read(f.scope, saved.artifacts[0].ref.stableId).state.design;
  design.nodes[1].props.text = '人工修改的按钮'; engine.commit(f.scope, design.ref.stableId, design.ref.version, design);
  v = await f.call({ action: 'read', id }); assert.equal(v.current.stages[1].status, 'review_required'); assert.equal(v.current.stages[0].status, 'confirmed'); assert.equal(v.current.stages[2].status, 'review_required');
  const refs = saved.artifacts.map(a => v.current.artifacts.find(e => e.ref.stableId === a.ref.stableId).ref), sources = saved.sources.map(a => v.current.sourceCatalog.find(e => e.ref.stableId === a.ref.stableId && e.ref.kind === a.ref.kind).ref);
  v = await f.call({ action: 'review-current', id, stage: 'interface', expectedVersion: v.current.ref.version, artifacts: refs, sources }); assert.equal(v.current.stages[1].status, 'draft');
  v = await f.confirm(id, 'interface'); assert.equal(v.current.stages[1].status, 'confirmed'); assert.equal(v.current.stages[2].status, 'review_required');
  const technical = v.current.state.stages[2], currentSources = technical.sources.map(a => v.current.sourceCatalog.find(e => e.ref.stableId === a.ref.stableId && e.ref.kind === a.ref.kind).ref);
  v = await f.call({ action: 'review-current', id, stage: 'technical', expectedVersion: v.current.ref.version, artifacts: technical.artifacts.map(a => v.current.artifacts.find(e => e.ref.stableId === a.ref.stableId).ref), sources: currentSources });
  const doc = new DocumentCenter(f.store).read(f.scope, technical.artifacts[0].ref.stableId); assert.equal(doc.status, 'draft'); assert.deepEqual(doc.documentInfo.objects, currentSources);
  v = await f.confirm(id, 'technical'); assert.ok(v.current.stages.every(s => s.status === 'confirmed'));
  const latest = engine.read(f.scope, design.ref.stableId).state.design; engine.commit(f.scope, latest.ref.stableId, latest.ref.version, latest);
  await assert.rejects(f.call({ action: 'review-current', id, stage: 'interface', expectedVersion: v.current.ref.version, artifacts: v.current.state.stages[1].artifacts.map(a => a.ref), sources }), /来源版本已变化/);
});
await verify('imported or corrupted workflow references cannot expose another identity through the current-source catalog', async f => {
  const identity = f.store.createIdentity('隔离账户'), project = f.store.createProject(identity.ref.stableId, '隔离项目'), other = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const secretDoc = new DocumentCenter(f.store).create(other, '另一身份私有资料', 'other', 'MUST_NOT_LEAK_TO_WORKFLOW', 'text');
  const v = await f.call({ action: 'create', name: '损坏的导入资料', mode: 'local' }), id = v.current.ref.stableId;
  const { document, state } = f.center.read(f.scope, id); state.stages[0].sources.push({ ref: secretDoc.ref, hash: 'a'.repeat(64) });
  f.store.save(f.scope, { entity: { ...document, ref: { ...document.ref, version: document.ref.version + 1 }, body: JSON.stringify(state) }, expectedVersion: document.ref.version });
  const result = await f.center.execute(workflowCommand(f.scope, { action: 'read', id }), f.scope); assert.equal(result.ok, false); assert.ok(!JSON.stringify(result).includes('MUST_NOT_LEAK_TO_WORKFLOW'));
});
await verify('manual empty document cannot bypass the document-center confirmation invariant through workflow review', async f => {
  let v = await f.call({ action: 'create', name: '空文档确认边界', mode: 'local' }), id = v.current.ref.stableId; await f.finish(id, 'requirements'); v = await f.confirm(id, 'requirements');
  const ref = v.current.state.stages[0].artifacts[0].ref; new DocumentCenter(f.store).edit(f.scope, ref.stableId, ref.version, '空文档', '', '手工清空正文');
  v = await f.call({ action: 'read', id }); v = await f.call({ action: 'review-current', id, expectedVersion: v.current.ref.version, stage: 'requirements', artifacts: [v.current.artifacts[0].ref], sources: [] });
  const revision = f.store.revision(f.scope); await assert.rejects(f.confirm(id, 'requirements'), /非空/); assert.equal(f.store.revision(f.scope), revision); assert.equal((await f.call({ action: 'read', id })).current.stages[0].status, 'draft');
});
test.after(async () => { await writeFile(resolve(evidence, 'workflow-tests.json'), JSON.stringify({ result: checks.length === 9 ? 'passed' : 'failed', checks }, null, 2)); });
