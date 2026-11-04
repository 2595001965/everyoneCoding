import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { configureAndroidEnvironment } from '../../../tooling/android/environment.mjs';
import { sdk } from '../../../packages/codegen-flutter/dist/index.js';
import { discover, discoveryEnvironment } from '../../../packages/mobile-runtime/dist/android/environment.js';
import { root, run, start, stop } from '../../../tooling/process.mjs';
delete process.env.T038_MODEL_KEY; configureAndroidEnvironment(root);
const product = JSON.parse(await readFile(resolve(process.argv[2]), 'utf8')), mobile = resolve(product.source, 'mobile'), evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T038/mobile-' + Date.now()); await mkdir(evidence, { recursive: true });
const checks = []; let business, emulator, businessLog = '', emulatorLog = '', environment, nativeAttempted = false;
const hash = data => createHash('sha256').update(data).digest('hex');
async function step(name, executable, args, cwd = mobile, env = process.env, timeout = 900000) { const r = await run(executable, args, { cwd, env, timeout, echo: false }); await writeFile(resolve(evidence, name + '.log'), r.output); checks.push({ name, result: r.exitCode === 0 ? 'passed' : 'failed', exitCode: r.exitCode }); console.log(name + ': ' + r.exitCode); assert.equal(r.exitCode, 0, name + ': ' + r.output.slice(-1200)); return r; }
async function until(work, timeout) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await work()) return; } catch { /* actual readiness is required */ } await new Promise(r => setTimeout(r, 1000)); } throw new Error('Native readiness timed out'); }
try {
  for (const f of product.files) assert.equal(hash(await readFile(resolve(product.source, f.path))), f.sha256, 'Generated source changed before mobile verification: ' + f.path);
  const tool = await sdk(); environment = await discover(); assert.ok(environment.sdk && environment.java && environment.adb && environment.emulator);
  const git = execFileSync('where.exe', ['git'], { windowsHide: true, encoding: 'utf8' }).trim().split(/\r?\n/)[0], powershell = resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const flutter = async (name, args) => step(name, powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'tooling/android/run-tool.ps1'), '-Mode', 'Flutter', '-SdkRoot', tool.root, '-AndroidRoot', environment.sdk, '-JavaRoot', resolve(environment.java, '../..'), '-GitExe', git, '-ArgumentsBase64', Buffer.from(JSON.stringify(args)).toString('base64')]);
  await mkdir(resolve(mobile, 'test'), { recursive: true }); await mkdir(resolve(mobile, 'integration_test'), { recursive: true });
  await writeFile(resolve(mobile, 'test/t038_submit_test.dart'), await readFile(resolve(root, 'tests/fixtures/implementation-mobile.dart'))); await writeFile(resolve(mobile, 'integration_test/t038_submit_test.dart'), await readFile(resolve(root, 'artifacts/evidence/T038/implementation-native-rule.dart')));
  const specPath = resolve(mobile, 'pubspec.yaml'), spec = await readFile(specPath, 'utf8'); if (!spec.includes('  integration_test:')) await writeFile(specPath, spec.replace('dev_dependencies:', 'dev_dependencies:\n  integration_test:\n    sdk: flutter'));
  const gradlePath = resolve(mobile, 'android/app/build.gradle.kts'), gradle = await readFile(gradlePath, 'utf8'); await writeFile(gradlePath, gradle.replaceAll('com.example.everyonecode_mobile', 'com.everyonecode.t038'));
  const activityPath = resolve(mobile, 'android/app/src/main/kotlin/com/example/everyonecode_mobile/MainActivity.kt'), activity = await readFile(activityPath, 'utf8'); await writeFile(activityPath, activity.replace('package com.example.everyonecode_mobile', 'package com.everyonecode.t038'));
  await flutter('pub-get', ['pub', 'get']);
  // Analyze the generated module and its actual tests; template unused examples
  // remain separate and are not silently removed to make analysis pass.
  await flutter('analyze-generated', ['analyze', 'lib/submit.dart', 'lib/main.dart', 'test/t038_submit_test.dart', 'integration_test/t038_submit_test.dart']);
  business = start(process.execPath, ['backend/main.mjs'], { cwd: product.source }); business.stdout.on('data', b => { businessLog += b; }); business.stderr.on('data', b => { businessLog += b; }); await until(async () => businessLog.includes('T038_BUSINESS_READY') && (await fetch('http://127.0.0.1:43138/health/live')).ok, 30000);
  await flutter('actual-widget-http', ['test', 'test/t038_submit_test.dart', '--reporter', 'expanded']);
  let items = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.ok(items.some(i => i.title.startsWith('T038 Flutter android '))); assert.ok(items.some(i => i.title.startsWith('T038 Flutter iOS '))); checks.push({ name: 'Flutter-Android-and-iOS-widget-policies-both-posted-to-real-SQLite', result: 'passed', native: false });
  if (process.argv.includes('--native-android')) {
    const serial = 'emulator-5562'; assert.ok(!environment.devices.some(d => d.serial === serial), 'Do not take over an existing emulator'); const avd = environment.avds.find(n => n === 'EveryoneCode_API36'); assert.ok(avd, 'Known configured AVD required');
    emulator = start(environment.emulator, ['-avd', avd, '-port', '5562', '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(environment.emulator) }); for (const s of [emulator.stdout, emulator.stderr]) s.on('data', b => { emulatorLog += b; });
    await writeFile(resolve(evidence, 'owned-emulator.json'), JSON.stringify({ pid: emulator.pid, serial, avd, readOnly: true, snapshotSave: false }, null, 2));
    await until(async () => { const d = await discover(); if (!d.devices.some(d => d.serial === serial && d.state === 'device')) return false; const r = await run(environment.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 240000);
    nativeAttempted = true;
    await flutter('native-android-submit', ['test', 'integration_test/t038_submit_test.dart', '-d', serial, '--reporter', 'expanded', '--timeout', '5m']);
    items = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.ok(items.some(i => i.title.startsWith('T038 Native Android '))); checks.push({ name: 'actual-Android-OS-widget-submit-real-backend-and-preserved-failed-input', result: 'passed', serial, items: items.filter(i => i.title.startsWith('T038 Native Android ')) });
  }
  await writeFile(resolve(evidence, 'backend-records.json'), JSON.stringify(items, null, 2));
} catch (e) { process.exitCode = 1; checks.push({ name: 'failure', result: 'failed', reason: String(e) }); console.error(e); }
finally {
  if (emulator && environment) {
    const logcat = await run(environment.adb, ['-s', 'emulator-5562', 'logcat', '-d'], { timeout: 10000, echo: false }); await writeFile(resolve(evidence, 'native-logcat.log'), logcat.output.slice(-1500000));
    await run(environment.adb, ['-s', 'emulator-5562', 'shell', 'screencap', '-p', '/sdcard/t038-submit.png'], { timeout: 10000, echo: false });
    await run(environment.adb, ['-s', 'emulator-5562', 'pull', '/sdcard/t038-submit.png', resolve(evidence, 'native-submit.png')], { timeout: 10000, echo: false });
    await stop(emulator);
  }
  if (business) await stop(business); await writeFile(resolve(evidence, 'emulator.log'), emulatorLog.replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')); await writeFile(resolve(evidence, 'business.log'), businessLog); await writeFile(resolve(evidence, 'mobile-verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', source: product.source, environment, checks, nativeAndroid: checks.some(c => c.name.startsWith('actual-Android-OS') && c.result === 'passed') ? 'passed' : nativeAttempted ? 'failed' : 'not_run', nativeIOS: 'not_run', releaseReady: false }, null, 2));
}
