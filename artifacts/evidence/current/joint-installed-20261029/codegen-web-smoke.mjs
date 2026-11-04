import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir, cp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { _electron, chromium } from 'playwright';
import { LocalStore } from 'file:///F:/code/program/everyonecode/packages/storage/dist/index.js';
import { DesignEngine } from 'file:///F:/code/program/everyonecode/packages/design-engine/dist/index.js';
import { createStableId } from 'file:///F:/code/program/everyonecode/packages/domain/dist/index.js';
import { nodeFile, locateNode } from 'file:///F:/code/program/everyonecode/packages/codegen-web/dist/index.js';
import { webDesign } from 'file:///F:/code/program/everyonecode/tests/fixtures/web/design.mjs';
import { businessServer } from 'file:///F:/code/program/everyonecode/tests/fixtures/web/business-server.mjs';
import { root } from 'file:///F:/code/program/everyonecode/tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/current/codegen-web-ui'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T023-desktop-')); const userData = resolve(directory, 'profile'); const database = resolve(userData, 'storage/everyonecode.sqlite'); const checks = []; const backend = await businessServer();
let app; let page; let browser; let live; let scope; let source; let ids; let designId; let serveJob; const commands = [];
const designPanel = () => page.getByRole('region', { name: '跨端设计模型与历史' });
const panel = () => page.getByRole('region', { name: 'React Web 工程生成' });
const status = text => panel().getByRole('status', { name: 'Web 生成状态', exact: true }).filter({ hasText: text }).waitFor();
async function capture(name, locator = panel()) { await locator.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
function command(payload, currentScope = scope) { return { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'web.execute', ...currentScope, issuedAt: new Date().toISOString(), payload }; }
async function web(payload) { const result = await page.evaluate(command => window.everyonecode.web(command), command(payload)); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; }
async function launch() { await writeFile(resolve(evidence, 'installed-context.json'), JSON.stringify({ executable: "C:\\Users\\hdl\\EC44-Final-20261026\\installed\\EveryoneCode.exe", userData, directory, originalTest: "codegen-web-smoke", originalSha256: "fe1137253c91cc84ea114a5fe1e227c974cf6928801c4c327c64660695bce659", defaultUserProfileTouched: false, filePicker: 'test chooser only; not native installer/update acceptance' }, null, 2));
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: "C:\\Users\\hdl\\EC44-Final-20261026\\installed\\EveryoneCode.exe", args: [], cwd: "C:\\Users\\hdl\\EC44-Final-20261026\\installed", env, timeout: 120000 }); page = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.restore(); }); page.setDefaultTimeout(30000); await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 1000); });
}
async function until(predicate, timeout = 120000) { const start = Date.now(); while (Date.now() - start < timeout) { const value = await predicate(); if (value) return value; await new Promise(accept => setTimeout(accept, 150)); } throw new Error('Actual job condition timed out'); }
async function json() { return JSON.parse(await designPanel().getByLabel('设计 JSON', { exact: true }).inputValue()); }
async function save(value) { await designPanel().getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(value, null, 2)); await designPanel().getByRole('button', { name: '保存设计事务', exact: true }).click(); await designPanel().getByRole('status', { name: '设计事务状态', exact: true }).filter({ hasText: '设计事务已保存' }).waitFor(); }
async function operation(kind, port) {
  const label = { install: '准备安装 Web 依赖', build: '准备 Web 构建', serve: '准备 Web 运行' }[kind]; if (port) await panel().getByLabel('Web 运行端口', { exact: true }).fill(String(port));
  await panel().getByRole('button', { name: label, exact: true }).click(); await panel().getByRole('heading', { name: '审核 Web 执行计划', exact: true }).waitFor();
  commands.push(await panel().getByLabel('Web 实际执行计划', { exact: true }).innerText()); await capture('web-' + kind + '-plan.png', panel().getByLabel('Web 实际执行计划', { exact: true }));
  await panel().getByRole('button', { name: '授权执行 Web 任务', exact: true }).click(); await status('任务已提交');
  const view = await web({ action: 'read' }).catch(async () => {
    // The live process holds a source lease; its persisted scoped job is still readable through runtime IPC.
    const runtime = await page.evaluate(scope => window.everyonecode.runtime({ protocolVersion: { major: 1, minor: 0 }, commandId: crypto.randomUUID(), correlation: { requestId: crypto.randomUUID() }, name: 'runtime.execute', ...scope, issuedAt: new Date().toISOString(), payload: { action: 'list' } }), scope); return { runtime: runtime.value };
  });
  const job = view.runtime.jobs.filter(job => job.spec.name === 'React Web ' + kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; assert.ok(job);
  if (kind === 'serve') { await until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { return false; } }); serveJob = job.spec.jobId; return job; }
  const final = await until(async () => { const view = await web({ action: 'operation-status', jobId: job.spec.jobId }); const current = view.runtime.jobs.find(j => j.spec.jobId === job.spec.jobId); if (['completed', 'failed', 'cancelled', 'waiting'].includes(current.state)) return { current, view }; });
  await writeFile(resolve(evidence, 'generated-' + kind + '.json'), JSON.stringify(final, null, 2)); assert.equal(final.current.state, 'completed', JSON.stringify(final.view.runtime.events.filter(event => event.kind === 'log' || event.kind === 'error').map(event => event.payload))); assert.ok(final.current.steps.every(step => step.exitCode === 0));
  await panel().locator('[data-web-job="' + job.spec.jobId + '"]').getByRole('button', { name: '读取日志 React Web ' + kind, exact: true }).click(); await status('持久日志'); await capture('web-' + kind + '-result.png', panel().getByLabel('Web 构建运行日志', { exact: true })); return final.current;
}
try {
  await launch(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); const projectPanel = page.getByRole('region', { name: '项目管理与运行控制台' });
  await projectPanel.getByText('新建空项目目录', { exact: true }).click(); await projectPanel.getByLabel('项目名称', { exact: true }).fill('React 真实生成验收'); await projectPanel.getByLabel('新目录名称', { exact: true }).fill('generated-web');
  await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, directory);
  await projectPanel.getByRole('button', { name: '选择父目录并创建', exact: true }).click(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await projectPanel.getByRole('heading', { name: '当前项目：React 真实生成验收', exact: true }).waitFor();
  scope = (await page.evaluate(() => window.everyonecode.storage())).scope; source = resolve(directory, 'generated-web'); await writeFile(resolve(source, 'user-business.txt'), '用户原文件保留\r\n');
  await page.getByRole('tab', { name: '设计模型', exact: true }).click(); await designPanel().getByRole('button', { name: '读取设计目录', exact: true }).click(); await designPanel().getByLabel('设计名称', { exact: true }).fill('真实表单列表'); await designPanel().getByRole('button', { name: '新建设计', exact: true }).click(); await designPanel().getByRole('status', { name: '设计事务状态', exact: true }).filter({ hasText: '设计已创建' }).waitFor();
  const authored = webDesign((await json()).ref, backend.baseUrl); ids = authored.ids; designId = authored.design.ref.stableId; await save(authored.design);
  await panel().getByRole('button', { name: '预检 Web 生成差异', exact: true }).click(); await status('差异已准备'); await capture('web-source-diff.png');
  await panel().getByRole('button', { name: '应用 Web 源码', exact: true }).click(); await status('源码应用完成'); assert.equal(await readFile(resolve(source, 'user-business.txt'), 'utf8'), '用户原文件保留\r\n');
  const generatedDesign = await json(); assert.equal(generatedDesign.sources.length, authored.design.nodes.length); checks.push({ name: 'real-desktop-native-project-design-diff-apply-and-ast-mappings', result: 'passed', scope, source, sources: generatedDesign.sources });
  await operation('install'); await operation('build'); const artifacts = [];
  async function hashTree(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await hashTree(path); else artifacts.push({ path, sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
  await hashTree(resolve(source, 'dist')); checks.push({ name: 'ui-authorized-independent-frozen-install-typecheck-and-production-build', result: 'passed', artifacts });
  const socket = createServer(); await new Promise(accept => socket.listen(0, '127.0.0.1', accept)); const port = socket.address().port; await new Promise(accept => socket.close(accept)); await operation('serve', port);
  browser = await chromium.launch({ channel: 'msedge', headless: true }); live = await browser.newPage(); const browserErrors = []; live.on('pageerror', error => browserErrors.push(String(error)));
  await live.goto(`http://127.0.0.1:${port}/`); await live.getByRole('status').filter({ hasText: '读取事项：请求完成' }).waitFor(); if (ids.instanceA) await live.getByLabel('共享文字', { exact: true }).filter({ hasText: '列表共享标题' }).waitFor();
  const requestsBefore = backend.requests.length; await live.getByRole('button', { name: '提交按钮', exact: true }).click(); assert.equal(backend.records.length, 0); assert.equal(backend.requests.length, requestsBefore); // browser-native required validation
  await live.getByRole('textbox', { name: '事项标题', exact: true }).fill('真实服务事项'); await live.getByRole('button', { name: '提交按钮', exact: true }).click(); await live.getByRole('status').filter({ hasText: '创建事项：请求完成' }).waitFor(); assert.equal(backend.records[0].title, '真实服务事项'); assert.equal(await live.getByLabel('已创建标题', { exact: true }).innerText(), '真实服务事项');
  await live.getByRole('button', { name: '刷新列表', exact: true }).click(); await live.getByLabel('事项行标题', { exact: true }).filter({ hasText: '真实服务事项' }).waitFor();
  await live.screenshot({ path: resolve(evidence, 'generated-live-form-list.png') }); await live.getByRole('button', { name: '打开详情', exact: true }).click(); await live.getByText('详情页面正常运行', { exact: true }).waitFor(); assert.match(live.url(), /#\/detail$/); await live.getByRole('link', { name: '事项列表', exact: true }).click();
  checks.push({ name: 'actual-edge-form-required-state-real-post-list-binding-and-route', result: 'passed', records: structuredClone(backend.records) });
  backend.mode('denied'); await live.getByRole('button', { name: '刷新列表', exact: true }).click(); await live.getByRole('alert').filter({ hasText: '权限不足：403' }).waitFor(); await live.screenshot({ path: resolve(evidence, 'generated-permission-error.png') });
  backend.mode('failure'); await live.getByRole('button', { name: '重试 读取事项', exact: true }).click(); await live.getByRole('alert').filter({ hasText: '500' }).waitFor(); backend.mode('hang'); await live.getByRole('button', { name: '重试 读取事项', exact: true }).click(); await live.getByRole('button', { name: '取消 读取事项', exact: true }).click(); await live.getByRole('status').filter({ hasText: '已取消请求' }).waitFor();
  backend.mode('normal'); await live.getByRole('button', { name: '重试 读取事项', exact: true }).click(); await live.getByRole('status').filter({ hasText: '读取事项：请求完成' }).waitFor(); assert.equal(backend.records.length, 1); assert.equal(browserErrors.length, 0);
  checks.push({ name: 'actual-http-permission-error-server-failure-cancellation-retry', result: 'passed', browserErrors });
  await panel().getByRole('button', { name: '停止 React Web serve', exact: true }).click(); await until(async () => (await web({ action: 'operation-status', jobId: serveJob })).runtime.jobs.find(job => job.spec.jobId === serveJob).state === 'cancelled'); serveJob = undefined;
  const file = nodeFile(ids.submit); const old = await readFile(resolve(source, file), 'utf8'); const custom = '\n// 手写业务原样保留\nexport const manualBusiness = (amount: number) => amount * 2;\n'; await writeFile(resolve(source, file), old + custom);
  const changed = await json(); changed.nodes.find(node => node.id === ids.submit).props.text = '更新后的提交文字'; await save(changed); await panel().getByRole('button', { name: '预检 Web 生成差异', exact: true }).click(); await status('差异已准备'); assert.equal(await panel().locator('details').count(), 1); await capture('web-incremental-diff.png'); await panel().getByRole('button', { name: '应用 Web 源码', exact: true }).click(); await status('源码应用完成'); assert.equal(await readFile(resolve(source, file), 'utf8'), (old + custom).replace('创建事项', '更新后的提交文字')); await operation('build');
  artifacts.length = 0; await hashTree(resolve(source, 'dist')); await cp(resolve(source, 'dist'), resolve(evidence, 'generated-dist'), { recursive: true, force: true }); await writeFile(resolve(evidence, 'generated-artifacts.json'), JSON.stringify(artifacts, null, 2)); checks.push({ name: 'ui-single-button-incremental-write-preserves-manual-code-and-builds', result: 'passed', file });
  const actual = await readFile(resolve(source, file), 'utf8'); const located = locateNode(actual, file, ids.submit); const start = located.root.openingElement.end; const end = located.root.closingElement.getStart(located.source); const manual = actual.slice(0, start) + '{customButtonTitle()}' + actual.slice(end) + '\nfunction customButtonTitle() { return "复杂手工表达式优先"; }\n'; await writeFile(resolve(source, file), manual);
  const conflictDesign = await json(); conflictDesign.nodes.find(node => node.id === ids.submit).props.text = '禁止静默覆盖'; await save(conflictDesign); await panel().getByRole('button', { name: '预检 Web 生成差异', exact: true }).click(); await status('生成已阻止'); assert.match(await panel().innerText(), /SOURCE_CONFLICT/); assert.match(await panel().innerText(), new RegExp(ids.submit)); assert.equal(await readFile(resolve(source, file), 'utf8'), manual); await capture('web-node-source-conflict.png');
  checks.push({ name: 'ui-node-file-conflict-blocks-write-and-preserves-user-source', result: 'passed' });
  const rejected = await page.evaluate(command => window.everyonecode.web(command), command({ action: 'read' }, { ...scope, identityId: createStableId() })); assert.equal(rejected.ok, false);
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('web:execute')); await panel().getByRole('button', { name: '读取 Web 生成状态', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: /生成后台|No handler/ }).waitFor(); await capture('web-disconnected.png'); await app.close(); app = undefined;
  await launch(); await page.getByRole('tab', { name: '设计模型', exact: true }).click(); await designPanel().getByRole('button', { name: '读取设计目录', exact: true }).click(); await designPanel().getByRole('button', { name: /真实接口事项表单 · web/ }).click(); await panel().getByRole('button', { name: '读取 Web 生成状态', exact: true }).click(); await status('源码应用完成'); await capture('web-reopened-status.png'); assert.equal((await web({ action: 'read' })).state, 'completed');
  checks.push({ name: 'ipc-scope-rejection-disconnection-and-actual-restart-persistent-result', result: 'passed' });
  await writeFile(resolve(evidence, 'business-requests.json'), JSON.stringify(backend.requests, null, 2)); await writeFile(resolve(evidence, 'web-execution-plans.json'), JSON.stringify(commands, null, 2));
  const store = new LocalStore(database); try { assert.equal(new DesignEngine(store).read(scope, designId).state.design.ref.stableId, designId); } finally { store.close(); }
  await writeFile(resolve(evidence, 'codegen-web-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', source, database, browser: await browser.version(), checks }, null, 2)); console.log(JSON.stringify({ result: 'passed', checks: checks.length, source, evidence }));
} catch (error) {
  await writeFile(resolve(evidence, 'codegen-web-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'failed', checks, error: String(error), stack: error.stack, source }, null, 2)); if (page) await page.screenshot({ path: resolve(evidence, 'web-failure.png') }).catch(() => {}); console.error(error); process.exitCode = 1;
} finally {
  if (app && serveJob) await web({ action: 'stop-operation', jobId: serveJob }).catch(() => {}); await browser?.close(); await app?.close(); await backend.close();
}
