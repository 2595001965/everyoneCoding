import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { _electron } from 'playwright';
import { createStableId } from '../../packages/domain/dist/index.js';
import { BuildStore } from '../../apps/build-runner/dist/store.js';
import { BuildRunnerService } from '../../apps/build-runner/dist/service.js';
import { createRunnerServer } from '../../apps/build-runner/dist/server.js';
import { root, stop } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/current/builds-ui'); await mkdir(evidence, { recursive: true });
const directory = await mkdtemp(resolve(tmpdir(), 'T029-ui-')); const source = resolve(directory, 'source'); await mkdir(resolve(source, 'lib'), { recursive: true });
await writeFile(resolve(source, 'pubspec.yaml'), 'name: runner_ui\ndependencies:\n  flutter:\n    sdk: flutter\n'); await writeFile(resolve(source, 'lib/main.dart'), 'void main() {}\n');
const runnerRoot = resolve(directory, 'runner');
// Real product Runner in its production macOS-only mode. Windows must fail, never return a simulated Apple success.
const service = new BuildRunnerService(new BuildStore(runnerRoot), { runnerId: 'local-windows-rejection-check', workspaceRoot: runnerRoot, token: 'ui-local-test-token-12345678', macOSOnly: true, flutterBin: 'flutter', xcodebuildBin: 'xcodebuild', maxConcurrent: 1, pollIntervalMs: 50 });
const server = createRunnerServer(service); await new Promise(r => server.listen(0, '127.0.0.1', r));
let submissions = 0;
// Drop an actual submit response after the real Runner recorded the request.
// The same Runner handles queries; it still rejects native builds on Windows.
const network = createServer(async (req, res) => {
  if (req.method === 'POST') {
    try { service.authorize(req.headers.authorization); const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks)); await service.submit(body.params, body.snapshot); submissions++; req.socket.destroy(); }
    catch { res.writeHead(400); res.end(); }
  } else server.emit('request', req, res);
});
await new Promise(r => network.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${network.address().port}`;
let app; let page; let failure; let scope; let id; const checks = [];
const panel = () => page.getByRole('region', { name: '远程 macOS 构建' });
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(directory, 'profile'), TEMP: directory, TMP: directory }; delete env.ELECTRON_RUN_AS_NODE;
async function launch() { app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope; }
async function closeApp() { const owned = app; app = undefined; if (!owned) return; await stop(owned.process()); await owned.close().catch(() => {}); }
async function configure() { await panel().getByLabel('Runner 地址').fill(url); await panel().getByLabel('项目相对目录').fill('.'); await panel().getByLabel('Runner Token').fill('ui-local-test-token-12345678'); await panel().getByRole('button', { name: '保存 Runner 配置' }).click(); await panel().getByRole('status').filter({ hasText: 'Token 仅驻留' }).waitFor(); assert.equal(await panel().getByLabel('Runner Token').inputValue(), ''); }
try {
  await launch(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await app.evaluate(({ dialog }, source) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] }); }, source);
  await page.getByRole('region', { name: '项目管理与运行控制台' }).getByRole('button', { name: '打开源码目录', exact: true }).click(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await page.getByRole('region', { name: '项目管理与运行控制台' }).getByRole('heading', { name: /^当前项目/ }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '远程构建', exact: true }).click();
  await panel().getByRole('status').filter({ hasText: '尚未配置' }).waitFor(); checks.push({ name: 'actual-desktop-project-bound-entry-and-unconfigured-state', result: 'passed' });
  await panel().getByLabel('Runner 地址').fill('http://runner.example.com'); await panel().getByLabel('Runner Token').fill('ui-local-test-token-12345678'); await panel().getByRole('button', { name: '保存 Runner 配置' }).click(); await panel().getByRole('alert').filter({ hasText: 'HTTPS' }).waitFor(); checks.push({ name: 'insecure-remote-address-rejected-before-upload', result: 'passed' });
  await configure(); await panel().getByRole('button', { name: '探测 Runner 能力' }).click(); await panel().getByLabel('Runner 能力', { exact: true }).waitFor(); assert.match(await panel().getByLabel('Runner 能力', { exact: true }).innerText(), /win32.*可用 无/);
  await panel().getByRole('button', { name: '提交远程构建（幂等键）' }).click(); await panel().getByRole('alert').filter({ hasText: '结果未知' }).first().waitFor(); id = await panel().getByLabel('clientJobId', { exact: true }).inputValue();
  assert.equal(await panel().getByRole('button', { name: '提交远程构建（幂等键）' }).isDisabled(), true);
  await panel().getByRole('button', { name: '读取构建状态' }).click(); await panel().getByLabel('持久构建历史', { exact: true }).getByRole('button', { name: new RegExp(id + '.*unknown') }).waitFor(); assert.equal(await panel().getByRole('button', { name: '提交远程构建（幂等键）' }).isDisabled(), true);
  await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'builds-unknown-submit-blocked.png') });
  await panel().getByRole('button', { name: '断线后恢复' }).click(); await panel().getByLabel('远程构建结果', { exact: true }).getByRole('alert').filter({ hasText: 'UNSUPPORTED_PLATFORM' }).waitFor(); assert.equal(await panel().getByRole('button', { name: '提交远程构建（幂等键）' }).isEnabled(), true); assert.equal(submissions, 1);
  checks.push({ name: 'lost-HTTP-submit-response-blocks-new-submit-and-recovers-original-job', result: 'passed' });
  await panel().getByRole('button', { name: '读取日志', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '日志下一偏移' }).waitFor(); assert.match(await panel().getByLabel('远程构建结果', { exact: true }).innerText(), /failed/); assert.equal(service.knownBuilds().length, 1);
  await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'builds-platform-failure.png') }); checks.push({ name: 'real-authenticated-HTTP-submit-macOS-failure-visible-status-survives-log-read', result: 'passed' });
  const foreign = await page.evaluate(command => window.everyonecode.builds(command), { protocolVersion: { major: 1, minor: 0 }, name: 'builds.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, identityId: createStableId(), issuedAt: new Date().toISOString(), payload: { action: 'read' } }); assert.equal(foreign.ok, false); checks.push({ name: 'actual-IPC-rejects-foreign-identity', result: 'passed' });
  await closeApp(); await launch(); await page.getByRole('tab', { name: '远程构建', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '尚未配置' }).waitFor(); await panel().getByLabel('持久构建历史', { exact: true }).getByRole('button', { name: new RegExp(id) }).waitFor(); await panel().getByLabel('持久构建历史', { exact: true }).getByRole('button', { name: new RegExp(id) }).click();
  assert.equal(scope.projectId, (await page.evaluate(() => window.everyonecode.storage())).scope.projectId); await configure(); await panel().getByRole('button', { name: '断线后恢复' }).click(); await panel().getByRole('status').filter({ hasText: '未重复提交' }).waitFor(); assert.equal(service.knownBuilds().length, 1);
  await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'builds-history-recovered.png') }); checks.push({ name: 'forced-exit-reopen-keeps-job-ID-requires-token-and-queries-only', result: 'passed' });
  network.closeAllConnections(); await new Promise(r => network.close(r)); await panel().getByRole('button', { name: '探测 Runner 能力' }).click(); await panel().getByRole('alert').filter({ hasText: /连接|请求|unknown|Unknown|失败|UNAVAILABLE|INTERNAL/ }).first().waitFor(); assert.equal(await panel().getByRole('alert').filter({ hasText: '存在结果未知的任务' }).count(), 0); await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'builds-disconnected.png') }); checks.push({ name: 'actual-closed-runner-visible-connection-failure-no-resubmit', result: 'passed' });
} catch (error) { failure = error; console.error(error); await page?.screenshot({ path: resolve(evidence, 'builds-failure.png') }).catch(() => {}); }
finally { await closeApp(); network.closeAllConnections(); if (network.listening) await new Promise(r => network.close(r)); server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r)); service.close(); await writeFile(resolve(evidence, 'builds-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', nativeApple: false, sandboxed: true, checks, error: failure ? String(failure) : undefined }, null, 2)); }
if (failure) throw failure;
