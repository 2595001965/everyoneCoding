import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { importerFixture, session, skill } from '../fixtures/importers.mjs';
import { importCommand } from '../../packages/importers/core/dist/protocol.js';
import { contextCommand } from '../../packages/context/dist/protocol.js';
import { until } from '../fixtures/agent.mjs';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/importers-ui'); await mkdir(evidence, { recursive: true });
const f = await importerFixture(); await f.save([session(), skill(), { kind: 'session', name: '缺少ID的坏记录' }]); f.close(); let app, page; const checks = [];
const panel = () => page.getByRole('region', { name: '外部会话与 skill 导入', exact: true });
async function pick(path) { await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, path); }
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.importers(c), importCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function capture(name, target = panel().getByRole('heading', { name: '外部会话与 skill 导入', exact: true })) { await target.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
async function tab(name) { const t = page.getByRole('tab', { name, exact: true }); if (await t.count()) await t.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption(name); }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  if (state.scope.projectId !== f.scope.projectId) { const c = { ...importCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await tab('项目控制台');
  await panel().getByRole('button', { name: '读取导入记录', exact: true }).click(); await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled()));
}
try {
  await launch();
  // Delay only the native picker boundary. Cancellation must also cover the time
  // before the selected path reaches the real storage worker.
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = () => new Promise(resolve => { globalThis.importerDialogResolve = resolve; }); });
  await panel().getByRole('button', { name: '选择导入文件并预览', exact: true }).click();
  await until(() => app.evaluate(() => typeof globalThis.importerDialogResolve === 'function'));
  const overlapping = await page.evaluate(c => window.everyonecode.importers(c), importCommand(f.scope, { action: 'scan', adapterId: 'exchange-v1', selection: 'file' }));
  assert.equal(overlapping.ok, false); assert.equal(overlapping.error.code, 'CONFLICT');
  await panel().getByRole('button', { name: '取消来源扫描', exact: true }).click();
  await until(async () => /已请求取消来源扫描/.test(await panel().getByRole('status', { name: '外部导入状态', exact: true }).innerText()));
  await app.evaluate((_, path) => { globalThis.importerDialogResolve({ canceled: false, filePaths: [path] }); delete globalThis.importerDialogResolve; }, f.file);
  await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled()));
  assert.equal(await panel().getByRole('heading', { name: '冻结预览 · 尚未提交', exact: true }).count(), 0, 'A cancelled picker must never publish a late preview');
  assert.match(await panel().getByRole('alert').innerText(), /取消/);
  assert.match(await panel().getByRole('status', { name: '外部导入状态', exact: true }).innerText(), /未确认成功/);
  const cancelled = await call({ action: 'read' }); assert.equal(cancelled.preview, undefined); assert.equal(cancelled.records.length, 0); assert.equal(cancelled.batches.length, 0);
  await capture('importers-cancelled-picker.png', panel().getByRole('alert'));
  checks.push({ name: 'cancel-during-native-selection-rejects-late-path-with-no-preview-or-database-writes', result: 'passed' });
  await pick(f.file); const original = await readFile(f.file); await panel().getByRole('button', { name: '选择导入文件并预览', exact: true }).click(); await panel().getByRole('heading', { name: '冻结预览 · 尚未提交', exact: true }).waitFor();
  assert.equal((await panel().getByRole('checkbox').count()), 2); await capture('importers-preview.png', panel().getByLabel('外部导入预览'));
  await panel().getByRole('checkbox', { name: '导入 检查重复提交', exact: true }).uncheck(); await panel().getByRole('button', { name: '导入选定资料', exact: true }).click(); await until(async () => (await call({ action: 'read' })).records.length === 1); await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled()));
  let v = await call({ action: 'read' }); assert.equal(v.records[0].kind, 'session'); assert.equal(v.batches[0].state.diagnostics.length, 1); assert.ok(original.equals(await readFile(f.file))); checks.push({ name: 'actual-Electron-worker-SQLite-file-partial-selection-and-per-item-error-report', result: 'passed' });
  await panel().getByRole('button', { name: '历史事项排查 · session', exact: true }).click(); await panel().getByLabel('历史会话参考', { exact: true }).waitFor(); await capture('importers-history-reference.png', panel().getByLabel('历史会话参考'));
  await panel().getByLabel('历史资料搜索', { exact: true }).fill('重复提交'); await panel().getByRole('button', { name: '搜索已导入资料', exact: true }).click(); await panel().getByRole('button', { name: '历史事项排查 · session', exact: true }).waitFor();
  await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled())); await tab('Agent 会话'); const agent = page.getByRole('region', { name: 'Agent 会话', exact: true }); await agent.getByLabel('Agent 任务描述', { exact: true }).fill('以历史会话为参考制定新任务'); await agent.getByRole('button', { name: '读取上下文资料目录', exact: true }).click();
  await agent.getByLabel('临时增加来源', { exact: true }).selectOption('document:' + v.records[0].ref.stableId); await agent.getByRole('button', { name: '检查并固定上下文', exact: true }).click(); await agent.getByText('historical-session-reference', { exact: false }).first().waitFor(); await page.screenshot({ path: resolve(evidence, 'importers-real-context.png') });
  const catalog = await page.evaluate(c => window.everyonecode.context(c), contextCommand(f.scope, { action: 'catalog' })); assert.equal(catalog.ok, true); assert.equal(catalog.value.snapshots[0].status, 'ready'); checks.push({ name: 'actual-visual-historical-reference-enters-new-task-context-without-model-or-original-process', result: 'passed' });
  await agent.getByLabel('Agent 任务描述', { exact: true }).fill(''); await tab('项目控制台'); await pick(f.file); await panel().getByRole('button', { name: '选择导入文件并预览', exact: true }).click(); await panel().getByRole('heading', { name: '冻结预览 · 尚未提交', exact: true }).waitFor(); await panel().getByRole('button', { name: '导入选定资料', exact: true }).click(); await until(async () => (await call({ action: 'read' })).records.length === 2); await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled()));
  v = await call({ action: 'read' }); assert.deepEqual(v.batches.at(-1).state.results.map(r => r.state).sort(), ['skipped', 'success']); await panel().getByRole('button', { name: '检查重复提交 · skill', exact: true }).click(); await panel().getByText('待检查 / 禁用', { exact: false }).waitFor(); await capture('importers-skill-disabled.png', panel().getByText('待检查 / 禁用', { exact: false })); checks.push({ name: 'exact-repeat-skips-session-and-keeps-new-skill-disabled-with-missing-resource', result: 'passed' });
  await app.close(); app = undefined; await launch(); v = await call({ action: 'read' }); assert.equal(v.records.length, 2); assert.equal(v.batches.length, 2); const batch = v.batches.at(-1); await panel().getByRole('button', { name: '撤销本批次 ' + batch.ref.stableId.slice(0, 8), exact: true }).click(); await until(async () => (await call({ action: 'read' })).records.length === 1); await capture('importers-undo.png', panel().getByRole('heading', { name: '本次导入报告与撤销', exact: true }));
  checks.push({ name: 'full-Electron-restart-retains-data-and-undo-only-current-batch', result: 'passed' });
  await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled())); await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); }); await panel().getByRole('button', { name: '选择导入文件并预览', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByRole('alert').innerText(), /选择已取消/); await capture('importers-cancel.png', panel().getByRole('alert'));
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.importers(${JSON.stringify(command)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: importCommand(f.scope, { action: 'read' }) }); assert.equal(foreign, true);
  await panel().getByLabel('历史资料搜索', { exact: true }).fill('故障时保留搜索文本'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('importers:execute')); await panel().getByRole('button', { name: '读取导入记录', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('历史资料搜索', { exact: true }).inputValue(), '故障时保留搜索文本'); await capture('importers-ipc-failure.png', panel().getByRole('alert')); checks.push({ name: 'native-picker-cancel-foreign-sender-rejection-and-real-IPC-outage-visible', result: 'passed' });
} catch (error) { console.error(error); process.exitCode = 1; checks.push({ name: 'unexpected-failure', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await writeFile(resolve(evidence, 'importers-smoke.json'), JSON.stringify({ at: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData: f.directory, originalSource: f.source, modelCalls: 0, externalToolVersionsVerified: [], checks }, null, 2)); }
