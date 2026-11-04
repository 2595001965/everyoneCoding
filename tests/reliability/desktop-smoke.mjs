import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cpus, totalmem, release } from 'node:os';
import { _electron } from 'playwright';
import { root, stop } from '../../tooling/process.mjs';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { editDesign } from '../../packages/design-engine/dist/editor.js';
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T044/desktop'); await mkdir(out, { recursive: true });
const data = process.env.T044_TEST_USER_DATA ?? await mkdtemp(resolve(root, 'artifacts/runtime/T044-desktop-'));
const db = resolve(data, 'storage/everyonecode.sqlite'); const store = new LocalStore(db);
const identity = store.createIdentity('可靠性身份'), project = store.createProject(identity.ref.stableId, '保留项目'), scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
const memory = new MemoryCenter(store).execute(scope, { action: 'create', category: 'project', name: '保留记忆', body: '强杀后仍保存的记忆', objects: [] }).current.memory;
const engine = new DesignEngine(store); let design = engine.create(scope, '选择性能设计', 'web').design;
design = editDesign(design, { action: 'insert', preset: 'button', parentId: design.nodes[0].id }).design;
engine.commit(scope, design.ref.stableId, 1, design); store.snapshot(scope, '最后完整资料快照'); store.close();
let app, page; const checks = [], metrics = {}, nativeLogs = [];
const env = { ...process.env, EVERYONECODE_USER_DATA: data, EVERYONECODE_AUTOMATED: '1', T044_SECRET_SENTINEL: 'do-not-export-environment' }; delete env.ELECTRON_RUN_AS_NODE;
async function launch() {
  app = await _electron.launch(process.env.T044_EXECUTABLE ? { executablePath: process.env.T044_EXECUTABLE, args: [], env, cwd: root } : { args: ['apps/desktop'], cwd: root, env });
  app.process().stdout.on('data', b => nativeLogs.push(String(b))); app.process().stderr.on('data', b => nativeLogs.push(String(b)));
  page = await app.firstWindow(); page.setDefaultTimeout(20000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1540, 1080); w.showInactive(); });
}
async function tab(name) {
  const t = page.getByRole('tab', { name, exact: true });
  if (!await t.count()) await page.getByLabel('打开工作台标签', { exact: true }).selectOption(name);
  for (let i = 0; i < 100; i++) { await t.dispatchEvent('click'); if (await t.getAttribute('aria-selected') === 'true') return; await new Promise(r => setTimeout(r, 100)); }
  throw Error('Initial background work did not release tab navigation');
}
async function chooseScope() { await page.evaluate(async ({ scope }) => {
  const old = await window.everyonecode.storage(); const id = crypto.randomUUID();
  return window.everyonecode.storage({ protocolVersion: { major: 1, minor: 0 }, name: 'storage.execute', commandId: id, correlation: { requestId: crypto.randomUUID() }, ...old.scope, issuedAt: new Date().toISOString(), payload: { action: 'select-scope', scope } });
}, { scope }); await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); }
try {
  await launch(); await chooseScope(); await tab('运行诊断');
  console.log('release direct status', JSON.stringify(await page.evaluate(() => window.everyonecode.release({ action: 'status' }))));
  const p = () => page.getByRole('region', { name: '客户端更新与恢复' });
  await p().getByRole('button', { name: '读取更新与恢复状态' }).dispatchEvent('click'); await p().getByRole('status').filter({ hasText: '已读取当前版本' }).waitFor();
  assert.equal((await page.evaluate(() => window.everyonecode.release({ action: 'status' }))).interrupted, false);
  assert.equal(await page.evaluate(() => window.everyonecode.release({ action: 'run', path: 'untrusted' }).then(() => false, () => true)), true);
  const foreign = await app.evaluate(async ({ BrowserWindow }) => { const w = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } }); try { await w.loadURL('about:blank'); return await w.webContents.executeJavaScript("require('electron').ipcRenderer.invoke('release:execute',{action:'status'}).then(()=>false,()=>true)"); } finally { w.destroy(); } }); assert.equal(foreign, true);
  await page.screenshot({ path: resolve(out, 'release-status.png') }); checks.push('real-status-schema-and-foreign-sender-rejection');
  const path = resolve(out, 'diagnostics.json');
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, path);
  await p().getByRole('button', { name: '导出脱敏诊断' }).dispatchEvent('click'); await p().getByRole('status').filter({ hasText: '脱敏诊断已保存' }).waitFor();
  const diagnostic = await readFile(path, 'utf8'); assert.equal(diagnostic.includes('do-not-export-environment'), false); assert.equal(diagnostic.includes(memory.body), false); checks.push('real-native-dialog-return-boundary-diagnostic-export');
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); });
  await p().getByRole('button', { name: '选择本地更新清单' }).dispatchEvent('click'); await p().getByRole('status').filter({ hasText: '已取消选择' }).waitFor();
  const invalid = resolve(out, 'invalid-update.json'); await writeFile(invalid, '{"schemaVersion":999}');
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, invalid);
  await p().getByRole('button', { name: '选择本地更新清单' }).dispatchEvent('click'); await p().getByRole('alert').waitFor(); await page.screenshot({ path: resolve(out, 'update-invalid.png') }); checks.push('cancel-and-invalid-update-preserve-current-install');
  // Measure renderer event dispatch through two animation frames, including
  // React feedback and a frame opportunity, excluding Playwright transport time.
  await tab('资料'); await tab('运行诊断');
  metrics.commonInteractionMs = await page.evaluate(async () => { const values = []; for (let i = 0; i < 40; i++) { const buttons = [...document.querySelectorAll('[role=tab]')]; const b = buttons.find(b => b.textContent === (i % 2 ? '运行诊断' : '资料')); const start = performance.now(); b.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); if (b.getAttribute('aria-selected') !== 'true') throw Error('No tab feedback'); values.push(performance.now() - start); } return values; });
  await tab('设计模型'); const designPanel = page.getByRole('region', { name: '跨端设计模型与历史' });
  await designPanel.getByRole('button', { name: '读取设计目录', exact: true }).dispatchEvent('click'); await designPanel.getByRole('status').filter({ hasText: '设计目录已读取' }).waitFor();
  // The seeded design is the only design and is opened through its real UI.
  const open = designPanel.getByRole('button', { name: /^选择性能设计 · web/ });
  if (await open.count()) await open.dispatchEvent('click');
  const designer = page.getByRole('region', { name: 'Web / Android 拖拽设计器', exact: true }); await designer.waitFor();
  metrics.elementSelectionMs = await page.evaluate(async () => { const buttons = [...document.querySelectorAll('button[aria-label^="结构选择 "]')]; if (buttons.length < 2) throw Error('Missing real design elements'); const values = []; for (let i = 0; i < 40; i++) { const b = buttons[i % 2], start = performance.now(); b.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); if (b.getAttribute('aria-pressed') !== 'true') throw Error('No selected feedback'); values.push(performance.now() - start); } return values; });
  metrics.processes = await app.evaluate(({ app }) => app.getAppMetrics()); await page.screenshot({ path: resolve(out, 'selection-benchmark.png') });
  checks.push('measured-real-workbench-and-design-element-feedback');
  const nativePid = await app.evaluate(() => process.pid);
  const nativePids = await app.evaluate(({ app }) => app.getAppMetrics().map(p => p.pid));
  await stop(app.process()); app = undefined;
  // taskkill can return before every native child has released the profile's
  // cache/shared-memory handles. Wait for the observed browser, GPU, utility
  // and renderer processes, rather than only the wrapper or browser PID.
  const deadline = Date.now() + 10000;
  for (;;) {
    const alive = [nativePid, ...nativePids].filter(pid => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } });
    if (!alive.length) break;
    if (Date.now() > deadline) throw Error('Killed native Electron process tree did not exit: ' + alive.join(','));
    await new Promise(r => setTimeout(r, 50));
  }
  await launch(); await tab('运行诊断'); const recovered = await page.evaluate(() => window.everyonecode.release({ action: 'status' })); assert.equal(recovered.interrupted, true);
  const readScope = await page.evaluate(() => window.everyonecode.storage()); assert.equal(readScope.scope.projectId, scope.projectId);
  const verify = new LocalStore(db); try { assert.equal(verify.get(scope, { kind: 'memory', stableId: memory.ref.stableId }).entity.body, memory.body); assert.equal(verify.snapshots(scope).length, 1); } finally { verify.close(); }
  await p().getByRole('button', { name: '读取更新与恢复状态' }).dispatchEvent('click'); await p().getByText('检测到中断；已读取最后提交状态，请核对未完成任务').waitFor(); await page.screenshot({ path: resolve(out, 'strong-kill-recovery.png') }); checks.push('actual-electron-process-tree-kill-reopen-project-memory-snapshot');
  await app.close(); app = undefined; assert.equal(JSON.parse(await readFile(resolve(data, 'release/session.json'))).clean, true);
  const percentile = values => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1];
  metrics.commonP95Ms = percentile(metrics.commonInteractionMs); metrics.selectionP95Ms = percentile(metrics.elementSelectionMs);
  const results = { result: 'passed', data, checks, metrics, hardware: { cpu: cpus()[0].model, logicalCpus: cpus().length, totalMemoryBytes: totalmem(), os: release(), arch: process.arch }, method: '40 alternating tab selections and 40 design-tree element selections; event dispatch to 2nd requestAnimationFrame; one small supported design in the actual Electron renderer; not real Web preview DOM/mobile selection latency', thresholds: { commonP95Ms: 200, selectionP95Ms: 100 }, thresholdResult: metrics.commonP95Ms <= 200 && metrics.selectionP95Ms <= 100 ? 'passed' : 'failed' };
  await writeFile(resolve(out, 'desktop-reliability.json'), JSON.stringify(results, null, 2)); assert.equal(results.thresholdResult, 'passed'); console.log(JSON.stringify(results));
} catch (e) { if (page && !page.isClosed()) { await writeFile(resolve(out, 'failure-ui.txt'), await page.locator('body').innerText()); await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {}); } throw e; }
finally { await app?.close().catch(() => {}); await writeFile(resolve(out, 'native-desktop.log'), nativeLogs.join('')); }
