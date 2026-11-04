import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron, chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { createServer } from '../../apps/platform-api/dist/server.js';

const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/T001');
await mkdir(evidence, { recursive: true });
let application; let browser; let portal; let web; const api = createServer();
const checks = []; const healthNetwork = []; const endpointRequests = [];
let holdHealth = false; let healthGate; let releaseHealth; let observeHealth; let finishHealth;
try {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(root, 'artifacts/runtime/engineering-electron-' + Date.now()) };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 });
  const page = await application.firstWindow();
  await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  await page.getByRole('tab', { name: '运行诊断', exact: true }).click();
  await page.getByRole('button', { name: '检查运行状态' }).click();
  await page.getByRole('status').filter({ hasText: '运行正常' }).waitFor();
  const renderer = await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, keys: Object.keys(window.everyonecode) }));
  assert.deepEqual(renderer, { require: 'undefined', process: 'undefined', keys: ['health', 'inspect', 'storage', 'auth', 'runtime', 'selectRuntimeDirectory', 'subscribeRuntime', 'workbench', 'projects', 'runtimePaths', 'design', 'flutter', 'android', 'ios', 'web', 'changes', 'preview', 'sourceImport', 'documents', 'memory', 'providers', 'agent', 'orchestrator', 'release', 'agentMerge', 'workflows', 'planner', 'debug', 'apiAuthoring', 'implementation', 'refactor', 'consistency', 'importers', 'skills', 'context', 'annotations', 'structures', 'api', 'navigation', 'transfer', 'git', 'builds', 'trashProject', 'projectHelp', 'subscribePreview'] });
  const report = await page.evaluate(() => window.everyonecode.health());
  assert.equal(report.service, 'desktop'); assert.equal(report.readiness, 'ready');
  assert.ok(report.checks[0].detail.includes('独立诊断线程'));
  const preferences = await application.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return { nodeIntegration: p.nodeIntegration, contextIsolation: p.contextIsolation, sandbox: p.sandbox, webSecurity: p.webSecurity };
  });
  assert.deepEqual(preferences, { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
  assert.equal(await page.evaluate(() => window.open('https://example.com') === null), true);
  const foreignSenderRejected = await application.evaluate(async ({ BrowserWindow }, preload) => {
    const foreign = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    try {
      await foreign.loadURL('data:text/html,<html>foreign</html>');
      return await foreign.webContents.executeJavaScript("window.everyonecode.health().then(() => false, error => String(error).includes('Rejected IPC sender'))");
    } finally { foreign.destroy(); }
  }, resolve(root, 'apps/desktop/dist/node/preload.cjs'));
  assert.equal(foreignSenderRejected, true);
  await page.screenshot({ path: resolve(evidence, 'desktop.png') });
  checks.push({ name: 'desktop-window-worker-ipc', result: 'passed', report, renderer, preferences, foreignSenderRejected, screenshot: 'desktop.png' });
  // Remove the real handler to exercise an actual IPC outage, then show the failure.
  await application.evaluate(({ ipcMain }) => ipcMain.removeHandler('engineering:health'));
  await page.getByRole('button', { name: '检查运行状态' }).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: '重试检查' }).waitFor();
  await page.screenshot({ path: resolve(evidence, 'desktop-failure.png') });
  checks.push({ name: 'desktop-ipc-outage-ui', result: 'passed', screenshot: 'desktop-failure.png' });
  await application.close(); application = undefined;

  api.addHook('onRequest', async request => {
    endpointRequests.push({ server: 'initial', at: new Date().toISOString(), url: request.url });
    if (holdHealth && request.url === '/health/ready') { observeHealth(); await healthGate; finishHealth(); }
  });
  const address = await api.listen({ host: '127.0.0.1', port: 0 });
  const live = await fetch(address + '/health/live'); assert.equal(live.status, 200);
  const ready = await fetch(address + '/health/ready'); assert.equal(ready.status, 503);
  const readyBody = await ready.json(); assert.equal(readyBody.readiness, 'unavailable');
  checks.push({ name: 'platform-real-http', result: 'passed', livenessStatus: 200, readinessStatus: 503, body: readyBody });
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: address, rewrite: path => path.replace(/^\/api/, '') } } } });
  // Independent Edge process and temporary profile, matching the T000 Web baseline.
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  web = await browser.newPage();
  web.on('response', async response => {
    if (new URL(response.url()).pathname !== '/api/health/ready') return;
    try { healthNetwork.push({ at: new Date().toISOString(), status: response.status(), body: await response.json() }); }
    catch { healthNetwork.push({ at: new Date().toISOString(), status: response.status(), body: 'unreadable-or-cancelled' }); }
  });
  web.on('requestfailed', request => { if (new URL(request.url()).pathname === '/api/health/ready') healthNetwork.push({ at: new Date().toISOString(), requestFailure: request.failure()?.errorText }); });
  await web.goto(portal.resolvedUrls.local[0]);
  const proxiedReady = await fetch(portal.resolvedUrls.local[0] + 'api/health/ready');
  assert.equal(proxiedReady.status, 503); assert.equal((await proxiedReady.json()).readiness, 'unavailable');
  await web.getByRole('button', { name: '检查运行状态' }).click();
  await web.getByRole('status').filter({ hasText: '环境未就绪' }).waitFor();
  await web.getByText('未配置 PLATFORM_DATABASE_URL', { exact: false }).waitFor();
  assert.equal(await web.evaluate(() => typeof window.everyonecode), 'undefined');
  healthGate = new Promise(accept => { releaseHealth = accept; });
  const started = new Promise(accept => { observeHealth = accept; });
  const finished = new Promise(accept => { finishHealth = accept; });
  holdHealth = true;
  await web.getByRole('button', { name: '检查运行状态' }).click();
  await started;
  await web.getByRole('button', { name: '取消检查' }).click();
  await web.getByRole('status').filter({ hasText: '检查已取消' }).waitFor();
  holdHealth = false; releaseHealth(); await finished;
  await web.getByRole('status').filter({ hasText: '检查已取消' }).waitFor();
  await web.getByRole('button', { name: '检查运行状态' }).click();
  await web.getByRole('status').filter({ hasText: '环境未就绪' }).waitFor();
  await web.screenshot({ path: resolve(evidence, 'portal-unavailable.png') });
  await api.close();
  await web.getByRole('button', { name: '检查运行状态' }).click();
  await web.getByRole('alert').waitFor();
  await web.getByRole('button', { name: '重试检查' }).waitFor();
  await web.screenshot({ path: resolve(evidence, 'portal-disconnected.png') });
  const recoveredApi = createServer();
  try {
    recoveredApi.addHook('onRequest', async request => { endpointRequests.push({ server: 'recovered', at: new Date().toISOString(), url: request.url }); });
    await recoveredApi.listen({ host: '127.0.0.1', port: Number(new URL(address).port) });
    const reachable = await fetch(portal.resolvedUrls.local[0] + 'api/health/ready');
    assert.equal(reachable.status, 503);
    assert.equal((await reachable.json()).readiness, 'unavailable');
    await web.getByRole('button', { name: '重试检查' }).click();
    await web.getByRole('status').filter({ hasText: '环境未就绪' }).waitFor();
  } finally { await recoveredApi.close(); }
  checks.push({ name: 'portal-real-http-unavailable-disconnection-cancellation-retry', result: 'passed', browser: await web.evaluate(() => navigator.userAgent), screenshots: ['portal-unavailable.png', 'portal-disconnected.png'] });
  console.log('Real Electron window, worker, controlled IPC, HTTP and portal failure states passed.');
} catch (error) {
  await web?.screenshot({ path: resolve(evidence, 'smoke-failure.png') }).catch(() => {});
  checks.push({ name: 'smoke', result: 'failed', reason: String(error) });
  process.exitCode = 1; console.error(error);
} finally {
  holdHealth = false; releaseHealth?.(); await application?.close(); await browser?.close(); await api.close();
  await new Promise(accept => portal ? portal.httpServer.close(accept) : accept());
  await writeFile(resolve(evidence, 'smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, healthNetwork, endpointRequests }, null, 2) + '\n');
}
