import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron } from 'playwright';
import { root } from '../../tooling/process.mjs';
import { orchestratorFixture } from '../fixtures/orchestrator.mjs';
import { serverFixture, send, hasResult, until } from '../fixtures/agent.mjs';
import { orchestratorCommand } from '../../packages/agent-orchestrator/dist/protocol.js';
import { configureDesktopRuntime } from '../../tooling/desktop-runtime.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T050/ui-' + Date.now()); await mkdir(evidence, { recursive: true });
const held = [], server = await serverFixture(({ response, endpoint, body }) => held.push({ response, endpoint, body }));
const f = await orchestratorFixture(server.address); const source = f.source, scope = f.scope, assignments = [0, 1, 2, 3].map(i => f.assignment(i)); await f.close();
let app, page; const checks = []; configureDesktopRuntime(root);
async function call(payload, target = page) { const r = await target.evaluate(c => window.everyonecode.orchestrator(c), orchestratorCommand(scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function launch() { const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE; app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const current = await page.evaluate(() => window.everyonecode.storage()); if (current.scope.projectId !== scope.projectId) { const c = { ...orchestratorCommand(current.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope } }; const selected = await page.evaluate(c => window.everyonecode.storage(c), c); assert.equal(selected.ok, true, JSON.stringify(selected)); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '并发 Agent', exact: true }).click(); await panel().getByRole('button', { name: '读取并发计划与队列' }).click(); }
const panel = () => page.getByRole('region', { name: '多窗口Agent调度与隔离', exact: true });
async function capture(name) { await panel().getByRole('heading', { name: '所有窗口共享状态', exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch();
  const configured = await page.evaluate(c => window.everyonecode.providers(c), { ...orchestratorCommand(scope, { action: 'read' }), name: 'providers.execute', payload: { action: 'read' } }); await writeFile(resolve(evidence, 'provider-read.json'), JSON.stringify(configured, null, 2)); assert.equal(configured.ok, true, JSON.stringify(configured)); assert.ok(configured.value.view.models.length);
  await panel().getByLabel('maxConcurrent', { exact: true }).fill('4'); await panel().getByLabel('providerConcurrent', { exact: true }).fill('4'); await panel().getByRole('button', { name: '保存共享调度策略' }).click();
  await panel().getByLabel('并发实施计划', { exact: true }).selectOption(f.planId); await panel().getByLabel('并发计划任务', { exact: true }).selectOption(f.draft.tasks[0].id); await panel().getByLabel('并发模型', { exact: true }).selectOption({ label: '并发协议验收（非真实模型） / fixture-model' });
  await panel().getByLabel('并发任务描述', { exact: true }).fill('实际UI分配：读取page-0.mjs，不扩大范围'); await panel().getByRole('button', { name: '创建隔离Agent并排队' }).click();
  await until(async () => Boolean((await call({ action: 'read' })).entries[0]?.workspace)); const first = (await call({ action: 'read' })).entries[0]; assignments[0] = first.assignment;
  for (const a of assignments.slice(1)) await call({ action: 'enqueue', assignment: a });
  await until(() => held.length === 4); const live = await call({ action: 'read' }); assert.equal(live.entries.filter(e => e.state === 'running').length, 4); assert.ok(live.budget.reservedTokens > 0); await capture('four-agent-actual-load.png');
  for (const a of assignments) await call({ action: 'open-window', id: a.id }); await until(() => app.windows().length === 5);
  const agentPages = app.windows().filter(p => p !== page); assert.equal(agentPages.length, 4); checks.push({ name: 'actual-UI-assignment-four-overlapping-Agents-and-four-independent-windows', result: 'passed', reservedTokens: live.budget.reservedTokens });
  // Finish two of the four real HTTP/file/ChangeSet loops, apply from the visible
  // UI, and prove the source and other Agent workspaces were not overwritten.
  for (let i = 0; i < 2; i++) {
    const h = held.find(h => h.body.messages.some(m => m.role === 'user' && m.content.includes(i === 0 ? '实际UI分配' : '读取并修改 page-1.mjs')));
    assert.ok(h); held.splice(held.indexOf(h), 1);
    const content = await readFile(resolve(source, `page-${i}.mjs`), 'utf8');
    send(h.response, h.endpoint, { calls: [{ id: 'ui-draft-' + i, name: 'draft_changes', args: { proposal: { schemaVersion: 1, name: 'UI独立页面产物', files: [{ path: `page-${i}.mjs`, operation: 'update', baseHash: createHash('sha256').update(content).digest('hex'), content: content + '// UI isolated product\n' }], updates: [], dependencies: [], validations: [], externalEffects: [] } } }] });
  }
  await until(() => held.filter(h => hasResult(h.body, h.endpoint)).length === 2);
  for (const h of held.filter(h => hasResult(h.body, h.endpoint))) { held.splice(held.indexOf(h), 1); send(h.response, h.endpoint); }
  await until(async () => (await call({ action: 'read' })).entries.filter(e => e.state === 'completed').length === 2);
  await panel().getByRole('button', { name: '应用此隔离草案', exact: true }).click();
  await panel().getByRole('status').filter({ hasText: '隔离产物应用完成' }).waitFor();
  const product = (await call({ action: 'read' })).entries.find(e => e.assignment.id === assignments[0].id);
  assert.match(await readFile(resolve(product.workspace.root, 'page-0.mjs'), 'utf8'), /UI isolated product/);
  assert.equal(await readFile(resolve(source, 'page-0.mjs'), 'utf8'), 'export const pageValue=0;\n');
  await capture('actual-ui-private-changeset-product.png'); checks.push({ name: 'two-actual-page-loops-UI-ChangeSet-apply-main-source-retained', result: 'passed' });
  await call({ action: 'close-policy', id: assignments[0].id, policy: 'continue' });
  // Close an actual assigned BrowserWindow; another control window retains the
  // runtime worker route and stream, no fake close event or stubbed lifecycle.
  await call({ action: 'close-policy', id: assignments[2].id, policy: 'continue' });
  const continueWindow = await app.browserWindow(agentPages[2]); await continueWindow.evaluate(w => w.close()); await until(() => app.windows().length === 4); assert.equal((await call({ action: 'read' })).entries.find(e => e.assignment.id === assignments[2].id).state, 'running');
  await call({ action: 'close-policy', id: assignments[3].id, policy: 'stop' }); const stopWindow = await app.browserWindow(agentPages[3]); await stopWindow.evaluate(w => w.close());
  await until(async () => (await call({ action: 'read' })).entries.find(e => e.assignment.id === assignments[3].id).state === 'cancelled');
  checks.push({ name: 'real-window-close-continue-or-stop-preserves-requests-and-budget', result: 'passed' });
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.orchestrator(${JSON.stringify(command)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: orchestratorCommand(scope, { action: 'read' }) }); assert.equal(foreign, true);
  // Kill the actual application while streams are in flight. The next launch
  // must not submit any new model call or turn uncertain requests into success.
  const count = server.seen.length, oldApplication = app, exit = new Promise(r => oldApplication.process().once('exit', r));
  process.kill(await app.evaluate(() => process.pid), 'SIGKILL'); await exit; await oldApplication.close().catch(() => {}); app = undefined; held.splice(0); await launch();
  const recovered = await call({ action: 'read' }); assert.equal(server.seen.length, count); assert.equal(recovered.entries.find(e => e.assignment.id === assignments[2].id).state, 'unknown'); assert.equal(recovered.entries.filter(e => e.state === 'completed').length, 2); assert.ok(recovered.budget.unknownRequests > 0); await capture('actual-crash-recovery-unknown.png');
  await writeFile(resolve(evidence, 'recovery-receipt.json'), JSON.stringify(recovered, null, 2)); checks.push({ name: 'actual-application-SIGKILL-recovery-no-model-replay-unknown-budget', result: 'passed' });
  const before = await readFile(resolve(source, 'page-0.mjs'), 'utf8'); assert.equal(before, 'export const pageValue=0;\n');
  await panel().getByLabel('并发任务描述', { exact: true }).fill('断连后保留未提交描述'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('orchestrator:execute')); await panel().getByRole('button', { name: '读取并发计划与队列' }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('并发任务描述', { exact: true }).inputValue(), '断连后保留未提交描述'); await page.screenshot({ path: resolve(evidence, 'actual-ipc-outage.png') }); checks.push({ name: 'foreign-sender-refused-actual-IPC-outage-retains-input', result: 'passed' });
} catch (e) { console.error(e); process.exitCode = 1; checks.push({ name: 'failure', result: 'failed', reason: String(e) }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await server.close(); await writeFile(resolve(evidence, 'orchestrator-smoke.json'), JSON.stringify({ result: process.exitCode ? 'failed' : 'passed', checks, userData: f.directory, externalModel: false, nativeApple: false }, null, 2)); }
