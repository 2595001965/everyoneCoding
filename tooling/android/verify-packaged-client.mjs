import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, cp, stat, readdir } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { runtimePathsConfigSchema } from '../../packages/contracts/dist/index.js';
import { launchInstalledClient } from '../../tests/reliability/installed-client.mjs';
import { root, run, start, stop } from '../process.mjs';
import { configureAndroidEnvironment } from './environment.mjs';
import { discover, discoveryEnvironment } from '../../packages/mobile-runtime/dist/android/environment.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';

const [executableArgument, packageArgument, fixtureArgument] = process.argv.slice(2);
assert.ok(executableArgument && packageArgument && fixtureArgument, 'Usage: verify-packaged-client.mjs <exact-installed-or-unpacked-EXE> <package-output-directory> <prepared-fixture.json>');
const executablePath = resolve(executableArgument), packageRoot = resolve(packageArgument), installedRoot = dirname(executablePath), sha = b => createHash('sha256').update(b).digest('hex');
const stamp = new Date().toISOString().replace(/[:.]/g, '-'), out = resolve(root, 'artifacts/evidence/T028/packaged-client', stamp); await mkdir(out, { recursive: true });
const sourceBuild = JSON.parse(await readFile(resolve(packageRoot, 'source-build.json'), 'utf8')), payload = JSON.parse(await readFile(resolve(packageRoot, 'payload-sha256.json'), 'utf8'));
const payloadBefore = [];
for (const file of payload) { const path = resolve(installedRoot, file.path), part = relative(installedRoot, path); assert.ok(part && !isAbsolute(part) && part !== '..' && !part.startsWith('..\\') && !part.startsWith('../'), 'Payload fingerprint escapes the exact image root'); const actual = sha(await readFile(path)); assert.equal(actual, file.sha256, 'Actual packaged image differs: ' + file.path); payloadBefore.push({ path: file.path, sha256: actual }); }
assert.ok(sourceBuild.nativeResources.some(f => f.path.endsWith('/runtime/native/windows-job.ps1')));
assert.ok(sourceBuild.nativeResources.some(f => f.path.endsWith('/tooling/dart/native/bridge.exe')));
const fixture = JSON.parse(await readFile(resolve(fixtureArgument), 'utf8')); assert.equal(fixture.format, 'everyonecode.packaged-native-fixture'); assert.equal(fixture.schemaVersion, 1);
const { directory, profile, workspace, scope } = fixture, sdkConfig = runtimePathsConfigSchema.parse(fixture.sdkConfig), sample = { ids: fixture.ids };
const isolatedParent = resolve(process.env.USERPROFILE, 'EveryoneCode-packaged-native'), isolatedRelative = relative(isolatedParent, resolve(directory)); assert.ok(isolatedRelative && !isAbsolute(isolatedRelative) && !isolatedRelative.startsWith('..'), 'Only the prepared owned isolated fixture is accepted');
assert.deepEqual(await readdir(workspace), [], 'From-zero packaged generation must begin in the prepared empty workspace; never overwrite a previous run');
const files = new Set(), checks = []; let client, page, emulator, business, env, jobId, failure, emulatorLog = '', businessLog = ''; const serial = 'emulator-5572';
async function save(name, value) { const path = resolve(out, name); await writeFile(path, JSON.stringify(value, null, 2) + '\n'); files.add(path); return path; }
async function until(work, timeout = 180000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await work(); if (value) return value; await new Promise(a => setTimeout(a, 1000)); } throw new Error('Actual packaged client readiness timed out'); }
function command(name, payload, target = scope) { return { protocolVersion: { major: 1, minor: 0 }, name, commandId: randomUUID(), correlation: { requestId: randomUUID() }, ...target, issuedAt: new Date().toISOString(), payload }; }
async function api(method, name, payload) { const r = await page.evaluate(({ method, command }) => window.everyonecode[method](command), { method, command: command(name, payload) }); assert.equal(r.ok, true, JSON.stringify(r)); return r.value; }
async function android(payload) { return api('android', 'android.execute', payload); }
async function nativeClose(label) {
  if (!client) return; const current = client; client = undefined; const pid = current.process().pid;
  const closing = current.close();
  const script = '$ErrorActionPreference="Stop";$p=Get-Process -Id ([int]$env:EC_NATIVE_PID);if($p.Path -ne $env:EC_NATIVE_IMAGE){throw "Exact native image changed"};if(-not $p.CloseMainWindow()){throw "Native WM_CLOSE was not delivered"};[pscustomobject]@{pid=$p.Id;image=$p.Path;method="Windows CloseMainWindow / WM_CLOSE"}|ConvertTo-Json -Compress';
  const result = await run(resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { echo: false, env: { ...process.env, EC_NATIVE_PID: String(pid), EC_NATIVE_IMAGE: executablePath }, timeout: 30000 });
  await save(label + '-native-close-command.json', { command: result.command, exitCode: result.exitCode, output: result.output, meaning: 'Actual native WM_CLOSE for this exact owned image/PID; no Node evaluator, app.quit replacement or process kill' }); assert.equal(result.exitCode, 0, result.output); await closing;
}
try {
  await save('package-source-and-payload.json', { executablePath, packageRoot, sourceBuild, payloadBefore, profile, workspace, scope, schema: 'packaged-resource-and-current-consumer-acceptance', mainDebugger: false, signing: 'unsigned-internal', publication: 'not_run' });
  const childEnv = {}; for (const key of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PATH','PATHEXT','ComSpec','HOMEDRIVE','HOMEPATH']) if (process.env[key]) childEnv[key] = process.env[key]; childEnv.EVERYONECODE_USER_DATA = profile;
  for (const key of Object.keys(sdkConfig.values)) assert.equal(childEnv[key], undefined, 'Packaged SDK must come from the saved user profile');
  client = await launchInstalledClient({ executablePath, env: childEnv, cwd: directory, evidence: out, label: 'packaged-native-1' }); page = client.page; page.setDefaultTimeout(60000);
  const release = await page.evaluate(() => window.everyonecode.release({ action: 'status' })); assert.equal(release.packaged, true); await save('actual-packaged-status.json', release);
  const active = (await page.evaluate(() => window.everyonecode.storage())).scope; const scoped = await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope }, active)); assert.equal(scoped.ok, true); await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const paths = await api('runtimePaths', 'runtimepaths.execute', { action: 'read' }); assert.equal(paths.restartRequired, false); for (const [key, value] of Object.entries(sdkConfig.values)) assert.equal(paths.active[key].toLowerCase(), value.toLowerCase()); await save('actual-profile-sdk-active.json', paths);
  const plan = await api('flutter', 'flutter.execute', { action: 'plan', designId: fixture.designId, expectedVersion: fixture.expectedVersion }); assert.equal(plan.ready, true, JSON.stringify(plan.diagnostics)); await save('packaged-generation-plan.json', plan);
  const applied = await api('flutter', 'flutter.execute', { action: 'apply', planId: plan.planId }); await save('packaged-generated.json', applied); assert.ok((await stat(resolve(workspace, 'lib/main.dart'))).isFile());
  checks.push({ name: 'actual-packaged-main-profile-SDK-and-from-zero-verified-native-AOT-generation', result: 'passed' });
  // This is an isolated debug acceptance network configuration, never a global
  // TLS bypass or a claim of production-ready cleartext release deployment.
  const manifestPath = resolve(workspace, 'android/app/src/main/AndroidManifest.xml'), manifest = await readFile(manifestPath, 'utf8'); if (!manifest.includes('usesCleartextTraffic')) await writeFile(manifestPath, manifest.replace('<application', '<application android:usesCleartextTraffic="true"'));
  await cp(resolve(root, 'artifacts/tools/dart-pub-cache'), resolve(workspace, '.dart_tool/pub-cache'), { recursive: true });
  const propertiesPath = resolve(workspace, 'android/gradle.properties'); await writeFile(propertiesPath, (await readFile(propertiesPath, 'utf8')).replace(/^org\.gradle\.jvmargs=(.*)$/m, 'org.gradle.jvmargs=$1 -Djavax.net.ssl.trustStore=NONE -Djavax.net.ssl.trustStoreType=Windows-ROOT'));
  for (const kind of ['install', 'analyze']) {
    const operation = await api('flutter', 'flutter.execute', { action: 'prepare-operation', kind }); await save('packaged-' + kind + '-plan.json', operation); await api('flutter', 'flutter.execute', { action: 'authorize-operation', jobId: operation.jobId });
    const done = await until(async () => { const v = await api('flutter', 'flutter.execute', { action: 'operation-status', jobId: operation.jobId }); const job = v.runtime?.jobs.find(j => j.spec.jobId === operation.jobId); return job && !['running','queued'].includes(job.state) ? v : false; }, 1200000); const job = done.runtime.jobs.find(j => j.spec.jobId === operation.jobId); assert.equal(job.state, 'completed', JSON.stringify(job)); assert.equal(job.steps[0].exitCode, 0); await save('packaged-' + kind + '-result.json', done);
  }
  checks.push({ name: 'actual-packaged-Windows-JobObject-helper-Flutter-pub-and-analyze', result: 'passed' });
  configureAndroidEnvironment(root); env = await discover(); assert.ok(env.emulator && env.adb && env.avds.includes('EveryoneCode_API36')); assert.ok(!env.devices.some(d => d.serial === serial));
  emulator = start(env.emulator, ['-avd', 'EveryoneCode_API36', '-port', '5572', '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(env.emulator) }); for (const s of [emulator.stdout, emulator.stderr]) s.on('data', b => { emulatorLog += b; }); await save('owned-emulator.json', { pid: emulator.pid, serial, readOnly: true, noSnapshotSave: true });
  await until(async () => { const r = await run(env.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 300000);
  business = start(process.execPath, ['tooling/android/native-business.mjs', resolve(directory, 'business')]); for (const s of [business.stdout, business.stderr]) s.on('data', b => { businessLog += b; }); await until(async () => businessLog.includes('persisted') && (await fetch('http://127.0.0.1:43128/items')).ok, 30000);
  await android({ action: 'discover' }); const runPlan = await android({ action: 'prepare', kind: 'run', appPath: '.', device: serial }); jobId = runPlan.plan.spec.jobId; await save('packaged-native-run-plan.json', runPlan); assert.ok(runPlan.plan.commands[0].argv.some(a => a.toLowerCase().startsWith(installedRoot.toLowerCase()) && a.endsWith('run-tool.ps1'))); await android({ action: 'authorize', jobId });
  let mapped = await until(async () => { const r = await page.evaluate(c => window.everyonecode.android(c), command('android.execute', { action: 'inspect', jobId, mode: 'run' })); if (!r.ok) { const v = await android({ action: 'read', jobId }); if (v.job && !['running','queued'].includes(v.job.state)) throw Error('Packaged native job failed: ' + JSON.stringify(v.job)); return false; } return r.value.connection === 'connected' ? r.value : false; }, 1200000);
  const node = mapped.nodes.find(n => n.label.includes(sample.ids.submit)); assert.ok(node); mapped = await android({ action: 'inspect', jobId, mode: 'select', runtimeId: node.runtimeId, pageId: sample.ids.page }); assert.equal(mapped.source?.confidence, 'exact'); assert.equal(mapped.selection?.stableId, sample.ids.submit); await save('packaged-native-AOT-Inspector-source-map.json', mapped);
  checks.push({ name: 'actual-packaged-Android-run-and-native-AOT-backed-stable-Dart-mapping', result: 'passed' });
  await android({ action: 'stop', jobId }); jobId = undefined; await page.screenshot({ path: resolve(out, 'packaged-client.png') }); files.add(resolve(out, 'packaged-client.png')); await nativeClose('packaged-native-1');
} catch (error) { failure = error; console.error(String(error)); if (page) { const p = resolve(out, 'failure.png'); await page.screenshot({ path: p }).then(() => files.add(p)).catch(() => {}); } }
finally {
  if (jobId && page) await android({ action: 'stop', jobId }).catch(() => {}); if (client) await nativeClose('packaged-native-finally').catch(() => {}); if (emulator) await stop(emulator); if (business) await stop(business);
  for (const [name, text] of [['emulator.log', emulatorLog.replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')], ['business.log', businessLog]]) { const p = resolve(out, name); await writeFile(p, redactLog(text)); files.add(p); }
  const after = []; for (const f of payloadBefore) after.push({ path: f.path, sha256: sha(await readFile(resolve(installedRoot, f.path))) }); const frozen = JSON.stringify(after) === JSON.stringify(payloadBefore); if (!frozen && !failure) failure = Error('Actual packaged payload changed during consumer verification'); await save('payload-after.json', after);
  const artifacts = []; for (const path of files) artifacts.push({ path, sha256: sha(await readFile(path)) }); await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', executablePath, packageRoot, profile, workspace, mainDebugger: false, rendererCDP: true, SDKEnvironmentInjected: false, sdkProfileApplied: true, payloadFrozen: frozen, nativeAndroid: checks.some(c => c.name.includes('Android-run')), checks, files: artifacts, error: failure ? String(failure) : undefined, publication: 'not_run', productionSigning: 'not_run' }, null, 2)); console.log(JSON.stringify({ result: failure ? 'failed' : 'passed', out, checks: checks.length, payloadFrozen: frozen }));
}
if (failure) process.exitCode = 1;
