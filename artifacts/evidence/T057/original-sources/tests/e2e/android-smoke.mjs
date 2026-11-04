import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { _electron } from 'playwright';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root, run, stop } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T028/ui'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T028-desktop-')); const source = resolve(directory, 'ordinary-flutter'); const profile = resolve(directory, 'profile'); await mkdir(resolve(source, 'lib'), { recursive: true }); await mkdir(resolve(source, 'android/app'), { recursive: true }); await writeFile(resolve(source, 'pubspec.yaml'), 'name: ordinary\ndependencies:\n  flutter:\n    sdk: flutter\n'); await writeFile(resolve(source, 'lib/main.dart'), 'void main() {}\n');
let app; let page; let scope; const checks = []; let failure;
const diagnostic = process.env.EVERYONECODE_TEST_ELECTRON_NO_SANDBOX === '1';
const launchArgs = [...(diagnostic ? ['--no-sandbox'] : []), 'apps/desktop'];
const launchEnv = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: profile, TEMP: directory, TMP: directory }; delete launchEnv.ELECTRON_RUN_AS_NODE;
if (!diagnostic) {
  const preflight = await run(createRequire(import.meta.url)('electron'), ['--version'], { env: launchEnv, timeout: 15000, echo: false });
  if (preflight.exitCode !== 0) { await writeFile(resolve(evidence, 'android-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'not_run', reason: 'Native Electron exits before app code; UI assertions not executed', sandboxed: true, nativeAndroid: false, preflight }, null, 2)); console.error('Native Electron startup unavailable; UI not_run'); process.exit(2); }
}
const panel = () => page.getByRole('region', { name: 'Android 设备与元素调试' });
const command = (name, payload, target = scope) => ({ protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, ...target, issuedAt: new Date().toISOString(), payload });
async function launch() { app = await _electron.launch({ args: launchArgs, cwd: root, env: launchEnv, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope; }
async function closeTestApp() { const current = app; app = undefined; if (!current) return; const pid = await current.evaluate(() => process.pid).catch(() => undefined); if (pid) await stop({ pid, exitCode: null, signalCode: null }); await stop(current.process()); await current.close().catch(() => {}); }
try {
  await launch(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await app.evaluate(({ dialog }, source) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] }); }, source);
  await page.getByRole('region', { name: '项目管理与运行控制台' }).getByRole('button', { name: '打开源码目录', exact: true }).click(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await page.getByRole('region', { name: '项目管理与运行控制台' }).getByRole('heading', { name: /^当前项目/ }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  await panel().getByRole('button', { name: '扫描 Android SDK 与设备', exact: true }).click(); await panel().getByLabel('Android 环境诊断').waitFor(); const env = JSON.parse(await panel().getByLabel('Android 环境诊断').innerText()); assert.ok(Array.isArray(env.devices));
  await panel().scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'android-discovery.png') });
  const cross = await page.evaluate(command => window.everyonecode.android(command), command('android.execute', { action: 'read' }, { ...scope, identityId: createStableId() })); assert.equal(cross.ok, false); const untrusted = await page.evaluate(command => window.everyonecode.android(command), command('flutter.execute', { action: 'read' })); assert.equal(untrusted.ok, false);
  if (!env.sdk || !env.java || !env.adb) {
    await panel().getByRole('button', { name: '检查调试 APK 构建', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByRole('alert').innerText(), /未找到|SDK|JDK/); assert.equal(await panel().getByRole('heading', { name: '待审核的实际命令' }).count(), 0); await panel().getByRole('alert').scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'android-missing-environment.png') }); checks.push({ name: 'real-Electron-IPC-missing-SDK-visible-failure-no-fake-build', result: 'passed', nativeAndroid: false });
  }
  const expectedProject = scope.projectId; await closeTestApp(); await launch(); await page.getByRole('tab', { name: '项目预览', exact: true }).click(); await panel().getByRole('button', { name: '读取 Android 状态与日志', exact: true }).click(); await panel().getByLabel('Android 环境诊断').waitFor(); assert.equal((await page.evaluate(() => window.everyonecode.storage())).scope.projectId, expectedProject); checks.push({ name: 'actual-desktop-forced-exit-reopen-retains-project-and-scope-checks', result: 'passed', nativeAndroid: false });
} catch (error) { failure = error; console.error(String(error)); if (page) await page.screenshot({ path: resolve(evidence, 'android-failure.png') }).catch(() => {}); }
finally { await writeFile(resolve(evidence, 'android-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', sandboxed: !diagnostic, diagnosticOnly: diagnostic, nativeAndroid: false, checks, error: failure ? String(failure) : undefined }, null, 2)); await closeTestApp(); }
if (failure) throw failure;
