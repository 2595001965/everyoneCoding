// Reuse completed, hash-bound model requests. Never resend or rewrite them.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { _electron } from 'playwright';
import { root } from '../../../../tooling/process.mjs';
import { createStableId } from '../../../../packages/domain/dist/index.js';
import { sha256 } from '../../../../tooling/release/scope.mjs';
const input = resolve(process.argv[2]), modelFolder = resolve(process.argv[3]), out = resolve(process.argv[4]); await mkdir(out, { recursive: true });
const f = JSON.parse(await readFile(resolve(input, 'installed-context.json'))), previous = JSON.parse(await readFile(resolve(modelFolder, 'workflow-external.json'))), scope = previous.scope;
assert.ok(previous.checks.filter(c => c.result === 'passed').length === 4); assert.equal(previous.credentialRemoved, true);
const provenance = [];
for (const request of previous.modelRequests) { const bytes = await readFile(resolve(root, request.recordEvidence)), record = JSON.parse(bytes); assert.equal(record.state, 'completed'); provenance.push({ path: request.recordEvidence, sha256: sha256(bytes), id: record.logicalRequestId, attempts: record.attempts }); }
let app, page; const checks = []; let expectedTasks;
function command(name, payload, active = scope) { return { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name, ...active, issuedAt: new Date().toISOString(), payload }; }
async function call(method, name, payload) { const result = await page.evaluate(({ method, c }) => window.everyonecode[method](c), { method, c: command(name, payload) }); assert.equal(result.ok, true, JSON.stringify(result.error)); return result.value; }
async function launch() { const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.userData }; delete env.ELECTRON_RUN_AS_NODE; app = await _electron.launch({ executablePath: f.executable, args: [], cwd: dirname(f.executable), env, timeout: 120000 }); page = await app.firstWindow(); page.setDefaultTimeout(60000); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show()); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage()); if (state.scope.projectId !== scope.projectId) { const selected = await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope }, state.scope)); assert.equal(selected.ok, true); await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); } }
try {
  await launch(); const workflow = await call('workflows', 'workflows.execute', { action: 'read', id: previous.workflowId }); assert.ok(workflow.current.stages.every(s => s.status === 'confirmed'));
  let plan = await call('planner', 'planner.execute', { action: 'read', id: previous.planId });
  if (!plan.current.state.approved && plan.current.state.draft) {
    const draft = structuredClone(plan.current.state.draft);
    for (const object of plan.objects.filter(o => ['page', 'feature'].includes(o.ref.kind) && (!o.target || ['web', 'android'].includes(o.target)))) {
      if (draft.tasks.some(t => t.objects.some(r => r.kind === object.ref.kind && r.stableId === object.ref.stableId))) continue;
      const task = draft.tasks.find(t => !object.target || t.targets.includes(object.target)); assert.ok(task, 'Actual existing object needs a target task'); task.objects.push(object.ref);
    }
    // The existing project has both earlier generated pages and new model
    // designs. Cover all of them, with explicit dependencies per actual target.
    for (const target of ['web', 'android']) {
      const tasks = draft.tasks.filter(task => task.targets.includes(target)); assert.ok(tasks.length >= 2);
      assert.ok(tasks.every(t => t.objects.length > 0)); for (let i = 1; i < tasks.length; i++) tasks[i].dependencies = [...new Set([...tasks[i].dependencies, tasks[i - 1].id])];
    }
    plan = await call('planner', 'planner.execute', { action: 'save', id: previous.planId, expectedVersion: plan.current.ref.version, draft });
    for (const task of plan.current.state.tasks) plan = await call('planner', 'planner.execute', { action: 'refresh-sources', id: previous.planId, expectedVersion: plan.current.ref.version, taskId: task.spec.id });
    plan = await call('planner', 'planner.execute', { action: 'approve', id: previous.planId, expectedVersion: plan.current.ref.version });
  }
  assert.equal(plan.current.gaps.length, 0); assert.equal(plan.current.progress.accepted, 0); expectedTasks = plan.current.state.tasks.length;
  for (const task of plan.current.state.tasks.filter(t => t.spec.dependencies.length)) { assert.equal(plan.current.statuses.find(s => s.id === task.spec.id).executable, false); const result = await page.evaluate(c => window.everyonecode.planner(c), command('planner.execute', { action: 'task', id: previous.planId, expectedVersion: plan.current.ref.version, taskId: task.spec.id, operation: 'start' })); assert.equal(result.ok, false, 'Dependency gating must reject premature work'); }
  await writeFile(resolve(out, 'confirmed-artifact-plan.json'), JSON.stringify({ workflow, plan, expectedTasks }, null, 2)); checks.push({ name: 'planner-real-artifact-coverage-and-dependencies', result: 'passed', mock: false });
  await page.getByRole('tab', { name: '实施计划', exact: true }).click(); const panel = page.getByRole('region', { name: '实施计划与进度', exact: true }); await panel.getByRole('button', { name: '读取计划与来源', exact: true }).click(); await panel.getByLabel('已保存实施计划', { exact: true }).selectOption(previous.planId); await panel.getByRole('heading', { name: '项目进度', exact: true }).waitFor(); await page.screenshot({ path: resolve(out, 'installed-plan.png') });
  await app.close(); app = undefined; await launch(); const restored = await call('workflows', 'workflows.execute', { action: 'read', id: previous.workflowId }), restoredPlan = await call('planner', 'planner.execute', { action: 'read', id: previous.planId });
  assert.ok(restored.current.stages.every(s => s.status === 'confirmed')); assert.equal(restoredPlan.current.state.tasks.length, expectedTasks); assert.equal(restoredPlan.current.progress.accepted, 0);
  for (const item of provenance) { const records = await call('providers', 'providers.execute', { action: 'openai-read', logicalRequestId: item.id }); assert.equal(records.records[0].state, 'completed'); assert.deepEqual(records.records[0].attempts, item.attempts); assert.equal(sha256(await readFile(resolve(root, item.path))), item.sha256); }
  await writeFile(resolve(out, 'restarted-workflow-plan.json'), JSON.stringify({ restored, restoredPlan, provenance }, null, 2)); checks.push({ name: 'restart-restores-real-workflow-and-request-provenance', result: 'passed', mock: false });
} catch (e) { process.exitCode = 1; checks.push({ name: 'failure', result: 'failed', reason: String(e), stack: e.stack }); if (page) await writeFile(resolve(out, 'failed-plan.json'), JSON.stringify(await call('planner', 'planner.execute', { action: 'read', id: previous.planId }).catch(error => ({ error: String(error) })), null, 2)); await page?.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {}); console.error(e); }
finally { await app?.close(); await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', modelRequests: 0, originalModelReport: resolve(modelFolder, 'workflow-external.json'), scope, checks, provenance, installedExecutable: f.executable, publication: 'not_run' }, null, 2)); console.log(JSON.stringify({ result: process.exitCode ? 'failed' : 'passed', checks: checks.length, out })); }
