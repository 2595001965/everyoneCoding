import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron, chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { contractExamples } from '../../packages/contracts/dist/index.js';
import { createInspectionCommand } from '../../packages/domain/dist/index.js';

const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/T002'); await mkdir(evidence, { recursive: true });
let app; let browser; let portal; let page; let api;
const checks = [];
async function uiValidation(target, screenshot) {
  const panel = target.getByRole('region', { name: '契约检查器' });
  await panel.getByRole('button', { name: '用量：零、未知与缺失' }).click();
  await panel.getByRole('button', { name: '校验 JSON' }).click();
  await panel.getByRole('status').filter({ hasText: '契约有效' }).waitFor();
  await panel.getByText('查看校验后的 JSON', { exact: true }).click();
  const result = JSON.parse(await panel.locator('pre').innerText());
  assert.equal(result.payload.normalized.input.value, 0); assert.equal(result.payload.normalized.output.status, 'unknown'); assert.ok(!Object.hasOwn(result.payload.normalized, 'cacheRead'));
  await panel.scrollIntoViewIfNeeded(); await panel.screenshot({ path: resolve(evidence, screenshot + '-valid.png') });
  await panel.getByLabel('协议 JSON').fill('{'); await panel.getByRole('button', { name: '校验 JSON' }).click();
  await panel.getByRole('alert').filter({ hasText: 'INVALID_JSON' }).waitFor();
  const unknown = JSON.parse(contractExamples[0].json); unknown.requiredFeatures = ['future-required-feature'];
  await panel.getByLabel('协议 JSON').fill(JSON.stringify(unknown)); await panel.getByRole('button', { name: '校验 JSON' }).click();
  await panel.getByRole('alert').filter({ hasText: 'UNSUPPORTED_FEATURE' }).waitFor();
  await panel.screenshot({ path: resolve(evidence, screenshot + '-invalid.png') });
  await panel.getByRole('button', { name: '页面对象', exact: true }).click(); await panel.getByRole('button', { name: '校验 JSON' }).click();
  await panel.getByRole('status').filter({ hasText: '契约有效' }).waitFor();
  checks.push({ name: screenshot + '-valid-invalid-recovery', result: 'passed', screenshots: [screenshot + '-valid.png', screenshot + '-invalid.png'] });
}
try {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(root, 'artifacts/runtime/contracts-electron-' + Date.now()) }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow();
  await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  // Mounted background panels report their initial reads as busy. Wait for
  // those real reads instead of racing the workbench's draft protection.
  await page.waitForFunction(() => ['读取已保存接口', '刷新接口中心'].every(label => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === label);
    return button && !button.disabled;
  }));
  await page.getByRole('tab', { name: '契约检查', exact: true }).click();
  await uiValidation(page, 'desktop');
  const command = createInspectionCommand(contractExamples[0].json);
  const badVersion = await page.evaluate(async input => {
    try { await window.everyonecode.inspect(input); return false; } catch (error) { return String(error).includes('UNSUPPORTED_VERSION'); }
  }, { ...command, protocolVersion: { major: 2, minor: 0 } });
  assert.equal(badVersion, true);
  const foreignRejected = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => {
    const foreign = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    try {
      await foreign.loadURL('data:text/html,<html>foreign</html>');
      return await foreign.webContents.executeJavaScript(`(async () => {
        const rejected = {};
        for (const name of ['inspect', 'android', 'builds']) rejected[name] = await window.everyonecode[name](${JSON.stringify(command)}).then(() => false, error => String(error).includes('Rejected IPC sender'));
        return rejected;
      })()`);
    } finally { foreign.destroy(); }
  }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command });
  assert.deepEqual(foreignRejected, { inspect: true, android: true, builds: true });
  assert.deepEqual(await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, keys: Object.keys(window.everyonecode) })), { require: 'undefined', process: 'undefined', keys: ['health', 'inspect', 'storage', 'auth', 'runtime', 'selectRuntimeDirectory', 'subscribeRuntime', 'workbench', 'projects', 'runtimePaths', 'design', 'flutter', 'android', 'ios', 'web', 'changes', 'preview', 'sourceImport', 'documents', 'memory', 'providers', 'agent', 'orchestrator', 'release', 'agentMerge', 'workflows', 'planner', 'debug', 'apiAuthoring', 'implementation', 'refactor', 'consistency', 'importers', 'skills', 'context', 'annotations', 'structures', 'api', 'navigation', 'transfer', 'git', 'builds', 'trashProject', 'projectHelp', 'subscribePreview'] });
  checks.push({ name: 'real-desktop-main-renderer-contract-and-sender-validation', result: 'passed', badVersionRejected: badVersion, foreignSenderRejected: foreignRejected });
  await app.close(); app = undefined;

  api = createServer(); const address = await api.listen({ host: '127.0.0.1', port: 0 });
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: address, rewrite: path => path.replace(/^\/api/, '') } } } });
  browser = await chromium.launch({ channel: 'msedge', headless: true }); page = await browser.newPage(); await page.goto(portal.resolvedUrls.local[0]);
  assert.equal(await page.evaluate(() => typeof window.everyonecode), 'undefined');
  await uiValidation(page, 'portal');
  const panel = page.getByRole('region', { name: '契约检查器' });
  let release; let entered; let finished;
  const held = new Promise(accept => { release = accept; }); const started = new Promise(accept => { entered = accept; }); const ended = new Promise(accept => { finished = accept; });
  const hold = async route => {
    entered(); await held;
    try { await route.continue(); } catch (error) { assert.match(String(error), /already handled|aborted|canceled/i); } finally { finished(); }
  };
  await page.route('**/api/contracts/inspect', hold); await panel.getByRole('button', { name: '校验 JSON' }).click(); await started;
  await panel.getByRole('button', { name: '取消校验' }).click(); await panel.getByRole('status').filter({ hasText: '校验已取消' }).waitFor();
  release(); await ended; await page.unroute('**/api/contracts/inspect', hold);
  await panel.getByRole('status').filter({ hasText: '校验已取消' }).waitFor();
  await api.close(); api = undefined;
  await panel.getByRole('button', { name: '校验 JSON' }).click(); await panel.getByRole('alert').filter({ hasText: 'INTERNAL' }).waitFor();
  await panel.screenshot({ path: resolve(evidence, 'portal-disconnected.png') });
  api = createServer(); await api.listen({ host: '127.0.0.1', port: Number(new URL(address).port) });
  assert.equal((await fetch(portal.resolvedUrls.local[0] + 'api/health/live')).status, 200);
  await panel.getByRole('button', { name: '校验 JSON' }).click(); await panel.getByRole('status').filter({ hasText: '契约有效' }).waitFor();
  checks.push({ name: 'portal-real-http-cancel-disconnect-retry', result: 'passed', screenshot: 'portal-disconnected.png', browser: await page.evaluate(() => navigator.userAgent) });
  console.log('Real Electron/Edge contract inspection, invalid payloads, cancellation and recovery passed.');
} catch (error) {
  await page?.screenshot({ path: resolve(evidence, 'smoke-failure.png') }).catch(() => {});
  checks.push({ name: 'smoke', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1;
} finally {
  await app?.close(); await browser?.close(); await api?.close();
  await new Promise(accept => portal ? portal.httpServer.close(accept) : accept());
  await writeFile(resolve(evidence, 'smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks }, null, 2) + '\n');
}
