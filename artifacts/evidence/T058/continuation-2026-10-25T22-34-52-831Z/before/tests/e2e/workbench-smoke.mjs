import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root } from '../../tooling/process.mjs';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { runtimeCommand } from '../../packages/runtime/dist/service.js';
import { commandSchema } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T005'); await mkdir(evidence, { recursive: true });
const runtimeRoot = resolve(root, 'artifacts/runtime'); await mkdir(runtimeRoot, { recursive: true });
const userData = await mkdtemp(resolve(runtimeRoot, 'T005-desktop-')); const cwdA = await mkdtemp(resolve(runtimeRoot, 'T005-甲 中文-')); const cwdB = await mkdtemp(resolve(runtimeRoot, 'T005-乙 中文-'));
const secretPath = resolve(userData, 'private-sentinel.txt'); await writeFile(secretPath, 'test-sentinel-no-real-credential');
let app; let page; let second; const checks = []; const httpRequests = []; const stalledResponses = [];
const fixture = createServer((req, res) => {
  httpRequests.push({ method: req.method, url: req.url });
  if (req.url === '/stall') { stalledResponses.push(res); return; }
  if (req.url === '/api/count') { res.setHeader('content-type', 'application/json'); res.end('{"count":1}'); return; }
  res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(`<html lang="zh"><body><h1>真实隔离预览</h1><button id="run">调用本地接口</button><output id="count">未请求</output><script>document.getElementById('run').onclick=async()=>{document.getElementById('count').textContent=(await(await fetch('/api/count')).json()).count};</script></body></html>`);
});
await new Promise(accept => fixture.listen(0, '127.0.0.1', accept)); const address = `http://127.0.0.1:${fixture.address().port}`;
const storage = p => p.getByRole('region', { name: '本地资料与恢复' }); const tasks = p => p.getByRole('region', { name: '后台任务与进程' });
const detail = p => tasks(p).locator('[aria-label="选中任务详情"]');
function workbenchCommand(scope, payload) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'workbench.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload }); }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow();
  await page.getByRole('heading', { name: '开发环境', exact: true }).waitFor(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
}
async function loadStorage(p) { await p.getByRole('tab', { name: '资料', exact: true }).click(); await storage(p).getByRole('button', { name: '读取本地资料', exact: true }).click(); await storage(p).getByRole('status').filter({ hasText: '资料已读取' }).waitFor(); }
async function project(p, name) { await storage(p).getByLabel('新身份或项目名称').fill(name); await storage(p).getByRole('button', { name: '创建项目范围', exact: true }).click(); await storage(p).getByRole('status').filter({ hasText: '已创建三端项目资料范围' }).waitFor(); return (await p.evaluate(() => window.everyonecode.storage())).scope; }
async function initTasks(p, directory) {
  await tasks(p).getByRole('button', { name: '读取已保存任务', exact: true }).click(); await tasks(p).getByRole('status').filter({ hasText: '已读取持久任务' }).waitFor();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, directory);
  await tasks(p).getByRole('button', { name: '选择允许执行的目录', exact: true }).click();
  await tasks(p).getByRole('status').filter({ hasText: '执行草稿已修改' }).waitFor(); assert.equal(await tasks(p).getByLabel('工作目录', { exact: true }).inputValue(), directory);
}
async function job(p, argv) {
  await tasks(p).getByLabel('参数数组 JSON', { exact: true }).fill(JSON.stringify(argv)); await tasks(p).getByRole('button', { name: '检查执行命令', exact: true }).click();
  await tasks(p).getByRole('heading', { name: '待授权的执行计划' }).waitFor(); await tasks(p).getByRole('button', { name: '授权并执行', exact: true }).click();
}
async function closeNative(p, id) {
  const closed = p.waitForEvent('close'); await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).close(), id); await closed;
}
try {
  await launch(); await loadStorage(page);
  assert.match(await page.getByRole('complementary', { name: '对象导航' }).innerText(), /还没有项目/);
  const context = await page.getByRole('complementary', { name: '属性与实际上下文' }).innerText();
  assert.match(context, /Agent 会话标签展示实际提交的消息、文件来源哈希、工具结果和固定模型配置/);
  assert.match(context, /对象上下文检查器装配确认文档、适用记忆与关联资料，固定来源版本后发送；对象属性不代表已发送资料/);
  await page.getByRole('tab', { name: '代码视图', exact: true }).click(); assert.match(await page.locator('.primary-pane').innerText(), /源码目录尚未绑定/); await page.getByRole('tab', { name: '资料', exact: true }).click();
  const scopeA = await project(page, '工作台甲项目'); await storage(page).getByRole('button', { name: '新建记忆', exact: true }).click(); await storage(page).getByRole('status').filter({ hasText: '资料已创建' }).waitFor();
  await storage(page).getByLabel('资料正文', { exact: true }).fill('工作台甲的真实对象属性'); await storage(page).getByRole('status').filter({ hasText: '已自动保存到 SQLite' }).waitFor();
  const memoryA = (await page.evaluate(() => window.everyonecode.storage())).records.find(r => r.entity.ref.kind === 'memory').entity;
  await page.getByRole('tree', { name: '资料对象树' }).getByRole('button', { name: '新记忆', exact: true }).click();
  assert.match(await page.getByRole('complementary', { name: '属性与实际上下文' }).innerText(), new RegExp(memoryA.ref.stableId));
  await page.screenshot({ path: resolve(evidence, 'workbench-real-objects.png') });
  const scopeB = await project(page, '工作台乙项目');
  await page.getByLabel('搜索项目', { exact: true }).fill('甲'); assert.equal(await page.getByRole('tree', { name: '项目对象树' }).getByRole('button').count(), 1); await page.getByLabel('搜索项目', { exact: true }).fill('');
  await page.getByLabel('独立窗口项目', { exact: true }).selectOption(scopeA.projectId); const nextWindow = app.waitForEvent('window'); await page.getByRole('button', { name: '打开项目窗口', exact: true }).click(); second = await nextWindow;
  await second.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); await loadStorage(second);
  assert.deepEqual((await page.evaluate(() => window.everyonecode.storage())).scope, scopeB); assert.deepEqual((await second.evaluate(() => window.everyonecode.storage())).scope, scopeA);
  const cross = await page.evaluate(c => window.everyonecode.storage(c), storageCommand(scopeA, { action: 'status' })); assert.equal(cross.ok, false); assert.equal(cross.error.code, 'CONFLICT');
  const wrongWindowScope = await page.evaluate(c => window.everyonecode.workbench(c), workbenchCommand(scopeA, { action: 'read' })); assert.equal(wrongWindowScope.ok, false); assert.equal(wrongWindowScope.error.code, 'CONFLICT');
  await page.getByRole('button', { name: '打开项目窗口', exact: true }).click(); assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2);
  await page.screenshot({ path: resolve(evidence, 'workbench-two-projects-b.png') }); await second.screenshot({ path: resolve(evidence, 'workbench-two-projects-a.png') });
  checks.push({ name: 'real-object-tree-properties-search-and-independent-project-windows', result: 'passed', scopeA, scopeB, memoryRef: memoryA.ref, crossScopeCode: cross.error.code, screenshots: ['workbench-real-objects.png', 'workbench-two-projects-a.png', 'workbench-two-projects-b.png'] });

  await initTasks(second, cwdA); await initTasks(page, cwdB);
  await tasks(page).getByLabel('工作目录', { exact: true }).fill(cwdA); await tasks(page).getByRole('button', { name: '检查执行命令', exact: true }).click(); await tasks(page).getByRole('alert').waitFor(); assert.equal((await page.evaluate(c => window.everyonecode.runtime(c), runtimeCommand(scopeB, { action: 'list' }))).value.jobs.length, 0);
  await tasks(page).getByLabel('工作目录', { exact: true }).fill(cwdB);
  const pidPath = resolve(cwdA, 'ui-cancel-pid.json');
  await job(second, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(pidPath)},JSON.stringify(process.pid)); console.log('甲窗口实时日志'); setInterval(()=>{},1000)`]);
  await tasks(second).getByLabel('任务事件与日志').filter({ hasText: '甲窗口实时日志' }).waitFor({ timeout: 25000 }); const pid = JSON.parse(await readFile(pidPath, 'utf8'));
  await job(page, ['-e', "console.log('乙窗口真实成功'); setTimeout(()=>{},500)"]);
  await detail(page).getByRole('heading', { name: /已完成/ }).waitFor({ timeout: 25000 }); await tasks(page).getByRole('button', { name: '读取最后日志', exact: true }).click();
  await tasks(page).getByLabel('任务事件与日志').filter({ hasText: '乙窗口真实成功' }).waitFor(); assert.ok(!(await tasks(page).getByLabel('任务事件与日志').innerText()).includes('甲窗口实时日志'));
  assert.ok(!(await tasks(second).getByLabel('任务事件与日志').innerText()).includes('乙窗口真实成功'));
  await tasks(second).getByRole('button', { name: '取消任务', exact: true }).click(); await detail(second).getByRole('heading', { name: /已取消/ }).waitFor({ timeout: 15000 }); assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await second.screenshot({ path: resolve(evidence, 'workbench-live-cancel.png') });
  await job(page, ['-e', "console.error('工作台非零失败'); process.exit(11)"]); await detail(page).getByRole('heading', { name: /失败/ }).waitFor({ timeout: 25000 }); await tasks(page).getByRole('button', { name: '读取最后日志', exact: true }).click(); await tasks(page).getByLabel('任务事件与日志').filter({ hasText: '工作台非零失败' }).waitFor(); assert.match(await detail(page).innerText(), /退出码 11/);
  checks.push({ name: 'two-real-project-runners-live-logs-no-cross-events-root-isolation-cancel-and-failure', result: 'passed', cancelledPid: pid, picker: 'Native picker return boundary supplied isolated real directories; no manual native dialog evidence', screenshot: 'workbench-live-cancel.png' });

  await page.getByRole('tab', { name: '项目预览', exact: true }).click(); const preview = page.getByRole('region', { name: '隔离项目预览' });
  await page.evaluate(() => localStorage.setItem('private-product-marker', 'product-storage-only'));
  await app.evaluate(async ({ session }, address) => { await session.defaultSession.cookies.set({ url: address, name: 'private_product_marker', value: 'product-cookie-only' }); }, address);
  await preview.getByLabel('本地开发地址', { exact: true }).fill(address); await preview.getByRole('button', { name: '打开本地预览', exact: true }).click(); await preview.getByRole('status').filter({ hasText: '本地预览已连接' }).waitFor();
  const previewProof = await app.evaluate(async ({ webContents, session }, { address, secret }) => {
    const target = webContents.getAllWebContents().find(w => w.getURL() === address + '/'); if (!target) throw new Error('Actual preview webContents missing');
    const p = target.getLastWebPreferences();
    const probes = await target.executeJavaScript(`(async()=>{const denied=async url=>{try{await fetch(url);return false}catch{return true}};document.getElementById('run').click();while(document.getElementById('count').textContent==='未请求')await new Promise(r=>setTimeout(r,20));return {bridge:typeof window.everyonecode,require:typeof window.require,process:typeof window.process,productStorage:localStorage.getItem('private-product-marker'),cookies:document.cookie,fileDenied:await denied(${JSON.stringify('file:///' + secret.replaceAll('\\', '/'))}),productProtocolDenied:await denied('everyonecode://app/index.html'),popupDenied:window.open('everyonecode://app/index.html')===null,count:document.getElementById('count').textContent}})()`);
    return { probes, preferences: { nodeIntegration: p.nodeIntegration, contextIsolation: p.contextIsolation, sandbox: p.sandbox, webSecurity: p.webSecurity, preload: p.preload ?? null }, sessionIsProduct: target.session === session.defaultSession };
  }, { address, secret: secretPath });
  assert.deepEqual(previewProof.probes, { bridge: 'undefined', require: 'undefined', process: 'undefined', productStorage: null, cookies: '', fileDenied: true, productProtocolDenied: true, popupDenied: true, count: '1' });
  assert.deepEqual(previewProof.preferences, { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, preload: null }); assert.equal(previewProof.sessionIsProduct, false); assert.ok(httpRequests.some(r => r.url === '/api/count'));
  await preview.getByRole('status').filter({ hasText: '本地预览已连接' }).waitFor();
  const actualPreview = await app.evaluate(async ({ webContents }, address) => (await webContents.getAllWebContents().find(w => w.getURL() === address + '/').capturePage()).toPNG().toString('base64'), address);
  await writeFile(resolve(evidence, 'preview-content.png'), Buffer.from(actualPreview, 'base64'));
  const windowId = (await page.evaluate(c => window.everyonecode.workbench(c), workbenchCommand(scopeB, { action: 'read' }))).value.windowId;
  const capture = await app.evaluate(async ({ BrowserWindow }, id) => (await BrowserWindow.fromId(id).capturePage()).toPNG().toString('base64'), windowId); await writeFile(resolve(evidence, 'preview-isolated.png'), Buffer.from(capture, 'base64'));
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  let visibility;
  for (let attempt = 0; attempt < 30; attempt++) {
    visibility = await app.evaluate(({ BrowserWindow }, { id, address }) => { const view = BrowserWindow.fromId(id).contentView.children.find(v => v.webContents?.getURL() === address + '/'); return { exists: Boolean(view), visible: view?.getVisible() }; }, { id: windowId, address });
    if (visibility.visible === false) break; await new Promise(accept => setTimeout(accept, 100));
  }
  assert.deepEqual(visibility, { exists: true, visible: false });
  const foreign = await app.evaluate(async ({ BrowserWindow }, preload) => {
    const other = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    try { await other.loadURL('everyonecode://app/index.html'); return await other.webContents.executeJavaScript("window.everyonecode.health().then(()=>false,e=>String(e).includes('Rejected IPC sender'))"); } finally { other.destroy(); }
  }, resolve(root, 'apps/desktop/dist/node/preload.cjs')); assert.equal(foreign, true);
  await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  await app.evaluate(({ webContents }, address) => webContents.getAllWebContents().find(w => w.getURL() === address + '/').forcefullyCrashRenderer(), address);
  await preview.getByRole('alert').filter({ hasText: '预览进程已中断' }).waitFor();
  await preview.getByRole('button', { name: '关闭预览', exact: true }).click(); await preview.getByRole('status').filter({ hasText: '预览已关闭' }).waitFor();
  await preview.getByLabel('本地开发地址').fill(address + '/stall'); await preview.getByRole('button', { name: '打开本地预览', exact: true }).click(); await preview.getByRole('status').filter({ hasText: '正在连接本地开发服务' }).waitFor();
  await preview.getByRole('button', { name: '关闭预览', exact: true }).click(); await preview.getByRole('status').filter({ hasText: '预览已关闭' }).waitFor();
  for (const response of stalledResponses.splice(0)) response.end('late response after cancellation');
  await preview.getByRole('status').filter({ hasText: '预览已关闭' }).waitFor();
  await preview.getByLabel('本地开发地址').fill(address);
  await new Promise(accept => fixture.close(accept)); await preview.getByRole('button', { name: '打开本地预览', exact: true }).click(); await preview.getByRole('alert').waitFor(); assert.match(await preview.getByRole('alert').innerText(), /启动|服务|端口/); await page.screenshot({ path: resolve(evidence, 'preview-service-failure.png') });
  await preview.getByLabel('本地开发地址', { exact: true }).fill('file:///' + secretPath.replaceAll('\\', '/')); await preview.getByRole('button', { name: '打开本地预览', exact: true }).click(); await preview.getByRole('alert').filter({ hasText: '地址不支持' }).waitFor();
  checks.push({ name: 'actual-untrusted-webcontentsview-loopback-api-isolation-private-sentinel-blocks-product-protocol-and-foreign-ipc', result: 'passed', previewProof, foreignSenderRejected: foreign, hiddenViewVerified: visibility, actualRendererCrash: true, stalledLoadCancelled: true, httpRequests, screenshots: ['preview-content.png', 'preview-isolated.png', 'preview-service-failure.png'] });

  await second.getByLabel('中部分屏', { exact: true }).check(); await second.getByLabel('分屏标签', { exact: true }).selectOption('契约检查');
  await second.getByText('区域尺寸', { exact: true }).click(); await second.getByLabel('对象树宽度', { exact: true }).press('End'); await second.getByLabel('任务区高度', { exact: true }).press('End'); await second.getByRole('status').filter({ hasText: '窗口布局已保存' }).waitFor();
  await second.getByRole('tab', { name: '代码视图', exact: true }).click(); await second.getByRole('status').filter({ hasText: '窗口布局已保存' }).waitFor();
  const savedWindowA = (await second.evaluate(c => window.everyonecode.workbench(c), workbenchCommand(scopeA, { action: 'read' }))).value; const savedA = savedWindowA.layout;
  const rejectedLayout = await second.evaluate(c => window.everyonecode.workbench(c), workbenchCommand(scopeA, { action: 'save-layout', layout: { ...savedA, treeWidth: 10000 } })); assert.equal(rejectedLayout.ok, false);
  const nativeBounds = await app.evaluate(({ BrowserWindow }, id) => { const window = BrowserWindow.fromId(id); window.setBounds({ x: 120, y: 160, width: 1350, height: 940 }); return window.getNormalBounds(); }, savedWindowA.windowId);
  await second.screenshot({ path: resolve(evidence, 'layout-split-saved.png') }); await closeNative(second, savedWindowA.windowId); second = undefined;
  const reopenedWindow = app.waitForEvent('window'); await page.getByRole('button', { name: '打开项目窗口', exact: true }).click(); second = await reopenedWindow;
  await second.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); assert.equal(await second.getByLabel('中部分屏').isChecked(), true); assert.equal(await second.getByLabel('对象树宽度').inputValue(), '330'); assert.equal(await second.getByLabel('任务区高度').inputValue(), '460');
  assert.equal(await second.getByRole('tab', { name: '代码视图' }).getAttribute('aria-selected'), 'true');
  assert.deepEqual((await second.evaluate(c => window.everyonecode.workbench(c), workbenchCommand(scopeA, { action: 'read' }))).value.layout, savedA);
  const reopenedState = (await second.evaluate(c => window.everyonecode.workbench(c), workbenchCommand(scopeA, { action: 'read' }))).value;
  assert.deepEqual(await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).getNormalBounds(), reopenedState.windowId), nativeBounds);
  await second.getByLabel('任务终端区域').uncheck(); await second.getByRole('status').filter({ hasText: '窗口布局已保存' }).waitFor(); assert.match(await second.locator('.workbench-hidden-next').innerText(), /取消|恢复/);
  await second.getByRole('button', { name: '关闭代码视图标签', exact: true }).click(); await second.getByRole('status').filter({ hasText: '窗口布局已保存' }).waitFor(); await second.getByLabel('打开工作台标签').selectOption('代码视图'); await second.getByRole('status').filter({ hasText: '窗口布局已保存' }).waitFor();
  await closeNative(second, reopenedState.windowId); second = undefined; await closeNative(page, windowId); page = undefined; await app.close(); app = undefined;
  await launch(); const restarted = await page.evaluate(() => window.everyonecode.storage()); assert.deepEqual(restarted.scope, scopeB);
  const savedFile = JSON.parse(await readFile(resolve(userData, 'workbench/windows.json'), 'utf8')); assert.equal(savedFile.entries.length, 3); // identity-level + two real projects
  checks.push({ name: 'per-project-layout-tabs-split-sizes-hidden-terminal-native-close-reopen-and-client-restart', result: 'passed', savedA, nativeBounds, invalidLayoutRejected: true, persistedPreferences: savedFile, screenshot: 'layout-split-saved.png' });
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('workbench:execute')); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.locator('.workbench-status').getByRole('alert').waitFor(); await page.screenshot({ path: resolve(evidence, 'workbench-disconnected.png') });
  checks.push({ name: 'actual-workbench-ipc-outage-retains-current-layout-and-provides-recovery', result: 'passed', screenshot: 'workbench-disconnected.png' });
  console.log('T005 native workbench, project windows, live jobs, isolation, layout recovery and failure states passed.');
} catch (error) { await page?.screenshot({ path: resolve(evidence, 'workbench-failure.png') }).catch(() => {}); console.error(error); process.exitCode = 1; }
finally { await app?.close(); fixture.close(); await writeFile(resolve(evidence, 'workbench-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, userData, cwdA, cwdB }, null, 2) + '\n'); }
