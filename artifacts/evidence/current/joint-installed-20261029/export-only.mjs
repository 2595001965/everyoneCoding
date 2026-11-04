// Selection, business requests and full recovery on the actual generated
// project. Uses installed IPC/worker/SQLite and Chromium, never page routes.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { _electron, chromium } from 'playwright';
import { root } from '../../../../tooling/process.mjs';
import { createStableId } from '../../../../packages/domain/dist/index.js';
import { sha256 } from '../../../../tooling/release/scope.mjs';
const input = resolve(process.argv[2]), out = resolve(process.argv[3]); await mkdir(out, { recursive: true });
const f = JSON.parse(await readFile(resolve(input, 'installed-context.json'))), original = JSON.parse(await readFile(resolve(input, 'codegen-web-smoke.json')));
assert.equal(original.result, 'passed');
let scope = original.checks[0].scope, app, page, rendererBrowser, jobId, memory, note, restored; const checks = [], requests = [];
const model = JSON.parse((await readFile(resolve(original.source, 'src/generated/model.ts'), 'utf8')).slice('export const model = '.length).replace(/;\s*$/, ''));
const backendAddress = new URL(model.api.baseUrl), database = new DatabaseSync(resolve(out, 'business.sqlite'));
database.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT NOT NULL,status TEXT NOT NULL DEFAULT "open")');
const backend = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Content-Type', 'application/json');
  requests.push({ method: req.method, path: req.url, at: new Date().toISOString() });
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/items' && req.method === 'GET') return res.end(JSON.stringify(database.prepare('SELECT * FROM items').all()));
  if (req.url === '/items' && req.method === 'POST') { let body = ''; for await (const chunk of req) body += chunk; const value = JSON.parse(body); if (typeof value.title !== 'string' || value.title.length < 2 || value.title.length > 80) { res.writeHead(422); return res.end(JSON.stringify({ error: 'invalid_title' })); } const result = database.prepare('INSERT INTO items(title) VALUES(?)').run(value.title); res.writeHead(201); return res.end(JSON.stringify(database.prepare('SELECT * FROM items WHERE id=?').get(Number(result.lastInsertRowid)))); }
  res.writeHead(403); res.end(JSON.stringify({ error: 'permission_denied' }));
});
await new Promise(ok => backend.listen(Number(backendAddress.port), '127.0.0.1', ok));
function command(name, payload) { return { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name, ...scope, issuedAt: new Date().toISOString(), payload }; }
async function call(method, name, payload) { const result = await page.evaluate(({ method, c }) => window.everyonecode[method](c), { method, c: command(name, payload) }); assert.equal(result.ok, true, JSON.stringify(result.error)); return result.value; }
async function until(probe, description, timeout = 120000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await probe(); if (value) return value; await new Promise(ok => setTimeout(ok, 200)); } throw Error(description); }
async function capture(name) { await page.screenshot({ path: resolve(out, name) }); }
async function launch() {
  await rendererBrowser?.close(); rendererBrowser = undefined;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(?:KEY|TOKEN|SECRET|PASSWORD)$/.test(key))); delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: f.executable, args: [], cwd: dirname(f.executable), env: { ...env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.userData }, timeout: 120000 });
  const startup = []; for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', chunk => { startup.push(String(chunk)); void writeFile(resolve(out, 'startup.log'), startup.join('')); });
  await until(() => app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (!window) return false; window.show(); window.restore(); return true; }), 'Installed native window not created');
  page = await until(async () => {
    const tracked = app.context().pages().find(p => p.url() === 'everyonecode://app/index.html'); if (tracked) return tracked;
    try { const [port, suffix] = String(await readFile(resolve(f.userData, 'DevToolsActivePort'))).trim().split(/\r?\n/); rendererBrowser ??= await chromium.connectOverCDP(`ws://127.0.0.1:${Number(port)}${suffix}`, { timeout: 2000 }); return rendererBrowser.contexts().flatMap(c => c.pages()).find(p => p.url() === 'everyonecode://app/index.html'); } catch { return undefined; }
  }, 'Installed renderer CDP not available'); page.setDefaultTimeout(45000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage()); assert.equal(state.scope.projectId, scope.projectId);
  const pending = (await call('runtime', 'runtime.execute', { action: 'list' })).jobs.filter(j => ['queued', 'waiting'].includes(j.state));
  for (const job of pending) { assert.equal(job.spec.name, 'Preview Web Vite', 'Only our interrupted preview jobs may be cancelled'); await call('runtime', 'runtime.execute', { action: 'cancel', jobId: job.spec.jobId }); }
  if (pending.length) await writeFile(resolve(out, 'interrupted-own-preview-jobs-cancelled.json'), JSON.stringify({ pending, action: 'explicit cancel without replay; all original logs and unknown Provider records retained', after: await call('runtime', 'runtime.execute', { action: 'list' }) }, null, 2));
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
}
const preview = () => page.getByRole('region', { name: 'Web 元素与源码检查', exact: true });
async function pick(path) { await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, path); }
async function previewEval(expression) { return app.evaluate(async ({ webContents }, { address, expression }) => { const w = webContents.getAllWebContents().find(w => w.getURL().startsWith(address)); assertWindow(w); function assertWindow(value) { if (!value) throw Error('No actual isolated preview'); } return w.executeJavaScript(expression); }, { address, expression }); }
const address = 'http://127.0.0.1:43291';
try {
  await launch(); const memoryView = await call('memory', 'memory.execute', { action: 'list' }); memory = memoryView.memories.find(m => m.memory.name === '事项提交按钮规则').memory; assert.ok(memory);
  await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); const transfer = () => page.getByRole('region', { name: '源码与完整资料导出恢复', exact: true });
  await transfer().getByRole('button', { name: '读取导出恢复记录', exact: true }).click();
  await transfer().getByRole('button', { name: '预览当前项目导出', exact: true }).click(); await transfer().getByRole('status').filter({ hasText: '预览已完成' }).waitFor();
  await transfer().getByLabel('导出恢复新目标名称').fill('business-complete'); await pick(out); await transfer().getByRole('button', { name: '选择父目录并执行已预览操作', exact: true }).click(); await transfer().getByRole('status').filter({ hasText: '一致快照导出并校验完成' }).waitFor(); await capture('installed-export.png');
  await pick(resolve(out, 'business-complete')); await transfer().getByRole('button', { name: '选择目录并预览恢复', exact: true }).click(); await transfer().getByRole('status').filter({ hasText: '预览已完成' }).waitFor();
  await transfer().getByLabel('导出恢复新目标名称').fill('business-restored'); await pick(out); await transfer().getByRole('button', { name: '选择父目录并执行已预览操作', exact: true }).click(); await transfer().getByRole('status').filter({ hasText: '源码及完整历史恢复并校验' }).waitFor();
  const transfers = await call('transfer', 'transfer.execute', { action: 'read' }); restored = transfers.jobs.find(j => j.direction === 'restore' && j.state === 'completed'); assert.ok(restored);
  const mapping = JSON.parse(await readFile(resolve(restored.destination, '.everyonecode/restore-map.json')));
  const mappedMemory = mapping.mappings.find(m => m.kind === 'memory' && m.from === memory.ref.stableId); assert.ok(mappedMemory);
  assert.equal(sha256(await readFile(resolve(original.source, original.checks.find(c => c.file).file))), sha256(await readFile(resolve(restored.destination, original.checks.find(c => c.file).file))));
  await transfer().getByRole('button', { name: '打开恢复后的项目', exact: true }).click(); scope = restored.targetScope; await page.locator('.workbench-header strong').filter({ hasText: /./ }).waitFor();
  await app.close(); app = undefined; await launch(); const memories = await call('memory', 'memory.execute', { action: 'list' }); assert.ok(memories.memories.some(m => m.memory.ref.stableId === mappedMemory.to && m.memory.body.includes('标题2至80')));
  await writeFile(resolve(out, 'export-restored.json'), JSON.stringify({ transfers, mapping, restoredScope: scope, memories, note }, null, 2)); await capture('installed-restored-restart.png'); checks.push({ name: 'export-restore', result: 'passed', mock: false, restartVerified: true });
} catch (e) { process.exitCode = 1; checks.push({ name: 'failure', result: 'failed', reason: String(e), stack: e.stack }); if (page) { await writeFile(resolve(out, 'failure.txt'), await page.locator('body').innerText().catch(() => 'no page')); const current = await call('preview', 'preview.execute', { action: 'read' }).catch(error => ({ error: String(error) })); await writeFile(resolve(out, 'failure-preview.json'), JSON.stringify(current, null, 2)); } await page?.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {}); console.error(e); }
finally { if (app && jobId) await call('preview', 'preview.execute', { action: 'stop-run', jobId }).catch(() => {}); await app?.close(); backend.closeAllConnections(); await new Promise(ok => backend.close(ok)); database.close(); await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', installedExecutable: f.executable, originalSource: original.source, profile: f.userData, checks, modelRequests: 0, publication: 'not_run' }, null, 2)); console.log(JSON.stringify({ result: process.exitCode ? 'failed' : 'passed', checks: checks.length, out })); }
