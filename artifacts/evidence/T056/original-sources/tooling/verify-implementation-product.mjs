// Resume a completed model response without another model call or credential.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron, chromium } from 'playwright';
import { implementationCommand } from '../packages/implementation-engine/dist/protocol.js';
import { root, run, pnpmCommand, start, stop } from './process.mjs';
import { prepareImplementationLock } from './implementation-project-lock.mjs';
delete process.env.T038_MODEL_KEY;
const intentPath = resolve(process.argv[2]), intent = JSON.parse(await readFile(intentPath, 'utf8')), evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T038/product-' + Date.now()); await mkdir(evidence, { recursive: true });
let app, page, browser, business, vite, serverLog = '', viteLog = '', current; const checks = [];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function until(work, timeout = 30000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await work()) return; } catch { /* save the actual process logs below on failure */ } await new Promise(r => setTimeout(r, 300)); } throw new Error('Actual product did not reach required condition'); }
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.implementation(c), implementationCommand(intent.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); current = r.value; return current; }
async function control(action, extras = {}) { return call({ action, id: intent.receiptId, expectedVersion: current.current.version, ...extras }); }
async function command(name, argv, cwd = intent.source) { const r = await run(argv[0], argv.slice(1), { cwd, timeout: 600000, echo: false }); await writeFile(resolve(evidence, name + '.log'), r.output); checks.push({ name, result: r.exitCode === 0 ? 'passed' : 'failed', exitCode: r.exitCode }); assert.equal(r.exitCode, 0, name + ': ' + r.output.slice(-1500)); }
function startBusiness() { serverLog = ''; business = start(process.execPath, ['backend/main.mjs'], { cwd: intent.source }); business.stdout.on('data', b => { serverLog += b; }); business.stderr.on('data', b => { serverLog += b; }); }
try {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: intent.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env }); page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const s = await page.evaluate(() => window.everyonecode.storage()); await page.evaluate(c => window.everyonecode.storage(c), { ...implementationCommand(s.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: intent.scope } });
  await call({ action: 'read', id: intent.receiptId });
  const model = await page.evaluate(c => window.everyonecode.providers(c), { ...implementationCommand(intent.scope, { action: 'read' }), name: 'providers.execute', payload: { action: 'anthropic-read', logicalRequestId: intent.receiptId } }); assert.equal(model.ok, true); assert.equal(model.value.records[0].state, 'completed'); await writeFile(resolve(evidence, 'actual-model-call.json'), JSON.stringify(model.value, null, 2));
  if (['invalid', 'review'].includes(current.current.state)) {
    const original = current.current.originalRaw ?? current.current.raw, normalized = original.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''), output = JSON.parse(normalized), corrections = [];
    if (output.schemaVersion === undefined) output.schemaVersion = 1;
    if (output.proposal.schemaVersion === undefined) output.proposal.schemaVersion = 1;
    for (const f of output.proposal.files) {
      const before = f.content;
      if (f.path === 'backend/repository.mjs') f.content = f.content.replace("import Database from 'better-sqlite3';", "import { DatabaseSync } from 'node:sqlite';").replace('new Database(databasePath)', 'new DatabaseSync(databasePath)').replace('id: info.lastInsertRowid', 'id: Number(info.lastInsertRowid)');
      if (f.path === 'backend/routes.mjs') f.content = f.content.replace('const { title } = request.body;', 'const { title } = request.body ?? {};');
      if (f.path === 'mobile/lib/submit.dart') f.content = f.content.replace('final item = await createItem(widget.baseUrl, _titleController.text);', 'final item = await createItem(widget.baseUrl, _titleController.text);\n      if (!mounted) return;').replace('} catch (e) {\n      setState', '} catch (e) {\n      if (!mounted) return;\n      setState').replace('} finally {\n      setState', '} finally {\n      if (mounted) setState');
      if (f.content !== before) corrections.push({ path: f.path, beforeHash: hash(before), afterHash: hash(f.content) });
    }
    await writeFile(resolve(evidence, 'reviewed-corrections.json'), JSON.stringify({ originalRawHash: hash(original), fenceRemoved: normalized !== original, corrections, reasons: ['Use the locked Node SQLite driver without an undeclared native dependency', 'Return a validation error for missing JSON body', 'Do not call setState after asynchronous widget disposal'], newModelRequests: 0 }, null, 2));
    await control('correct', { raw: JSON.stringify(output) }); assert.equal(current.current.state, 'review');
    await control('draft', { checks: intent.paths.filter(p => p.endsWith('.mjs')).map(p => ({ name: '生成源码语法 ' + p, tool: 'node', argv: ['--check', p], timeoutMs: 10000 })) });
  }
  if (current.current.state === 'drafted') await control('apply', { automatic: false }); assert.equal(current.current.state, 'applied'); assert.equal(current.plan.current.progress.accepted, 0);
  checks.push({ name: 'completed-real-Messages-output-reviewed-corrected-and-applied-via-actual-ChangeSet', result: 'passed', receiptId: intent.receiptId, changeId: current.current.changeId, accepted: false });
  await writeFile(resolve(evidence, 'applied-receipt.json'), JSON.stringify(current, null, 2));
  await writeFile(resolve(evidence, 'actual-products.json'), JSON.stringify({ ...intent, changeId: current.current.changeId, files: await Promise.all(intent.paths.map(async path => ({ path, sha256: hash(await readFile(resolve(intent.source, path))) }))) }, null, 2));
  await prepareImplementationLock(intent.source);
  await command('install', [...pnpmCommand(), 'install', '--offline', '--frozen-lockfile', '--ignore-workspace']); await command('web-types', [process.execPath, resolve(intent.source, 'node_modules/typescript/bin/tsc'), '-p', 'web']); await command('web-build', [process.execPath, resolve(intent.source, 'node_modules/vite/bin/vite.js'), 'build', 'web']);
  startBusiness(); await until(async () => serverLog.includes('T038_BUSINESS_READY') && (await fetch('http://127.0.0.1:43138/health/live')).ok);
  vite = start(process.execPath, [resolve(intent.source, 'node_modules/vite/bin/vite.js'), 'web', '--host', '127.0.0.1', '--port', '43139', '--strictPort'], { cwd: intent.source, env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:43138' } }); vite.stdout.on('data', b => { viteLog += b; }); vite.stderr.on('data', b => { viteLog += b; }); await until(async () => (await fetch('http://127.0.0.1:43139')).ok);
  browser = await chromium.launch({ channel: 'msedge' }); const web = await browser.newPage(); await web.goto('http://127.0.0.1:43139'); const title = 'T038实际模型代码提交-' + Date.now(); await web.getByLabel('标题', { exact: true }).fill(title); await web.getByRole('button', { name: '创建事项', exact: true }).click(); await until(async () => (await web.locator('body').innerText()).includes(title));
  const items = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.ok(items.some(i => i.title === title)); const count = items.length;
  await web.getByLabel('标题', { exact: true }).fill('x'); await web.getByRole('button', { name: '创建事项', exact: true }).click(); await until(async () => (await web.locator('body').innerText()).includes('错误:')); assert.equal(await web.getByLabel('标题', { exact: true }).inputValue(), 'x'); assert.equal((await (await fetch('http://127.0.0.1:43138/items')).json()).length, count); await web.screenshot({ path: resolve(evidence, 'actual-web-failed-input-preserved.png') });
  checks.push({ name: 'real-generated-React-POST-SQLite-read-and-error-preserves-input-no-write', result: 'passed', title, count });
  for (const body of [{ title: ' ' }, {}, null, { title: 'a'.repeat(81) }]) { const r = await fetch('http://127.0.0.1:43138/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); assert.ok([400, 422].includes(r.status)); } assert.equal((await (await fetch('http://127.0.0.1:43138/items')).json()).length, count);
  await stop(business); startBusiness(); await until(async () => serverLog.includes('T038_BUSINESS_READY') && (await fetch('http://127.0.0.1:43138/health/live')).ok); assert.equal((await (await fetch('http://127.0.0.1:43138/items')).json()).length, count); checks.push({ name: 'real-backend-restart-persists-records-and-invalid-inputs-do-not-write', result: 'passed' });
} catch (e) { process.exitCode = 1; checks.push({ name: 'failure', result: 'failed', reason: String(e) }); console.error(e); }
finally { await browser?.close(); if (vite) await stop(vite); if (business) await stop(business); await app?.close(); await writeFile(resolve(evidence, 'business.log'), serverLog); await writeFile(resolve(evidence, 'vite.log'), viteLog); await writeFile(resolve(evidence, 'product-verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', evidence, intentPath, source: intent.source, newModelRequests: 0, nativeAndroid: 'not_run', nativeIOS: 'not_run', releaseReady: false, checks }, null, 2)); console.log(JSON.stringify({ evidence, result: process.exitCode ? 'failed' : 'passed' })); }
