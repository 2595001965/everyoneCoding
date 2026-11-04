import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { serverFixture, send, hasResult, until } from '../fixtures/agent.mjs';
import { orchestratorFixture } from '../fixtures/orchestrator.mjs';
import { orchestratorCommand } from '../../packages/agent-orchestrator/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { AgentOrchestrator } from '../../packages/agent-orchestrator/dist/index.js';
const checks = [];

test('historical queued Apple assignments remain readable but cannot prepare, dispatch or apply new work after restart', async () => {
  let requests = 0;
  const server = await serverFixture(({ response, endpoint }) => { requests++; send(response, endpoint); });
  const f = await orchestratorFixture(server.address); let restarted;
  try {
    const assignment = f.assignment(0), workspace = await f.workspace.prepare(assignment);
    // An explicit historical persistence fixture: the old release allowed an iOS
    // target. Preserve that record and its bound plan version across an upgrade.
    const saved = f.store.get(f.scope, { kind: 'document', stableId: f.planId }).entity;
    const state = JSON.parse(saved.body); state.tasks[0].spec.targets = ['ios']; state.draft.tasks[0].targets = ['ios'];
    f.store.save(f.scope, { entity: { ...saved, body: JSON.stringify(state), ref: { ...saved.ref, version: saved.ref.version + 1 } }, expectedVersion: saved.ref.version });
    workspace.planVersion = saved.ref.version + 1;
    await writeFile(resolve(f.directory, 'storage/agent-workspaces', f.scope.identityId, assignment.id, 'workspace.json'), JSON.stringify(workspace));
    const now = new Date().toISOString(), directory = resolve(f.orchestratorDirectory, f.scope.identityId); await mkdir(directory, { recursive: true });
    await writeFile(resolve(directory, assignment.id + '.json'), JSON.stringify({ assignment, workspace, state: 'queued', reason: '历史版本待调度记录；没有调用模型', createdAt: now, updatedAt: now, sessionId: assignment.id, version: 1, closePolicy: 'continue' }));
    const plan = await f.planCall({ action: 'read', id: f.planId });
    assert.equal(plan.current.statuses.find(item => item.id === assignment.taskId).executable, false);
    assert.ok(plan.current.statuses.find(item => item.id === assignment.taskId).reasons.some(reason => reason.includes('暂停')));
    await assert.rejects(f.workspace.prepare(f.assignment(0)), /暂停/);
    await assert.rejects(f.workspace.validate(workspace), /暂停/);
    await assert.rejects(f.workspace.apply(workspace, assignment.id), /暂停/);
    restarted = new AgentOrchestrator(f.orchestratorDirectory, f.dependencies);
    const result = await restarted.execute(orchestratorCommand(f.scope, { action: 'read' }), f.scope);
    assert.equal(result.ok, true); assert.equal(result.value.entries[0].state, 'failed'); assert.match(result.value.entries[0].reason, /暂停/);
    assert.equal(requests, 0, 'reading or recovering an old queue must not dispatch an Apple model request');
    const androidIndex = f.draft.tasks.findIndex(task => task.targets.includes('android'));
    const android = await f.workspace.prepare(f.assignment(androidIndex)); assert.ok(android.root);
    assert.equal((await f.workspace.validate(android)).taskId, f.draft.tasks[androidIndex].id);
    checks.push({ name: 'historical-Apple-queued-restart-no-model-no-workspace-no-apply-Android-remains-executable', result: 'passed', modelRequests: requests });
  } finally { await restarted?.close(); await f.close(); await server.close(); }
});
test('four real isolated runtimes overlap, two page changes apply only in private ChangeSets with tagged usage/logs', async () => {
  const held = [], server = await serverFixture(({ response, endpoint, body }) => held.push({ response, endpoint, body })); const f = await orchestratorFixture(server.address);
  try {
    await f.call({ action: 'configure', policy: { maxConcurrent: 4, providerConcurrent: 4, tokenBudget: 400000 } });
    const assignments = [0, 1, 2, 3].map(i => f.assignment(i));
    for (const a of assignments) await f.call({ action: 'enqueue', assignment: a });
    await until(async () => { await f.orchestrator.tick(); return held.length === 4; });
    const live = await f.call({ action: 'read' }); assert.equal(live.entries.filter(e => e.state === 'running').length, 4); assert.ok(live.budget.reservedTokens > 0);
    for (const h of held.splice(0)) {
      const match = /page-(\d)\.mjs/.exec(h.body.messages.find(m => m.role === 'user' && m.content.startsWith('读取并修改')).content), i = Number(match[1]), content = await f.sourceFile(i), baseHash = createHash('sha256').update(content).digest('hex');
      send(h.response, h.endpoint, { calls: [{ id: 'draft-' + i, name: 'draft_changes', args: { proposal: { schemaVersion: 1, name: '独立页面产物', files: [{ path: `page-${i}.mjs`, operation: 'update', baseHash, content: content.replace(`=${i}`, `=${i + 10}`) }], updates: [], dependencies: [], validations: [], externalEffects: [] } } }] });
    }
    await until(async () => { await f.orchestrator.tick(); return held.length === 4; });
    for (const h of held.splice(0)) { assert.equal(hasResult(h.body, h.endpoint), true); send(h.response, h.endpoint); }
    await until(async () => (await f.call({ action: 'read' })).entries.every(e => e.state === 'completed'));
    const result = await f.call({ action: 'read' }); assert.equal(new Set(result.entries.map(e => e.workspace.root)).size, 4); assert.equal(new Set(result.entries.map(e => e.session.agentId)).size, 4);
    assert.equal(result.budget.knownTokens, 160); assert.equal(result.budget.unknownRequests, 0);
    for (const [i, a] of assignments.entries()) {
      const e = result.entries.find(e => e.assignment.id === a.id), changeSetId = JSON.parse(e.session.tools[0].result).changeSetId;
      assert.ok(e.session.events.every(event => event.agentId === e.session.agentId)); assert.ok(e.session.calls.every(c => c.usageContext.accounting.agentId === e.session.agentId));
      await f.call({ action: 'apply-draft', id: a.id, changeSetId });
      assert.match(await readFile(resolve(e.workspace.root, `page-${i}.mjs`), 'utf8'), new RegExp(`=${i + 10}`)); assert.match(await f.sourceFile(i), new RegExp(`=${i};`));
      const foreign = result.entries.find(r => r.assignment.id !== a.id);
      assert.match(await readFile(resolve(foreign.workspace.root, `page-${i}.mjs`), 'utf8'), new RegExp(`=${i};`));
    }
    const store = new LocalStore(result.entries[0].workspace.database); assert.equal(store.projects(f.scope.identityId).length, 1); store.close();
    checks.push({ name: 'four-overlapping-actual-runtime-load-independent-page-ChangeSets', result: 'passed', externalModel: false, entries: result.entries.map(e => ({ id: e.assignment.id, agentId: e.session.agentId, root: e.workspace.root, calls: e.session.calls.length })), budget: result.budget });
  } finally { await f.close(); await server.close(); }
});
test('Provider queue, pause/resume/append/cancel and shared in-flight budget cannot oversubscribe', async () => {
  const held = [], server = await serverFixture(({ response, endpoint, body }) => held.push({ response, endpoint, body })); const f = await orchestratorFixture(server.address);
  try {
    await f.call({ action: 'configure', policy: { maxConcurrent: 4, providerConcurrent: 1, tokenBudget: 100000 } });
    const a = f.assignment(0), b = f.assignment(1); await f.call({ action: 'enqueue', assignment: a }); await f.call({ action: 'enqueue', assignment: b });
    await until(() => held.length === 1); let v = await f.call({ action: 'read' }); assert.equal(v.entries.find(e => e.assignment.id === b.id).state, 'queued');
    await f.call({ action: 'pause', id: b.id }); await f.call({ action: 'resume', id: b.id }); assert.equal(held.length, 1);
    await f.call({ action: 'pause', id: a.id }); send(held.shift().response, 'openai-chat');
    await until(async () => (await f.call({ action: 'read' })).entries.find(e => e.assignment.id === a.id).state === 'paused');
    await f.call({ action: 'append', id: a.id, message: '追加：保持此页面范围，不扩大文件' });
    await until(async () => { await f.orchestrator.tick(); return held.length === 1; });
    await f.call({ action: 'pause', id: b.id }); send(held.shift().response, 'openai-chat');
    await until(async () => (await f.call({ action: 'read' })).entries.find(e => e.assignment.id === b.id).state === 'paused');
    await f.call({ action: 'cancel', id: b.id });
    await f.call({ action: 'resume', id: a.id }); await until(async () => { await f.orchestrator.tick(); return held.length >= 1; });
    const h = held.find(h => JSON.stringify(h.body).includes('追加：保持')); assert.ok(h); send(h.response, h.endpoint);
    await until(async () => (await f.call({ action: 'read' })).entries.find(e => e.assignment.id === a.id).state === 'completed');
    // Single shared reservation too large for another request. Neither unknown nor
    // in-flight consumption is a zero balance that could be spent again.
    v = await f.call({ action: 'read' }); assert.equal(v.entries.find(e => e.assignment.id === b.id).state, 'cancelled');
    checks.push({ name: 'provider-slot-queue-pause-append-resume-cancel', result: 'passed' });
  } finally { await f.close(); await server.close(); }
});
test('shared budget and unknown usage stop new sends; scope, dependency, main-root and arbitrary command bypass are refused', async () => {
  const held = [], server = await serverFixture(({ response, endpoint }) => held.push({ response, endpoint })); const f = await orchestratorFixture(server.address);
  try {
    await f.call({ action: 'configure', policy: { maxConcurrent: 4, providerConcurrent: 4, tokenBudget: 24000 } });
    const a = f.assignment(0), b = f.assignment(1); await f.call({ action: 'enqueue', assignment: a }); await f.call({ action: 'enqueue', assignment: b });
    await until(async () => { await f.orchestrator.tick(); return held.length > 0; });
    const v = await f.call({ action: 'read' }); assert.ok(v.budget.reservedTokens <= 24000); assert.equal(held.length, 1);
    send(held[0].response, held[0].endpoint, { usage: false }); await until(async () => { await f.orchestrator.tick(); return (await f.call({ action: 'read' })).budget.unknownRequests > 0; });
    const refused = await f.orchestrator.execute(orchestratorCommand({ ...f.scope, projectId: null }, { action: 'cancel', id: a.id }), f.scope); assert.equal(refused.ok, false);
    const ready = (await f.call({ action: 'read' })).entries.find(e => e.workspace && e.session), w = ready.workspace;
    const fakeTool = { call: { id: 'bypass', name: 'run_command', arguments: JSON.stringify({ tool: 'node', argv: ['-e', 'process.exit(0)'], cwd: '.', timeoutMs: 1000 }) }, executionId: a.id, jobId: b.id, agentId: ready.session.agentId, state: 'queued', reason: 'test' };
    await assert.rejects(f.workspace.tool(w, { action: 'execute', root: f.source, tool: fakeTool }), /主目录|切换/);
    await assert.rejects(f.workspace.tool(w, { action: 'execute', root: w.root, tool: fakeTool }), /沙箱|任意命令/);
    const escape = { ...fakeTool, call: { ...fakeTool.call, name: 'draft_changes', arguments: JSON.stringify({ proposal: { schemaVersion: 1, name: '扩大范围', files: [{ path: 'server.ts', operation: 'create', content: '' }], updates: [], dependencies: [], validations: [], externalEffects: [] } }) } };
    await assert.rejects(f.workspace.tool(w, { action: 'execute', root: w.root, tool: escape }), /扩大|范围/);
    await writeFile(resolve(f.source, 'page-0.mjs'), '用户后续修改，不得覆盖'); await assert.rejects(f.workspace.validate(w), /后续修改/);
    assert.equal(await f.sourceFile(0), '用户后续修改，不得覆盖'); checks.push({ name: 'atomic-shared-budget-unknown-stop-main-root-command-and-range-refusal', result: 'passed', unknownRequests: (await f.call({ action: 'read' })).budget.unknownRequests });
  } finally { await f.close(); await server.close(); }
});
test('real Git worktree reuses fixed HEAD and retains dirty source; isolated database excludes other projects', async () => {
  const server = await serverFixture(({ response, endpoint }) => send(response, endpoint)); const f = await orchestratorFixture(server.address);
  try {
    const git = f.runner.policy.tools.git; execFileSync(git, ['init', '--initial-branch=main'], { cwd: f.source }); execFileSync(git, ['config', 'core.autocrlf', 'false'], { cwd: f.source }); execFileSync(git, ['-c', 'user.name=Verifier', '-c', 'user.email=verify@example.invalid', 'add', '.'], { cwd: f.source }); execFileSync(git, ['-c', 'user.name=Verifier', '-c', 'user.email=verify@example.invalid', 'commit', '-m', 'fixed-baseline'], { cwd: f.source });
    const a = f.assignment(0, { mode: 'worktree' }); await f.call({ action: 'enqueue', assignment: a });
    const v = await f.call({ action: 'read' }), e = v.entries[0]; assert.ok(e.workspace.head); assert.match(execFileSync(git, ['worktree', 'list', '--porcelain'], { cwd: f.source, encoding: 'utf8' }), new RegExp(e.workspace.head));
    await writeFile(resolve(f.source, 'page-1.mjs'), 'dirty source retained'); await f.action(f.planId, { action: 'refresh-sources', taskId: f.draft.tasks[1].id });
    const b = f.assignment(1, { mode: 'worktree' }); await assert.rejects(f.call({ action: 'enqueue', assignment: b }), /worktree|HEAD|基线|哈希/); assert.equal(await f.sourceFile(1), 'dirty source retained');
    const other = resolve(f.directory, 'other-project'); await mkdir(other); f.store.createProject(f.scope.identityId, '其他项目', { schemaVersion: 1, root: other, removed: false, config: { schemaVersion: 1, services: [] }, lastOpenedAt: new Date().toISOString() });
    const fork = new LocalStore(e.workspace.database); assert.equal(fork.projects(f.scope.identityId).length, 1); fork.close();
    checks.push({ name: 'real-detached-worktree-HEAD-dirty-refusal-and-private-project-db', result: 'passed' });
  } finally { await f.close(); await server.close(); }
});
test('independent projects/accounts share the global scheduler without exposing foreign entries; prepare cancellation never starts a model', async () => {
  const held = [], server = await serverFixture(({ response, endpoint }) => held.push({ response, endpoint })), a = await orchestratorFixture(server.address), b = await orchestratorFixture(server.address);
  const deps = { credential: async () => undefined, prepare: x => (x.scope.identityId === a.scope.identityId ? a : b).workspace.prepare(x), validate: w => (w.scope.identityId === a.scope.identityId ? a : b).workspace.validate(w), tool: (w, r) => (w.scope.identityId === a.scope.identityId ? a : b).workspace.tool(w, r), apply: (w, id, recover) => (w.scope.identityId === a.scope.identityId ? a : b).workspace.apply(w, id, recover) };
  const o = new AgentOrchestrator(resolve(a.directory, 'multi-project'), deps);
  try {
    async function call(scope, payload) { const r = await o.execute(orchestratorCommand(scope, payload), scope); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
    const aa = a.assignment(0), bb = b.assignment(0); await call(a.scope, { action: 'enqueue', assignment: aa }); await call(b.scope, { action: 'enqueue', assignment: bb });
    await until(async () => { await o.tick(); return held.length === 2; });
    assert.equal((await o.view(a.scope)).entries.length, 1); assert.equal((await o.view(b.scope)).entries.length, 1);
    const denied = await o.execute(orchestratorCommand(a.scope, { action: 'cancel', id: bb.id }), a.scope); assert.equal(denied.ok, false);
    for (const h of held.splice(0)) send(h.response, h.endpoint); await until(async () => { await o.tick(); return (await o.view(a.scope)).entries[0].state === 'completed' && (await o.view(b.scope)).entries[0].state === 'completed'; });
    let release; const original = deps.prepare; deps.prepare = async x => { await new Promise(r => { release = r; }); return original(x); };
    const cc = a.assignment(1), pending = call(a.scope, { action: 'enqueue', assignment: cc }); await until(() => Boolean(release));
    await call(a.scope, { action: 'cancel', id: cc.id }); release(); await pending; await o.tick(); assert.equal(server.seen.length, 2); assert.equal((await o.view(a.scope)).entries.find(e => e.assignment.id === cc.id).state, 'cancelled');
    checks.push({ name: 'two-project-account-isolation-shared-scheduler-preparation-cancel-no-send', result: 'passed' });
  } finally { await o.close(); await a.close(); await b.close(); await server.close(); }
});
test('read-only per-Agent policy removes mutation/command tools and rejects guessed change requests', async () => {
  const server = await serverFixture(({ response, endpoint, body }) => { assert.deepEqual(body.tools.map(t => t.function.name), ['read_file', 'search']); send(response, endpoint); }), f = await orchestratorFixture(server.address);
  try { const a = f.assignment(0, { executionPolicy: 'read-only' }); await f.call({ action: 'enqueue', assignment: a }); await until(async () => (await f.call({ action: 'read' })).entries[0].state === 'completed');
    const e = (await f.call({ action: 'read' })).entries[0]; await assert.rejects(f.workspace.apply(e.workspace, a.id), /只读/);
    assert.equal(await f.sourceFile(0), 'export const pageValue=0;\n'); checks.push({ name: 'per-Agent-read-only-policy-wire-tools-and-write-refusal', result: 'passed' });
  } finally { await f.close(); await server.close(); }
});
test.after(async () => { if (process.env.EVERYONECODE_TEST_EVIDENCE_DIR) await writeFile(resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR, 'orchestrator-tests.json'), JSON.stringify({ checks }, null, 2)); });
