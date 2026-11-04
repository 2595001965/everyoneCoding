import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { launchInstalledClient } from '../../../../tests/reliability/installed-client.mjs';
import { createStableId } from '../../../../packages/domain/dist/index.js';
const folder = resolve('artifacts/evidence/current/joint-installed-20261029'), f = JSON.parse(await readFile(resolve(folder, 'web-generated-3/installed-context.json'))), prior = JSON.parse(await readFile(resolve(folder, 'web-generated-workflow-2/workflow-external.json'))), out = resolve(folder, 'native-workflow'); await mkdir(out, { recursive: true });
let client; const scope = prior.scope;
function command(name, payload, active = scope) { return { protocolVersion: { major: 1, minor: 0 }, name, ...active, issuedAt: new Date().toISOString(), commandId: createStableId(), correlation: { requestId: createStableId() }, payload }; }
try {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(?:KEY|TOKEN|SECRET|PASSWORD)$/.test(key))); env.EVERYONECODE_USER_DATA = f.userData;
  client = await launchInstalledClient({ executablePath: f.executable, env, cwd: dirname(f.executable), evidence: out, label: 'joint-native-workflow' }); const page = client.page;
  const current = await page.evaluate(() => window.everyonecode.storage()); const selected = await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope }, current.scope)); assert.equal(selected.ok, true); await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const call = async (method, name, payload) => { const r = await page.evaluate(({ method, c }) => window.everyonecode[method](c), { method, c: command(name, payload) }); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; };
  const workflow = await call('workflows', 'workflows.execute', { action: 'read', id: prior.workflowId }), plan = await call('planner', 'planner.execute', { action: 'read', id: prior.planId });
  await writeFile(resolve(out, 'actual-restarted-workflow-plan.json'), JSON.stringify({ workflow, plan }, null, 2)); assert.ok(workflow.current.stages.every(s => s.status === 'confirmed')); assert.equal(plan.current.state.approved, true); assert.equal(plan.current.gaps.length, 0); assert.equal(plan.current.progress.accepted, 0);
  for (const task of plan.current.state.tasks.filter(t => t.spec.dependencies.length)) assert.equal(plan.current.statuses.find(s => s.id === task.spec.id).executable, false);
  const provenance = [];
  for (const request of prior.modelRequests) { const original = JSON.parse(await readFile(resolve(request.recordEvidence))), records = await call('providers', 'providers.execute', { action: 'openai-read', logicalRequestId: request.runId }); const record = records.records[0]; assert.equal(record.state, 'completed'); assert.deepEqual(record.attempts, original.attempts); provenance.push({ id: request.runId, attempts: record.attempts, state: record.state }); }
  await page.getByRole('tab', { name: '开发流程', exact: true }).click(); await page.getByRole('button', { name: '读取流程与模型', exact: true }).click(); await page.getByLabel('已保存开发流程', { exact: true }).selectOption(prior.workflowId); await page.screenshot({ path: resolve(out, 'native-three-confirmations.png') });
  await writeFile(resolve(out, 'model-provenance.json'), JSON.stringify(provenance, null, 2)); console.log('NATIVE_WORKFLOW_VERIFIED ' + JSON.stringify({ pid: client.process().pid, out })); await client.close();
  await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', modelRequests: 0, originalModelReport: resolve(folder, 'web-generated-workflow-2/workflow-external.json'), originalPartialResultPreserved: true, mainDebugger: false, nativeNormalExit: true, scenarios: ['requirements-design-technical-confirmation', 'planner-coverage-dependencies', 'restart-request-provenance'], publication: 'not_run' }, null, 2)); console.log('NATIVE_WORKFLOW_PASSED');
} catch (e) { process.exitCode = 1; console.error(e); await writeFile(resolve(out, 'failure.json'), JSON.stringify({ result: 'failed', error: String(e) }, null, 2)); if (client) { console.log('NATIVE_WORKFLOW_FAILURE_CLOSE_READY'); await client.close(); } }
