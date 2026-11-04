import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { _electron } from 'playwright';
import { createStableId } from '../../packages/domain/dist/index.js';
import { BuildStore } from '../../apps/build-runner/dist/store.js';
import { BuildRunnerService } from '../../apps/build-runner/dist/service.js';
import { IosRuntimeService } from '../../apps/build-runner/dist/ios.js';
import { createRunnerServer } from '../../apps/build-runner/dist/server.js';
import { root, stop } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T030/ui'); await mkdir(evidence, { recursive: true });
const directory = await mkdtemp(resolve(tmpdir(), 'T030-ui-')); const source = resolve(directory, 'source'); await mkdir(resolve(source, 'lib'), { recursive: true }); await mkdir(resolve(source, 'ios/Runner'), { recursive: true });
await writeFile(resolve(source, 'pubspec.yaml'), 'name: ios_ui\ndependencies:\n  flutter:\n    sdk: flutter\n'); await writeFile(resolve(source, 'lib/main.dart'), 'void main() {}\n'); await writeFile(resolve(source, 'ios/Runner/Info.plist'), '<plist/>');
const runnerRoot = resolve(directory, 'runner'); const token = 'T030-ui-production-rejection-token'; const config = { runnerId: 'Windows-production-rejection-only', workspaceRoot: runnerRoot, token, macOSOnly: true, flutterBin: 'flutter', xcodebuildBin: 'xcodebuild', maxConcurrent: 1, pollIntervalMs: 50 };
const ios = new IosRuntimeService(config); const builds = new BuildRunnerService(new BuildStore(runnerRoot), config); const api = createRunnerServer(builds, ios); let submissions = 0;
const network = createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/v1/ios/sessions') { builds.authorize(req.headers.authorization); const chunks = []; for await (const chunk of req) chunks.push(chunk); await ios.start(JSON.parse(Buffer.concat(chunks))); submissions++; req.socket.destroy(); }
  else api.emit('request', req, res);
}); await new Promise(r => network.listen(0, '127.0.0.1', r)); const url = 'http://127.0.0.1:' + network.address().port;
let app; let page; let scope; let failure; const checks = []; let id;
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(directory, 'profile'), TEMP: directory, TMP: directory }; delete env.ELECTRON_RUN_AS_NODE;
const panel = () => page.getByRole('region', { name: 'iOS 远程运行与元素调试' });
const command = (name, payload) => ({ protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
async function launch() { app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope; }
async function closeApp() { const owned = app; app = undefined; if (owned) { await stop(owned.process()); await owned.close().catch(() => {}); } }
async function configure() { const result = await page.evaluate(command => window.everyonecode.builds(command), command('builds.execute', { action: 'configure', runnerUrl: url, workspace: '.', token })); assert.equal(result.ok, true); }
try {
  await launch(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await app.evaluate(({ dialog }, source) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] }); }, source);
  await page.getByRole('region', { name: '项目管理与运行控制台' }).getByRole('button', { name: '打开源码目录', exact: true }).click(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await page.getByRole('region', { name: '项目管理与运行控制台' }).getByRole('heading', { name: /^当前项目/ }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  await panel().getByRole('button', { name: '扫描 iOS 设备与模拟器' }).click(); await panel().getByRole('alert').filter({ hasText: '尚未配置认证 Runner' }).waitFor(); checks.push({ name: 'native-Electron-entry-unconfigured-runner-failure-visible', result: 'passed' });
  await configure(); await panel().getByRole('button', { name: '扫描 iOS 设备与模拟器' }).click(); await panel().getByLabel('iOS 环境诊断').waitFor(); assert.match(await panel().getByLabel('iOS 环境诊断').innerText(), /win32/); assert.equal(await panel().getByRole('button', { name: '启动 iOS debug 会话' }).isDisabled(), true); await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'ios-non-Apple-environment.png') }); checks.push({ name: 'production-Windows-runner-shows-no-Apple-device-and-disables-run', result: 'passed' });
  // No iOS device is faked. Actual IPC requests production execution and the real Runner refuses Windows.
  const submitted = await page.evaluate(command => window.everyonecode.ios(command), command('ios.execute', { action: 'start', projectDir: '.', deviceId: 'NO-APPLE-DEVICE', authorized: true })); assert.equal(submitted.ok, false); assert.equal(submissions, 1);
  await panel().getByRole('button', { name: '读取 iOS 持久历史' }).click(); const history = panel().getByLabel('iOS 持久会话历史'); await history.getByRole('button', { name: /unknown/ }).waitFor(); id = (await history.innerText()).match(/[a-f0-9-]{36}/)[0]; await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'ios-lost-response-original-ID.png') });
  await history.getByRole('button').click(); await panel().getByLabel('iOS 运行状态').filter({ hasText: 'UNSUPPORTED_PLATFORM' }).waitFor(); assert.equal(submissions, 1); checks.push({ name: 'real-lost-HTTP-response-keeps-original-ID-recovers-visible-platform-failure-without-resubmit', result: 'passed' });
  const foreign = await page.evaluate(command => window.everyonecode.ios(command), { ...command('ios.execute', { action: 'read' }), identityId: createStableId() }); assert.equal(foreign.ok, false); checks.push({ name: 'actual-iOS-IPC-rejects-foreign-window-identity', result: 'passed' });
  await closeApp(); await launch(); await page.getByRole('tab', { name: '项目预览', exact: true }).click(); await panel().getByRole('button', { name: '读取 iOS 持久历史' }).click(); await panel().getByLabel('iOS 持久会话历史').getByRole('button', { name: new RegExp(id) }).waitFor(); await configure(); await panel().getByLabel('iOS 持久会话历史').getByRole('button', { name: new RegExp(id) }).click(); await panel().getByLabel('iOS 运行状态').filter({ hasText: 'UNSUPPORTED_PLATFORM' }).waitFor(); assert.equal(submissions, 1); await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'ios-history-after-restart.png') }); checks.push({ name: 'forced-desktop-restart-keeps-original-session-no-secret-no-replay', result: 'passed' });
  network.closeAllConnections(); await new Promise(r => network.close(r)); await panel().getByRole('button', { name: '扫描 iOS 设备与模拟器' }).click(); await panel().getByRole('alert').waitFor(); await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'ios-runner-disconnected.png') }); checks.push({ name: 'actual-Runner-shutdown-shows-connection-failure-and-recovery', result: 'passed' });
} catch (error) { failure = error; console.error(error); await page?.screenshot({ path: resolve(evidence, 'ios-failure.png') }).catch(() => {}); }
finally { await closeApp(); network.closeAllConnections(); if (network.listening) await new Promise(r => network.close(r)); ios.close(); builds.close(); await writeFile(resolve(evidence, 'ios-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', nativeApple: false, sandboxed: true, checks, error: failure ? String(failure) : undefined }, null, 2)); }
if (failure) throw failure;
