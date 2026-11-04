import assert from 'node:assert/strict';
import { deviceHealth } from './android-device-health-repaired-v3.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { _electron } from 'playwright';
import { configureAndroidEnvironment } from '../../../tooling/android/environment.mjs';
import { createStableId } from '../../../packages/domain/dist/index.js';
import { VmService } from '../../../packages/mobile-runtime/dist/android/vm.js';
import { root, start, stop } from '../../../tooling/process.mjs';
configureAndroidEnvironment(root);
const samples = JSON.parse(await readFile('C:/Users/hdl/EveryoneCode-T031/native/current-samples.json', 'utf8')), scope = samples.imported.scope;
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T031/android-boot-repair/imported-3'); await mkdir(evidence, { recursive: true });
const verification = JSON.parse(await readFile(process.env.EVERYONECODE_NATIVE_LOCAL_BASELINE ?? 'artifacts/evidence/T031/current-verification.json', 'utf8')); assert.equal(verification.localResult, 'passed');
const sourceManifestPath = process.env.EVERYONECODE_NATIVE_SOURCE_MANIFEST ?? resolve(verification.evidence, 'sources-after.json'); const sourceManifest = JSON.parse(await readFile(sourceManifestPath, 'utf8'));
async function assertFrozen() { for (const s of sourceManifest) assert.equal(createHash('sha256').update(await readFile(s.path)).digest('hex'), s.sha256, s.path); }
await writeFile(resolve(evidence, 'driver-used.mjs'), await readFile(new URL(import.meta.url), 'utf8')); await writeFile(resolve(evidence, 'helper-used.mjs'), await readFile(new URL('./android-device-health-repaired-v3.mjs', import.meta.url), 'utf8'));
await assertFrozen(); let actualSourcesFrozen = false; let businessLog = ''; let app, page, business, ownEmulatorJob, runJob, environment, noteId, original; const checks = [];
const command = (name, payload, active = scope) => ({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name, ...active, issuedAt: new Date().toISOString(), payload });
async function call(name, payload) { const result = await page.evaluate(({ name, command }) => window.everyonecode[name](command), { name, command: command(name === 'annotations' ? 'annotations.execute' : name + '.execute', payload) }); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; }
async function until(work, label, timeout = 120000) { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { const value = await work(); if (value) return value; } catch (e) { if(e.fatal) throw e; last = String(e); } await new Promise(r => setTimeout(r, 1500)); } throw new Error(label + ': ' + (last ?? 'timed out')); }
const panel = () => page.getByRole('region', { name: 'Android 设备与元素调试', exact: true });
const annotations = () => page.getByRole('region', { name: '对象备注与关联', exact: true });
async function capture(name) { await page.screenshot({ path: resolve(evidence, name) }); }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: samples.profile, TEMP: samples.directory, TMP: samples.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const state = await page.evaluate(() => window.everyonecode.storage()); if (JSON.stringify(state.scope) !== JSON.stringify(scope)) { const result = await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope }, state.scope)); assert.equal(result.ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
}
async function stopConfirmed(jobId) { await call('android', { action: 'stop', jobId }); await until(async () => ['cancelled','completed','failed'].includes((await call('android', { action: 'read', jobId })).job?.state), 'Confirm owned job terminal: ' + jobId, 90000); }
async function readyDevice() { const environment = (await call('android', { action: 'discover' })).environment; const found=environment.devices.find(d=>d.state==='device')?.serial; if(found)return found; const avd=environment.avds.find(n=>n==='EveryoneCode_API36'); assert.ok(avd); const planned=await call('android',{action:'prepare',kind:'launch-emulator',appPath:'.',avd}); ownEmulatorJob=planned.plan.spec.jobId; await call('android',{action:'authorize',jobId:ownEmulatorJob}); console.log('Owned emulator started/restarted'); return until(async()=>(await call('android',{action:'discover'})).environment.devices.find(d=>d.state==='device')?.serial,'Native device ready',180000); }
let importedHealth;
const noteBody = 'T031实际导入 Android 控件待关联备注 ' + evidence.split(/[\\/]/).at(-1);
try {
  business = start(process.execPath, ['tooling/android/native-business.mjs', resolve(samples.directory, 'imported-business')], { env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, USERPROFILE: process.env.USERPROFILE, TEMP: samples.directory, TMP: samples.directory } });
  business.stdout.on('data', b => { businessLog += b; }); business.stderr.on('data', b => { businessLog += b; });
  await until(async () => { if (business.exitCode !== null) { const failure = new Error('Owned business server exited: ' + businessLog.slice(-1000)); failure.fatal = true; throw failure; } return businessLog.includes('listening'); }, 'Owned real service ready');
  await launch(); environment = (await call('android', { action: 'discover' })).environment; const device = await readyDevice(); await deviceHealth(environment.adb, device, evidence, 'before-imported-run');
  const plan = await call('android', { action: 'prepare', kind: 'run', appPath: '.', device }); runJob = plan.plan.spec.jobId; await call('android', { action: 'authorize', jobId: runJob }); console.log('Actual imported Android run authorized');
  const tree = await until(async () => {
    const state = await call('android', { action: 'read', jobId: runJob });
    if (state.job?.state === 'failed') { const error = new Error('Imported native job failed: ' + state.events.slice(-8).map(e => JSON.stringify(e)).join('\n')); error.fatal = true; throw error; }
    const result = await page.evaluate(c => window.everyonecode.android(c), command('android.execute', { action: 'inspect', jobId: runJob, mode: 'select' }));
    return result.ok && result.value.nodes.some(n => n.label.startsWith('ElevatedButton') && n.location?.file.endsWith('/lib/main.dart')) && result.value;
  }, 'Actual imported native Inspector', 900000);
  const node = tree.nodes.find(n => n.label.startsWith('ElevatedButton') && n.location?.file.endsWith('/lib/main.dart'));
  const selected = await call('android', { action: 'inspect', jobId: runJob, mode: 'select', runtimeId: node.runtimeId }); assert.equal(selected.selection, undefined); assert.equal(selected.source.confidence, 'exact'); assert.equal(selected.source.symbolId, undefined); assert.equal(selected.source.path, 'lib/main.dart');
  await writeFile(resolve(evidence, 'actual-imported-selection.json'), JSON.stringify(selected, null, 2));
  const vm = await VmService.connect(await readFile(resolve(samples.imported.root, '.dart_tool/everyonecode-android', runJob, 'vm-uri.txt'), 'utf8'));
  try { const info = await vm.call('getVM'); assert.equal(info.operatingSystem.toLowerCase(), 'android'); await writeFile(resolve(evidence, 'native-vm.json'), JSON.stringify({ operatingSystem: info.operatingSystem, pid: info.pid, version: info.version, nativeAndroid: true }, null, 2)); } finally { vm.close(); }
  await panel().getByRole('button', { name: '读取 Android 状态与日志', exact: true }).click(); await panel().getByLabel('Android 历史任务', { exact: true }).selectOption(runJob); await panel().getByRole('button', { name: '查看所选对象备注与关联', exact: true }).click();
  await annotations().getByRole('note').filter({ hasText: '尚无可靠稳定身份' }).waitFor(); assert.equal(await annotations().getByLabel('备注目标', { exact: true }).inputValue(), '');
  await annotations().getByText('登记普通源码的页面检查范围', { exact: true }).click(); await annotations().getByLabel('页面范围名称', { exact: true }).fill('用户声明的 Imported 页面检查范围'); await annotations().getByLabel('页面范围路径', { exact: true }).fill('/user-inspection'); await annotations().getByRole('button', { name: '登记页面范围', exact: true }).click();
  await annotations().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor(); await annotations().getByLabel('对象备注', { exact: true }).fill(noteBody); await annotations().getByRole('button', { name: '保存对象备注', exact: true }).click(); await until(async () => await annotations().getByLabel('对象备注', { exact: true }).inputValue() === '', 'Imported pending note commit');
  const view = await call('annotations', { action: 'read' }), pending = view.notes.find(n => n.annotation.body === noteBody); original = pending.annotation; noteId = original.ref.stableId;
  assert.equal(pending.state, 'pending'); assert.equal(original.objects.length, 1); assert.equal(original.objects[0].kind, 'page'); assert.equal(original.annotationInfo.selection.stableId, undefined); assert.equal(original.annotationInfo.selection.runtimeId, selected.selected); assert.deepEqual(original.annotationInfo.selection.sources, [selected.source]); assert.equal(view.catalog.some(c => c.target.ref.kind === 'element'), false, 'no invented stable elements');
  importedHealth = await deviceHealth(environment.adb, device, evidence, 'imported-selected-note');
  await capture('Android-imported-unmapped-source-pending-note.png'); const frame = await promisify(execFile)(environment.adb, ['-s', device, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, windowsHide: true }); await writeFile(resolve(evidence, 'Android-imported-native-frame.png'), frame.stdout);
  checks.push({ name: 'real-imported-Flutter-native-Inspector-source-without-stable-ID-to-user-page-scope-and-pending-SQLite-note', result: 'passed', noteId, runtimeId: selected.selected, source: selected.source, health: importedHealth });
  await call('android', { action: 'inspect', jobId: runJob, mode: 'select' }); assert.equal((await call('annotations', { action: 'read', id: noteId })).notes.find(n => n.annotation.ref.stableId === noteId).state, 'pending');
  await stopConfirmed(runJob); runJob = undefined; if (ownEmulatorJob) { await stopConfirmed(ownEmulatorJob); ownEmulatorJob = undefined; }
  await app.close(); app = undefined; await launch(); const reopened = await call('annotations', { action: 'read', id: noteId }); assert.deepEqual(reopened.current, original); assert.equal(reopened.notes.find(n => n.annotation.ref.stableId === noteId).state, 'pending');
  checks.push({ name: 'actual-imported-native-refresh-and-full-client-reopen-preserves-pending-and-original-runtime-source', result: 'passed' }); await capture('Android-imported-reopened-pending.png');
  await assertFrozen(); actualSourcesFrozen = true;
} catch (error) { console.error(String(error)); process.exitCode = 1; checks.push({ name: 'native-imported-Android-check-failed', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'Android-imported-failure.png') }).catch(() => {}); }
finally {
  if (page && !page.isClosed()) for (const jobId of [runJob, ownEmulatorJob].filter(Boolean)) await call('android', { action: 'stop', jobId }).catch(() => {});
  await app?.close(); if (business) await stop(business); await writeFile(resolve(evidence, 'business-process.log'), businessLog);
  await writeFile(resolve(evidence, 'android-annotations.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', nativeAndroid: true, importedOrdinarySource: true, sandboxed: true, localBaselineVerification: verification.evidence, actualSourcesFrozen, actualSourceManifest: sourceManifestPath, samples: samples.directory, environment, checks, noteId, health: importedHealth, note: 'Actual imported ordinary Flutter source, Android VM/Inspector, AST source location, explicit user page declaration, Electron UI and SQLite. No stable element ID invented. No Apple result.' }, null, 2));
}
