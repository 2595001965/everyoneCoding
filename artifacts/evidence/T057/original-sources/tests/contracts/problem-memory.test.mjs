import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { problemFixture, issue } from '../fixtures/problem-memory.mjs';
import { DebugCenter, debugCommand, requestSchema, issueSchema } from '../../packages/debugger/dist/index.js';
import { snapshotDigest } from '../../packages/context/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { ProblemMemoryCenter } from '../../packages/debugger/dist/problem-memory/index.js';
const group = v => v.problems.groups.find(g => g.issue.errorSignature === issue.errorSignature && g.platform === 'web' && g.target.kind === 'feature');
test('three distinct real failed repairs prompt; different signatures, objects and platforms never combine; rerunning a repair is deduplicated', async () => {
  const f = await problemFixture(); try {
    let v = await f.attempt(19); assert.equal(group(v).failures, 1); assert.equal(group(v).prompt, false);
    const id = v.current.id; await f.debugAction(id, { action: 'verify' }); v = await f.settle(id); assert.equal(group(v).failures, 1);
    await f.attempt(18, { issue: { ...issue, errorSignature: 'other error' } });
    await f.attempt(17, { platform: 'android' });
    await f.attempt(16, { target: f.element.ref, contextId: (await f.ready({ target: f.element.ref, budget: 100000 })).id });
    v = await f.attempt(15); assert.equal(group(v).failures, 2); assert.equal(group(v).prompt, false);
    v = await f.attempt(14); assert.equal(group(v).failures, 3); assert.equal(group(v).prompt, true); assert.equal(v.problems.groups.length, 4);
    assert.equal(f.memory.execute(f.scope, { action: 'list' }).memories.filter(m => m.memory.name === 'web 实际缺陷').length, 0);
  } finally { await f.close(); }
});
test('later and never persist without formal memory; new distinct failure prompts after later; threshold/CAS and scope are enforced', async () => {
  const f = await problemFixture(); try {
    await f.attempt(19); await f.attempt(18); let v = await f.attempt(17), g = group(v);
    v = await f.problem('later', g.key); assert.equal(group(v).prompt, false);
    const latest = g.debugIds.at(-1); await f.debugAction(latest, { action: 'verify' }); await f.settle(latest); assert.equal(group(await f.call({ action: 'read' })).prompt, false);
    const reopened = new DebugCenter(f.center, f.changes, f.debug.directory); assert.equal(group(await reopened.view(f.scope)).prompt, false);
    v = await f.attempt(16); assert.equal(group(v).prompt, true); await f.problem('never', g.key);
    v = await f.attempt(15); assert.equal(group(v).consent, 'never'); assert.equal(group(v).prompt, false);
    assert.equal(f.memory.execute(f.scope, { action: 'list' }).memories.some(m => m.memory.name === 'web 实际缺陷'), false);
    await assert.rejects(f.call({ action: 'problem', operation: 'threshold', expectedVersion: 0, threshold: 2 }), /状态已变化/);
    await assert.rejects(f.problem('resolve', g.key, { note: 'guessed cause' }), /真实回归/);
    assert.throws(() => requestSchema.parse({ action: 'problem', operation: 'threshold', expectedVersion: 0, threshold: 21 }));
    v = await f.problem('threshold', undefined, { threshold: 2 }); assert.equal(v.problems.threshold, 2);
    const otherScope = { ...f.scope, projectId: createStableId() }, c = debugCommand(otherScope, { action: 'read' }); assert.equal((await f.debug.execute(c, f.scope)).ok, false);
  } finally { await f.close(); }
});
test('explicit acceptance creates one real confirmed memory; following context sees failed approaches, verified resolution and recurrence remain linked', async () => {
  const f = await problemFixture(); try {
    await f.attempt(19); await f.attempt(18); let v = await f.attempt(17), g = group(v);
    v = await f.problem('accept', g.key); g = group(v); assert.ok(g.memoryId); assert.equal(g.memoryVersion, 1);
    let m = f.memory.read(f.scope, g.memoryId).memory; assert.equal(m.category, 'problem'); assert.equal(m.status, 'active'); assert.match(m.body, /minimum = 19/); assert.match(m.body, /实际运行观察/); assert.match(m.body, /假设（推断）/);
    const ctx = await f.ready({ target: f.feature.ref, budget: 100000 }); assert.ok(ctx.items.some(i => i.ref.stableId === g.memoryId && i.state === 'included' && /minimum = 17/.test(i.content)));
    const proof = v.problems.version; await f.call({ action: 'read' }); assert.equal((await f.call({ action: 'read' })).problems.version, proof);
    await assert.rejects(f.problem('accept', g.key), /重复请求/);
    const fixed = await f.attempt(2); assert.equal(fixed.status, 'resolved'); assert.equal(group(fixed).failures, 0); assert.equal(group(fixed).lifecycle, 'resolved');
    v = await f.problem('resolve', g.key, { note: '长度阈值过大；已由原断言和独立回归核对' }); assert.match(group(v).body, /用户依据下列验证确认/);
    const fixedId = fixed.current.id; assert.equal((await f.call({ action: 'read', id: fixedId })).status, 'resolved', 'own generated memory lifecycle updates do not invalidate the verified repair');
    const jobs = f.runner.store.list(f.scope).length, db = new DebugCenter(f.center, f.changes, f.debug.directory); assert.equal(group(await db.view(f.scope)).memoryId, g.memoryId); assert.equal(f.runner.store.list(f.scope).length, jobs);
    v = await f.problem('reopen', g.key, { note: '在新的输入数据下复发，主动核对' }); assert.equal(group(v).lifecycle, 'reopened');
    // Reintroduce the actual source defect, then perform a different unsuccessful repair.
    await writeFile(resolve(f.source, 'web.mjs'), 'export const minimum = 20;\n'); v = await f.attempt(16); assert.equal(group(v).lifecycle, 'reopened'); assert.equal(group(v).failures, 1); assert.equal(group(v).memoryId, g.memoryId); assert.match(f.memory.read(f.scope, g.memoryId).memory.body, /minimum = 16/);
    m = f.memory.read(f.scope, g.memoryId).memory; assert.ok(m.ref.version > 1); assert.ok(f.store.historyVersion(f.scope, { kind: 'memory', stableId: g.memoryId }, 1));
    // Context exclusions are retained; generated failure records cannot inject the memory back.
    const excluded = await f.ready({ target: f.feature.ref, budget: 100000, exclude: [m.ref] }); assert.equal(excluded.items.some(i => i.ref.stableId === m.ref.stableId && i.state === 'included'), false);
    await f.problem('archive', g.key); assert.equal(f.memory.read(f.scope, g.memoryId).state, 'archived'); assert.equal(f.memory.applicable(f.scope, [f.feature.ref]).some(r => r.memory.ref.stableId === g.memoryId), false);
    await f.problem('reopen', g.key, { note: '用户在新输入下明确重开归档问题' }); assert.equal(f.memory.read(f.scope, g.memoryId).state, 'confirmed');
  } finally { await f.close(); }
});
test('actual timeout and cancelled process outcomes never increase repair failure counts', async () => {
  const f = await problemFixture(); try {
    await writeFile(resolve(f.source, 'hang.mjs'), "console.log('real process waits for cancellation or deadline');setTimeout(()=>{},30000);");
    const r = (await f.prepareDebug('web', { issue, verificationFiles: ['verify.mjs', 'hang.mjs'], reproduction: { name: '实际超时复现', tool: 'node', argv: ['hang.mjs'], timeoutMs: 200 } })).current;
    await f.debugAction(r.id, { action: 'reproduce' }); await f.settle(r.id);
    await f.complete(r.id, f.output((await f.call({ action: 'read', id: r.id })).current, 'export const minimum = 13;\n'));
    await f.debugAction(r.id, { action: 'draft', checks: [] }); await f.debugAction(r.id, { action: 'apply' }); await f.debugAction(r.id, { action: 'verify' }); let v = await f.settle(r.id); assert.equal(group(v).failures, 0); assert.equal(group(v).prompt, false);
    await f.debugAction(r.id, { action: 'verify' }); const run = (await f.call({ action: 'read', id: r.id })).current.runs.at(-1); f.runner.cancel(f.scope, run.jobId); v = await f.settle(r.id); assert.equal(group(v).failures, 0);
  } finally { await f.close(); }
});
test('legacy receipts use actual Job completion order; locked or future problem metadata never hides saved debug records', async () => {
  const f = await problemFixture(); try {
    const failed = await f.attempt(19), passed = await f.attempt(2);
    for (const id of [failed.current.id, passed.current.id]) {
      const path = resolve(f.debug.directory, f.scope.identityId, f.scope.projectId, id + '.json'), env = JSON.parse(await readFile(path, 'utf8'));
      delete env.receipt.issue; delete env.receipt.retryReason;
      for (const run of env.receipt.runs) { delete run.finishedAt; for (const step of run.steps) delete step.reason; }
      env.hash = snapshotDigest(env.receipt); await writeFile(path, JSON.stringify(env));
    }
    let v = await f.call({ action: 'read', id: passed.current.id }); const g = v.problems.groups.find(g => g.platform === 'web' && g.target.kind === 'feature'); assert.equal(g.failures, 0); assert.equal(g.attempts.at(-1).outcome, 'passed');
    const lock = resolve(f.debug.directory, f.scope.identityId, f.scope.projectId, 'problems.json.lock'); await writeFile(lock, 'owned fixture interruption');
    v = await f.call({ action: 'read', id: passed.current.id }); assert.equal(v.current.id, passed.current.id); assert.match(v.problemsError, /锁|更新/); await unlink(lock);
    await f.problem('threshold', undefined, { threshold: 3 }); const path = lock.slice(0, -5), original = await readFile(path, 'utf8'), env = JSON.parse(original); env.state.schemaVersion = 2; env.hash = snapshotDigest(env.state); await writeFile(path, JSON.stringify(env));
    v = await f.call({ action: 'read', id: passed.current.id }); assert.equal(v.current.id, passed.current.id); assert.ok(v.problemsError); await writeFile(path, original);
  } finally { await f.close(); }
});
test('blank issue input is rejected; failed creation archived before recovery cannot materialize a new memory; .json parent directories keep local history', async () => {
  const f = await problemFixture(); try {
    await f.attempt(19); await f.attempt(18); let v = await f.attempt(17), g = group(v);
    const prepared = { ...v.current, issue: { description: '   ', errorSignature: ' ' } }; assert.throws(() => issueSchema.parse(prepared.issue), /空白/); assert.throws(() => requestSchema.parse({ action: 'prepare', id: createStableId(), contextId: prepared.contextId, model: prepared.model, target: prepared.target, platform: prepared.platform, name: prepared.name, issue: prepared.issue, files: ['web.mjs'], verificationFiles: [], steps: 'reproduce', environment: 'Windows', logs: '', request: '', screenDescription: '', regressions: [] }), /INVALID_VALUE/);
    const records = []; for (const id of g.debugIds) records.push((await f.call({ action: 'read', id })).current);
    const directory = resolve(f.directory, 'parent.json/debug'), center = new ProblemMemoryCenter(f.store, directory, (s, id) => f.runner.store.get(s, id));
    center.view(f.scope, records, { action: 'problem', operation: 'threshold', expectedVersion: 0, threshold: 3 }); await readFile(resolve(directory, f.scope.identityId, f.scope.projectId, 'problems.v1.json'));
    f.store.archive(f.scope, { kind: 'feature', stableId: f.feature.ref.stableId }, f.feature.ref.version, true);
    v = await f.problem('accept', g.key); g = group(v); assert.equal(g.memoryVersion, 0); assert.ok(g.syncError); await f.problem('archive', g.key);
    const archived = f.store.get(f.scope, { kind: 'feature', stableId: f.feature.ref.stableId }); f.store.archive(f.scope, { kind: 'feature', stableId: f.feature.ref.stableId }, archived.entity.ref.version, false);
    v = await f.call({ action: 'read' }); assert.equal(group(v).memoryVersion, 0); assert.equal(group(v).lifecycle, 'archived'); assert.throws(() => f.memory.read(f.scope, g.memoryId), /unavailable/i);
    v = await f.problem('reopen', g.key, { note: '目标恢复后由用户明确重新打开并建立' }); assert.equal(group(v).memoryVersion, 1); assert.equal(f.memory.read(f.scope, g.memoryId).state, 'confirmed');
  } finally { await f.close(); }
});
test('manual edits, lost acknowledgments, content filtering, repeated failed proposal and uncertain runs fail safely', async () => {
  const f = await problemFixture(); try {
    await f.attempt(19); await f.attempt(18); let v = await f.attempt(17), g = group(await f.problem('accept', group(v).key));
    let m = f.memory.read(f.scope, g.memoryId).memory; f.memory.execute(f.scope, { action: 'edit', id: m.ref.stableId, expectedVersion: m.ref.version, name: m.name, body: m.body + '\n用户新增不可覆盖规则', objects: m.objects, reason: '用户变更' });
    v = await f.call({ action: 'read' }); assert.match(group(v).syncError, /手工编辑/); m = f.memory.read(f.scope, g.memoryId).memory;
    await assert.rejects(f.problem('merge', g.key, { memoryVersion: m.ref.version - 1 }), /版本已变化/);
    v = await f.problem('merge', g.key, { memoryVersion: m.ref.version }); assert.equal(group(v).syncError, undefined); assert.match(f.memory.read(f.scope, g.memoryId).memory.body, /用户新增不可覆盖规则/);
    const before = (await f.call({ action: 'read' })).problems.version, memoryVersion = f.memory.read(f.scope, g.memoryId).memory.ref.version;
    // Simulate an acknowledgment lost after SQLite commit, with a real persisted intent.
    const path = resolve(f.debug.directory, f.scope.identityId, f.scope.projectId, 'problems.json'), envelope = JSON.parse(await readFile(path, 'utf8')), e = envelope.state.entries.find(x => x.key === g.key); m = f.memory.read(f.scope, g.memoryId).memory;
    e.pending = { entity: m, expectedVersion: m.ref.version - 1, bodyHash: e.bodyHash }; envelope.hash = snapshotDigest(envelope.state); await writeFile(path, JSON.stringify(envelope));
    v = await f.call({ action: 'read' }); assert.equal(f.memory.read(f.scope, g.memoryId).memory.ref.version, memoryVersion); assert.ok(v.problems.version > before);
    const excluded = async () => (await f.ready({ target: f.feature.ref, budget: 100000, exclude: [f.memory.read(f.scope, g.memoryId).memory.ref] })).id;
    const r = (await f.prepareDebug('web', { issue, contextId: await excluded() })).current; await f.debugAction(r.id, { action: 'reproduce' }); await f.settle(r.id); v = await f.complete(r.id, f.output((await f.call({ action: 'read', id: r.id })).current, 'export const minimum = 19;\n')); assert.equal(v.current.state, 'invalid'); assert.match(v.current.reason, /同一方案/);
    const prior = group(await f.call({ action: 'read' })).failures; await f.debugAction(r.id, { action: 'cancel' }); assert.equal(group(await f.call({ action: 'read' })).failures, prior);
    const retry = (await f.prepareDebug('web', { issue, contextId: await excluded(), retryReason: '新的输入数据和环境条件，用户明确主动重试原方案' })).current; await f.debugAction(retry.id, { action: 'reproduce' }); const retryBefore = await f.settle(retry.id); assert.equal((await f.complete(retry.id, f.output(retryBefore.current, 'export const minimum = 19;\n'))).current.state, 'review');
    await assert.rejects(f.problem('reopen', g.key, { note: 'api_key=sk-abcdefghijklmnopqrstuvwxyz1234567890' }), /credential|凭据|secret/i);
    // Tampering with source after a pass cannot authorize a resolution.
    v = await f.attempt(2, { contextId: await excluded() }); assert.equal(v.current.state, 'resolved'); await writeFile(resolve(f.source, 'web.mjs'), 'export const minimum = 25;\n'); await assert.rejects(f.problem('resolve', g.key, { note: 'unverified' }), /变化|产物|匹配|版本/);
    assert.match(f.memory.read(f.scope, g.memoryId).memory.body, /用户新增不可覆盖规则/);
  } finally { await f.close(); }
});
