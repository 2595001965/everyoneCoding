import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root } from '../../tooling/process.mjs';

const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/T029'); await mkdir(evidence, { recursive: true });
const runtime = resolve(root, 'artifacts/runtime'); await mkdir(runtime, { recursive: true });
const userData = await mkdtemp(resolve(runtime, 'T029-desktop-'));
let app; let page; let sandboxMode = 'default'; const checks = [];
const panel = () => page.getByRole('region', { name: '远程 macOS 构建' });
async function launch() {
  const base = { ...process.env }; delete base.ELECTRON_RUN_AS_NODE;
  base.EVERYONECODE_AUTOMATED = '1'; base.EVERYONECODE_USER_DATA = userData;
  try { app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env: base, timeout: 30000 }); sandboxMode = 'default'; }
  catch (error) {
    // Restricted Windows hosts cannot start the Chromium OS sandbox; retry with the same
    // process args plus the documented flags and record which mode actually ran.
    try { app = await _electron.launch({ args: ['--no-sandbox', '--disable-gpu', 'apps/desktop'], cwd: root, env: base, timeout: 60000 }); sandboxMode = 'no-sandbox'; }
    catch { throw error; }
  }
  page = await app.firstWindow();
  await page.getByRole('heading', { name: '开发环境' }).waitFor();
}
async function openTab(name) {
  await page.getByRole('tab', { name, exact: true }).click();
  await panel().waitFor();
}
async function createProject() {
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  await page.getByRole('button', { name: '读取本地资料', exact: true }).click();
  await page.getByRole('region', { name: '本地资料与恢复' }).getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
  await page.getByRole('region', { name: '本地资料与恢复' }).getByLabel('新身份或项目名称').fill('远程构建验收项目');
  await page.getByRole('region', { name: '本地资料与恢复' }).getByRole('button', { name: '创建项目范围', exact: true }).click();
  await page.getByRole('region', { name: '本地资料与恢复' }).getByRole('status').filter({ hasText: '已创建三端项目资料范围' }).waitFor();
}
try {
  await launch();
  await createProject();
  // The panel exists only after the tab is wired into the workbench layout.
  await openTab('远程构建');
  assert.ok(await panel().getByRole('heading', { name: '远程 macOS 构建' }).count());
  checks.push({ name: 'builds-tab-visible', result: 'passed' });
  // Unconfigured explicit state: no fake runner claim.
  await panel().getByRole('status').filter({ hasText: /尚未配置|远程 macOS/ }).waitFor();
  checks.push({ name: 'unconfigured-state-visible', result: 'passed' });
  // Invalid Runner URL is rejected with a localized, actionable error.
  await panel().getByLabel('Runner 地址').fill('not-a-url');
  await panel().getByLabel('Runner Token').fill('short');
  await panel().getByRole('button', { name: '保存 Runner 配置' }).click();
  await panel().getByRole('alert').waitFor();
  assert.match(await panel().getByRole('alert').innerText(), /Runner URL|Token/);
  checks.push({ name: 'invalid-config-rejected', result: 'passed' });
  // Probe without a configured runner: clear connection failure, not a fake capability.
  await panel().getByLabel('Runner 地址').fill('http://127.0.0.1:4321');
  await panel().getByLabel('Runner Token').fill('builds-smoke-token-12345678');
  await panel().getByRole('button', { name: '保存 Runner 配置' }).click();
  await panel().getByRole('status').filter({ hasText: /已保存|保存/ }).waitFor();
  await panel().getByRole('button', { name: '探测 Runner 能力' }).click();
  await panel().getByRole('alert').first().waitFor({ timeout: 60000 });
  const probeError = await panel().getByRole('alert').first().innerText();
  assert.ok(/ECONNREFUSED|fetch failed|timed out|连接|Runner/i.test(probeError));
  checks.push({ name: 'unreachable-runner-probe-fails-open', result: 'passed' });
  await page.screenshot({ path: resolve(evidence, 'builds-panel.png') });
  checks.push({ name: 'builds-panel-screenshot', result: 'passed' });
  await writeFile(resolve(evidence, 'builds-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', electronLaunchMode: sandboxMode, checks }, null, 2));
} catch (error) {
  await writeFile(resolve(evidence, 'builds-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'failed', electronLaunchMode: sandboxMode, checks, error: String(error) }, null, 2));
  try { await page?.screenshot({ path: resolve(evidence, 'builds-failure.png') }); } catch { /* screenshot is best effort */ }
  throw error;
} finally { await app?.close(); }
