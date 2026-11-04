import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

await mkdir('evidence/runtime', { recursive: true });
const env = { ...process.env, BASELINE_AUTOMATED: '1', BASELINE_USER_DATA: resolve('evidence/runtime/electron-profile') };
delete env.ELECTRON_RUN_AS_NODE;
let application;
try {
  application = await electron.launch({ args: ['dist/node/main.cjs'], env, timeout: 30000 });
  const page = await application.firstWindow();
  await page.getByRole('heading', { name: '工程基线最小窗口' }).waitFor();
  await page.getByRole('button', { name: '本地计数：0' }).click();
  await page.getByRole('button', { name: '本地计数：1' }).waitFor();
  await page.getByRole('button', { name: '核验后台', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('pre')?.textContent?.includes('persistedBody'));
  const probe = JSON.parse(await page.getByLabel('核验结果').innerText());
  assert.equal(probe.schemaVersion, 1);
  assert.equal(probe.health.status, 'ok');
  assert.equal(probe.sqlite.trigramSubstring, 1);
  assert.equal(probe.sqlite.rollbackCount, 0);
  const renderer = await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, bridge: Object.keys(window.baseline) }));
  assert.equal(renderer.require, 'undefined');
  assert.equal(renderer.process, 'undefined');
  assert.deepEqual(renderer.bridge, ['probe']);
  const prefs = await application.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return { nodeIntegration: p.nodeIntegration, contextIsolation: p.contextIsolation, sandbox: p.sandbox, webSecurity: p.webSecurity };
  });
  assert.deepEqual(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
  const popup = await page.evaluate(() => window.open('https://example.com') === null);
  assert.equal(popup, true);
  // Invoke from another webContents with a valid-looking channel: the actual handler must reject it.
  const rejected = await application.evaluate(async ({ BrowserWindow }, preload) => {
    const extra = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try {
      await extra.loadURL('data:text/html,<html>foreign</html>');
      return await extra.webContents.executeJavaScript("window.baseline.probe().then(() => false, error => String(error).includes('Rejected IPC sender'))");
    } finally { extra.destroy(); }
  }, resolve('dist/node/preload.cjs'));
  assert.equal(rejected, true);
  await page.screenshot({ path: 'evidence/desktop-window.png' });
  await writeFile('evidence/desktop.json', JSON.stringify({ result: 'passed', probe, renderer, preferences: prefs, popupDenied: popup, foreignSenderRejected: rejected }, null, 2) + '\n');
  console.log(JSON.stringify({ result: 'passed', runtime: probe.runtime, sqlite: probe.sqlite.version, screenshot: 'evidence/desktop-window.png' }));
} finally { await application?.close(); }
