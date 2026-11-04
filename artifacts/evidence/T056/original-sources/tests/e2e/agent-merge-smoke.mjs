import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { mergeFixture, check } from '../fixtures/agent-merge.mjs';
import { createStableId } from '../../packages/domain/dist/index.js';
import { mergeCommand } from '../../packages/agent-orchestrator/dist/merge/protocol.js';
import { configureDesktopRuntime } from '../../tooling/desktop-runtime.mjs';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T051/ui-' + Date.now()); await mkdir(evidence, { recursive: true });
const f = await mergeFixture(), scope = f.scope, checks = []; let app, page;
const memory = { schemaVersion: 1, ref: { ...scope, kind: 'memory', stableId: createStableId(), version: 1 }, name: '联合审核共同记忆', category: 'project', body: 'initial-rule', objects: [], status: 'candidate' };
f.store.save(scope, { entity: memory, expectedVersion: 0 }); const draft = (await f.planCall({ action: 'read', id: f.planId })).current.state.draft;
await f.configure([0, 1].map(i => ({ objects: [...draft.tasks[i].objects, memory.ref] })));
await writeFile(resolve(f.source, 'user-uncommitted.txt'), 'user-dirty-bytes-retained');
const selections = await f.produce([0, 1].map(i => ({ contents: { [`page-${i}.mjs`]: `export const pageValue=${i ? 20 : 10};\n` }, updates: [{ expectedVersion: 1, entity: { ...memory, ref: { ...memory.ref, version: 2 }, body: i ? 'second-rule' : 'first-rule' } }] })));
const calls = f.server.seen.length; await f.close(); configureDesktopRuntime(root);
const panel = () => page.getByRole('region', { name: 'Agent合并与联合验证', exact: true });
const status = () => panel().getByRole('status');
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.agentMerge(c), mergeCommand(scope, payload)); assert.equal(r.ok, true, JSON.stringify(r)); return r.value; }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const current = await page.evaluate(() => window.everyonecode.storage()); if (JSON.stringify(current.scope) !== JSON.stringify(scope)) { const c = { ...mergeCommand(current.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope } }; const r = await page.evaluate(c => window.everyonecode.storage(c), c); assert.equal(r.ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '并发 Agent', exact: true }).click(); await page.locator('summary').filter({ hasText: 'Agent 合并与联合验证' }).first().click();
  await panel().getByRole('button', { name: '读取合并状态与产物', exact: true }).click(); await status().filter({ hasText: /none|reviewing|ready|verified|needs-repair/ }).waitFor();
}
async function capture(name) { await status().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); const base = await call({ action: 'read' }); assert.equal(base.candidates.length, 2);
  for (const c of base.candidates) await panel().getByLabel('合并产物 ' + c.name, { exact: true }).check();
  await panel().getByRole('button', { name: '分析所选产物与冲突', exact: true }).click(); await status().filter({ hasText: 'reviewing' }).waitFor();
  const record = (await call({ action: 'read' })).catalog[0], id = record.id; let view = await call({ action: 'read', id }); const conflict = view.current.record.conflicts.find(c => c.kind === 'entity'); assert.ok(conflict);
  await panel().getByLabel('解决方式 ' + conflict.key, { exact: true }).selectOption('agent'); await panel().getByLabel('选用Agent ' + conflict.key, { exact: true }).selectOption(selections[0].assignmentId); await panel().getByLabel('决策说明 ' + conflict.key, { exact: true }).fill('人工核对两方记忆，保留第一方规则，第二方成果仍在隔离区');
  const command = expected => [check(['-e', `const a=await import('./page-0.mjs'),b=await import('./page-1.mjs');if(a.pageValue+b.pageValue!==${expected})process.exit(9);console.log('joint-UI-behavior=${expected}')`])];
  await panel().getByLabel('联合验证命令JSON', { exact: true }).fill(JSON.stringify(command(31)));
  await panel().getByRole('button', { name: '保存解决方案与验证命令', exact: true }).click(); await panel().getByRole('button', { name: '生成联合ChangeSet', exact: true }).click(); await status().filter({ hasText: 'ready' }).waitFor(); await capture('actual-memory-conflict-decisions-and-ready.png');
  await panel().getByRole('button', { name: '应用并执行联合验证', exact: true }).click(); await panel().getByRole('alert').waitFor(); await panel().getByRole('button', { name: '读取合并状态与产物', exact: true }).click(); await status().filter({ hasText: 'needs-repair' }).waitFor();
  assert.equal(await readFile(resolve(f.source, 'page-0.mjs'), 'utf8'), 'export const pageValue=0;\n'); assert.equal(await readFile(resolve(f.source, 'page-1.mjs'), 'utf8'), 'export const pageValue=1;\n'); await capture('actual-joint-failure-needs-repair.png'); checks.push({ name: 'actual-UI-memory-conflict-explicit-choice-and-joint-exit9-rollback-needs-repair', result: 'passed' });
  await panel().getByLabel('联合验证命令JSON', { exact: true }).fill(JSON.stringify(command(30))); await panel().getByRole('button', { name: '保存解决方案与验证命令', exact: true }).click(); await panel().getByRole('button', { name: '生成联合ChangeSet', exact: true }).click(); await status().filter({ hasText: 'ready' }).waitFor();
  await panel().getByRole('button', { name: '应用并执行联合验证', exact: true }).click(); await status().filter({ hasText: 'verified' }).waitFor();
  view = await call({ action: 'read', id }); assert.equal(view.state, 'verified'); assert.equal(view.change.current.validations.find(v => v.name === 'project-runtime-validation').result, 'passed'); assert.equal(await readFile(resolve(f.source, 'user-uncommitted.txt'), 'utf8'), 'user-dirty-bytes-retained');
  await panel().getByRole('button', { name: '读取原请求费用（不重复累计）', exact: true }).click(); await panel().getByText(/未知\/未定价/).waitFor(); await capture('actual-combined-product-verified.png');
  await panel().getByLabel('联合验证实际结果', { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'actual-joint-result-and-request-cost.png') });
  await writeFile(resolve(evidence, 'merged-receipt.json'), JSON.stringify(view, null, 2)); checks.push({ name: 'actual-UI-revise-real-joint-process-passed-merged-dirty-bytes-preserved-unknown-cost', result: 'passed', requests: view.usage.summary.requests });
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.agentMerge(${JSON.stringify(command)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: mergeCommand(scope, { action: 'read', id }) }); assert.equal(foreign, true);
  const wrong = await page.evaluate(c => window.everyonecode.agentMerge(c), mergeCommand({ ...scope, projectId: createStableId() }, { action: 'read', id })); assert.equal(wrong.ok, false);
  await app.close(); app = undefined; await launch(); await panel().getByLabel('已有合并审核', { exact: true }).selectOption(id); await status().filter({ hasText: 'verified' }).waitFor();
  const reopened = await call({ action: 'read', id }); assert.equal(reopened.usage.summary.requests, view.usage.summary.requests); assert.equal(f.server.seen.length, calls); await capture('actual-restart-read-verified-no-replay.png'); checks.push({ name: 'registered-window-and-scope-validation-actual-restart-no-model-or-validation-replay', result: 'passed' });
  await panel().getByLabel('联合验证命令JSON', { exact: true }).fill('保留尚未提交的用户输入'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('agent-merge:execute')); await panel().getByRole('button', { name: '读取合并状态与产物', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('联合验证命令JSON', { exact: true }).inputValue(), '保留尚未提交的用户输入'); await capture('actual-IPC-outage-draft-retained.png'); checks.push({ name: 'real-IPC-handler-outage-retains-unsubmitted-review-input', result: 'passed' });
} catch (e) { console.error(e); process.exitCode = 1; checks.push({ name: 'failure', result: 'failed', reason: String(e) }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await writeFile(resolve(evidence, 'agent-merge-smoke.json'), JSON.stringify({ result: process.exitCode ? 'failed' : 'passed', checks, userData: f.directory, externalModel: false, nativeApple: false, nativeAndroid: false }, null, 2)); }
