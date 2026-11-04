import { deviceHealth } from './android-device-health.mjs';
import assert from 'node:assert/strict';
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
const samples = JSON.parse(await readFile('C:/Users/hdl/EveryoneCode-T031/native/current-samples.json', 'utf8')), scope = samples.generated.scope;
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T031/actual-android-health'); await mkdir(evidence, { recursive: true });
const verification = JSON.parse(await readFile(process.env.EVERYONECODE_NATIVE_LOCAL_BASELINE ?? 'artifacts/evidence/T031/current-verification.json', 'utf8')); assert.equal(verification.localResult, 'passed');
const sourceManifestPath = process.env.EVERYONECODE_NATIVE_SOURCE_MANIFEST ?? resolve(verification.evidence, 'sources-after.json'); const sourceManifest = JSON.parse(await readFile(sourceManifestPath, 'utf8'));
async function assertFrozen() { for (const s of sourceManifest) assert.equal(createHash('sha256').update(await readFile(s.path)).digest('hex'), s.sha256, s.path); }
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
async function startRun(device) {
  const planned = await call('android', { action: 'prepare', kind: 'run', appPath: '.', device }); runJob = planned.plan.spec.jobId;
  await writeFile(resolve(evidence, 'run-plan-' + runJob + '.json'), JSON.stringify(planned, null, 2)); await call('android', { action: 'authorize', jobId: runJob }); console.log('Actual Android run authorized: ' + runJob);
  const connected = await until(async () => {
    const view = await call('android', { action: 'read', jobId: runJob });
    await writeFile(resolve(evidence, 'running-latest.json'), JSON.stringify(view, null, 2));
    if (view.job?.state === 'failed') { const failure = new Error(view.events.map(e => JSON.stringify(e)).join('\n').slice(-10000)); failure.fatal = true; throw failure; }
    const inspected = await page.evaluate(c => window.everyonecode.android(c), command('android.execute', { action: 'inspect', jobId: runJob, mode: 'select', pageId: samples.generated.ids.page }));
    return inspected.ok && inspected.value.nodes.some(n => n.label.includes(samples.generated.ids.submit)) ? inspected.value : undefined;
  }, 'Native debug VM/tree', 900000);
  const node = connected.nodes.find(n => n.label.includes(samples.generated.ids.submit));
  const selected = await call('android', { action: 'inspect', jobId: runJob, mode: 'select', pageId: samples.generated.ids.page, runtimeId: node.runtimeId });
  assert.equal(selected.selection?.confidence, 'exact'); assert.equal(selected.selection.stableId, samples.generated.ids.submit);
  const vm = await VmService.connect(await readFile(resolve(samples.generated.root, '.dart_tool/everyonecode-android', runJob, 'vm-uri.txt'), 'utf8'));
  try { const info = await vm.call('getVM'); assert.equal(info.operatingSystem.toLowerCase(), 'android'); await writeFile(resolve(evidence, 'native-vm-' + runJob + '.json'), JSON.stringify({ recordedAt: new Date().toISOString(), operatingSystem: info.operatingSystem, pid: info.pid, targetCPU: info.targetCPU, version: info.version, nativeAndroid: true }, null, 2)); } finally { vm.close(); }
  await panel().getByRole('button', { name: '读取 Android 状态与日志', exact: true }).click();
  await panel().getByLabel('Android 历史任务', { exact: true }).selectOption(runJob);
  await panel().getByRole('button', { name: '查看所选对象备注与关联', exact: true }).click();
  await until(async () => await annotations().getByLabel('备注目标', { exact: true }).inputValue() === 'element:' + samples.generated.ids.submit, 'Native selection to actual object panel');
  await writeFile(resolve(evidence, 'selected-' + runJob + '.json'), JSON.stringify(selected, null, 2)); return selected;
}
let health;
try {
  business = start(process.execPath, ['tooling/android/native-business.mjs', resolve(samples.directory, 'health-business')], { env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, USERPROFILE: process.env.USERPROFILE, TEMP: samples.directory, TMP: samples.directory } });
  business.stdout.on('data', b => { businessLog += b; }); business.stderr.on('data', b => { businessLog += b; });
  await until(async () => { if (business.exitCode !== null) { const error = new Error('Owned service failed: ' + businessLog); error.fatal = true; throw error; } return businessLog.includes('listening'); }, 'Health proof real service');
  await launch(); environment = (await call('android', { action: 'discover' })).environment; const device = await readyDevice();
  await deviceHealth(environment.adb, device, evidence, 'before-run'); await startRun(device);
  const previous = JSON.parse(await readFile('artifacts/evidence/T031/actual-android-attempt-3/android-annotations.json', 'utf8')); noteId = previous.noteId;
  const view = await call('annotations', { action: 'read', id: noteId }); assert.equal(view.notes.find(n => n.annotation.ref.stableId === noteId).state, 'associated'); assert.equal(view.current.objects[0].stableId, samples.generated.ids.submit);
  health = await deviceHealth(environment.adb, device, evidence, 'selected-note');
  await capture('Android-clean-native-note-inspector.png'); const frame = await promisify(execFile)(environment.adb, ['-s', device, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, windowsHide: true }); await writeFile(resolve(evidence, 'Android-clean-native-frame.png'), frame.stdout);
  checks.push({ name: 'generated-real-native-Inspector-rerun-retains-original-note-with-boot-complete-and-no-SystemUI-ANR-or-crash-dialog', result: 'passed', noteId, health });
  await stopConfirmed(runJob); runJob = undefined; if (ownEmulatorJob) { await stopConfirmed(ownEmulatorJob); ownEmulatorJob = undefined; } await assertFrozen(); actualSourcesFrozen = true;
} catch (error) { console.error(String(error)); process.exitCode = 1; checks.push({ name: 'native-health-check-failed', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'Android-health-failure.png') }).catch(() => {}); }
finally {
  if (page && !page.isClosed()) for (const jobId of [runJob, ownEmulatorJob].filter(Boolean)) await call('android', { action: 'stop', jobId }).catch(() => {});
  await app?.close(); if (business) await stop(business); await writeFile(resolve(evidence, 'android-health.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', nativeAndroid: true, actualSourcesFrozen, actualSourceManifest: sourceManifestPath, samples: samples.directory, health, checks, noteId }, null, 2));
}
