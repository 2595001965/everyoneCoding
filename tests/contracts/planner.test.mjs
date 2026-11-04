import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { plannerFixture } from '../fixtures/planner.mjs';
import { draftSchema, plannerCommand } from '../../packages/planner/dist/protocol.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/planner'); await mkdir(evidence, { recursive: true }); const checks = [];
async function verify(name, work) { await test(name, async () => { const f = await plannerFixture(); try { await work(f); checks.push({ name, result: 'passed' }); } finally { await f.close(); } }); }
await verify('confirmed Web-Android scheme splits cross-page feature with stable task IDs, baseline, coverage and editable DAG', async f => {
  const v = await f.create(), id = v.current.ref.stableId; assert.equal(v.current.state.tasks.length, 4); assert.ok(v.current.state.tasks.every(t => t.spec.objects.some(o => o.stableId === f.feature.ref.stableId))); assert.equal(v.current.progress.accepted, 0); assert.ok(v.current.statuses.every(s => !s.executable));
  const draft = structuredClone(v.current.state.draft); draft.tasks[1].dependencies = [draft.tasks[0].id]; draft.order.reverse(); await f.action(id, { action: 'save', draft }); const approved = await f.action(id, { action: 'approve' }); assert.equal(approved.current.gaps.length, 0); assert.equal(approved.current.statuses.find(s => s.id === draft.tasks[1].id).executable, false); assert.equal(approved.current.statuses.find(s => s.id === draft.tasks[0].id).executable, true);
  assert.equal(f.store.get(f.scope, { kind: 'task', stableId: draft.tasks[0].id }).entity.ref.stableId, draft.tasks[0].id); await writeFile(resolve(evidence, 'cross-page-plan.json'), JSON.stringify(approved, null, 2));
});
await verify('missing acceptance, nonexistent dependencies, cycles, unknown fields and escaping paths are rejected without saves', async f => {
  const v = await f.create(), original = v.current.state.draft;
  for (const mutate of [d => { d.tasks[0].acceptance = []; }, d => { d.tasks[0].dependencies = [createStableId()]; }, d => { d.tasks[0].dependencies = [d.tasks[1].id]; d.tasks[1].dependencies = [d.tasks[0].id]; }, d => { d.tasks[0].files = ['../secret']; }, d => { d.completed = true; }]) { const d = structuredClone(original); mutate(d); assert.throws(() => draftSchema.parse(d)); }
  assert.equal((await f.planCall({ action: 'read', id: v.current.ref.stableId })).current.ref.version, v.current.ref.version);
});
await verify('generation or application never self-certifies acceptance; real correlated runtime validation can fail, retry and unlock a dependent', async f => {
  let v = await f.create(), id = v.current.ref.stableId, taskId = v.current.state.tasks[0].spec.id; const change = await f.produce(id, taskId); v = await f.planCall({ action: 'read', id }); assert.equal(v.current.statuses.find(s => s.id === taskId).state, 'generated'); assert.equal(v.current.progress.accepted, 0);
  await assert.rejects(f.action(id, { action: 'verify', taskId, criterionId: v.current.state.tasks[0].spec.acceptance[0].id, jobId: createStableId() }), /实际终态/);
  const criteria = v.current.state.tasks[0].spec.acceptance; v = await f.proof(id, taskId, criteria[0].id, change, 9); assert.equal(v.current.statuses.find(s => s.id === taskId).state, 'failed');
  await f.action(id, { action: 'link-change', taskId, change }); for (const a of criteria) v = await f.proof(id, taskId, a.id, change); assert.equal(v.current.statuses.find(s => s.id === taskId).state, 'accepted'); assert.equal(f.store.get(f.scope, { kind: 'task', stableId: taskId }).entity.status, 'completed'); assert.equal(v.current.progress.accepted, 1);
  await writeFile(resolve(evidence, 'runtime-proof-receipt.json'), JSON.stringify(v, null, 2)); await writeFile(resolve(f.source, 'behavior.mjs'), 'external edit\n'); v = await f.planCall({ action: 'read', id }); assert.equal(v.current.statuses.find(s => s.id === taskId).state, 'review_required');
});
await verify('one changed requirement paragraph invalidates only explicitly related tasks and DAG dependents; unrelated sources survive', async f => {
  let v = await f.create(), id = v.current.ref.stableId, d = structuredClone(v.current.state.draft), reqs = v.current.state.requirements; const first = d.tasks[0].id, second = d.tasks[1].id;
  d.tasks[0].requirements = [reqs[0].id]; for (const t of d.tasks.slice(1)) t.requirements = reqs.slice(1).map(r => r.id); await f.action(id, { action: 'save', draft: d }); await f.action(id, { action: 'approve' });
  const docs = new DocumentCenter(f.store), old = docs.read(f.scope, reqs[0].source.ref.stableId); docs.edit(f.scope, old.ref.stableId, old.ref.version, old.name, old.body.replace(reqs[0].text, reqs[0].text + '；新增明确约束'), '仅修改一个需求');
  v = await f.planCall({ action: 'read', id }); assert.equal(v.current.statuses.find(s => s.id === first).state, 'review_required'); assert.equal(v.current.statuses.find(s => s.id === second).state, 'pending');
  assert.equal(f.store.historyVersion(f.scope, { kind: 'document', stableId: old.ref.stableId }, old.ref.version).entity.body, old.body); await writeFile(resolve(evidence, 'partial-source-invalidation.json'), JSON.stringify(v.current.statuses, null, 2));
});
await verify('pause, restart read, CAS and cross-identity forged references never replay execution or overwrite drafts', async f => {
  let v = await f.create(), id = v.current.ref.stableId, taskId = v.current.state.tasks[0].spec.id; await f.action(id, { action: 'approve' }); await f.action(id, { action: 'task', taskId, operation: 'pause' }); v = await f.planCall({ action: 'read', id }); assert.equal(v.current.statuses.find(s => s.id === taskId).state, 'paused');
  assert.equal(f.runner.list(f.scope).length, 0); await assert.rejects(f.planCall({ action: 'save', id, expectedVersion: 1, draft: v.current.state.draft }), /另一写入者/);
  const scope = { ...f.scope, projectId: createStableId() }; assert.equal((await f.planner.execute(plannerCommand(f.scope, { action: 'read', id }), scope)).ok, false);
  const raw = { ...plannerCommand(f.scope, { action: 'read', id }), payload: { action: 'verify', id, expectedVersion: v.current.ref.version, taskId, criterionId: v.current.state.tasks[0].spec.acceptance[0].id, jobId: createStableId(), result: 'passed' } }; assert.equal((await f.planner.execute(raw, f.scope)).ok, false);
  await f.action(id, { action: 'task', taskId, operation: 'resume' }); assert.equal(f.runner.list(f.scope).length, 0);
});
await verify('coverage gaps block approval and guessed scope, detached source or new task identity cannot bypass references', async f => {
  let v = await f.create(), id = v.current.ref.stableId, draft = structuredClone(v.current.state.draft); draft.tasks = draft.tasks.filter(t => !t.targets.includes('android')); draft.order = draft.tasks.map(t => t.id); v = await f.action(id, { action: 'save', draft }); assert.ok(v.current.gaps.includes('未覆盖首发目标端：android')); await assert.rejects(f.action(id, { action: 'approve' }), /覆盖有缺口/);
  const bad = structuredClone(draft); bad.tasks[0].objects[0].identityId = createStableId(); await assert.rejects(f.action(id, { action: 'save', draft: bad }), /对象版本|身份/);
  const other = await f.create(), hijack = structuredClone(draft); hijack.tasks[0].id = other.current.state.tasks[0].spec.id; hijack.order[0] = hijack.tasks[0].id; await assert.rejects(f.action(id, { action: 'save', draft: hijack }), /其他计划/);
});
await verify('forged persisted acceptance is not trusted without matching original runtime and applied changeset evidence', async f => {
  const v = await f.create(), id = v.current.ref.stableId, state = structuredClone(v.current.state), rec = state.tasks[0]; rec.state = 'generated'; const ref = { ...f.scope, kind: 'changeset', stableId: createStableId(), version: 1 }; rec.changes = [ref]; rec.proofs = rec.spec.acceptance.map(a => ({ criterionId: a.id, jobId: createStableId(), change: ref, result: 'passed', observedAt: new Date().toISOString() }));
  const old = f.store.get(f.scope, { kind: 'document', stableId: id }).entity; f.store.save(f.scope, { entity: { ...old, ref: { ...old.ref, version: old.ref.version + 1 }, body: JSON.stringify(state) }, expectedVersion: old.ref.version }); const now = await f.planCall({ action: 'read', id }); assert.equal(now.current.statuses.find(s => s.id === rec.spec.id).state, 'review_required'); assert.equal(now.current.progress.accepted, 0);
});
test.after(async () => { await writeFile(resolve(evidence, 'planner-tests.json'), JSON.stringify({ result: checks.length === 7 ? 'passed' : 'failed', checks }, null, 2)); });
