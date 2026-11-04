import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { start, stop } from '../../../tooling/process.mjs';
import { configureAndroidEnvironment } from '../../../tooling/android/environment.mjs';
import { discoveryEnvironment } from '../../../packages/mobile-runtime/dist/android/environment.js';
import { deviceHealth } from './android-device-health-isolated.mjs';

const execute = promisify(execFile); const configuration = JSON.parse(await readFile('artifacts/evidence/T031/android-boot-repair/configuration/configuration.json', 'utf8')); const avd = configuration.profiles[0];
configureAndroidEnvironment(process.cwd());
const previous = JSON.parse(await readFile('artifacts/evidence/T031/native-environment.json', 'utf8'));
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T031/android-boot-repair/diagnostic-5-host-gles');
await mkdir(evidence, { recursive: true });
const env = { ...discoveryEnvironment(previous.environment.emulator), ANDROID_AVD_HOME: avd.avdHome, ANDROID_USER_HOME: avd.userHome, ANDROID_EMULATOR_HOME: avd.userHome };
const serial = 'emulator-5560', mode = process.argv[2] ?? 'configured-windowed';
const args = ['-avd', avd.name, '-port', '5560', '-verbose', '-show-kernel'];
const existing = await execute(previous.environment.adb, ['devices', '-l'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
assert.ok(!existing.stdout.includes(serial), 'Never take over an existing device');
const child = start(previous.environment.emulator, args, { env });
const started = Date.now(); let output = '', onlineAt, completeAt, lastCollected = 0, lastProgress = 0, health, failure;
const observations = [];
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk.toString().replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[public-key-omitted]'); });
child.on('error', error => { failure = String(error); });
await writeFile(resolve(evidence, 'launch.json'), JSON.stringify({ recordedAt: new Date().toISOString(), mode, pid: child.pid, executable: previous.environment.emulator, args, avd, diagnosticOnly: true }, null, 2));
console.log(JSON.stringify({ diagnostic: mode, pid: child.pid, serial }));
const adb = async args => (await execute(previous.environment.adb, ['-s', serial, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 8 * 1024 * 1024, windowsHide: true })).stdout;
try {
  while (Date.now() - started < 300000) {
    assert.equal(child.exitCode, null, 'Owned emulator exited during diagnostic');
    assert.equal(child.signalCode, null);
    let state, boot = '';
    try { state = (await adb(['get-state'])).trim(); if (state === 'device') { onlineAt ??= Date.now(); boot = (await adb(['shell', 'getprop', 'sys.boot_completed'])).trim(); } } catch (error) { state = String(error).slice(0, 200); }
    observations.push({ elapsedMs: Date.now() - started, onlineElapsedMs: onlineAt ? Date.now() - onlineAt : null, state, boot });
    if (Date.now() - lastProgress >= 15000) { console.log(JSON.stringify(observations.at(-1))); lastProgress = Date.now(); }
    await writeFile(resolve(evidence, 'emulator.log'), output);
    await writeFile(resolve(evidence, 'observations.json'), JSON.stringify(observations, null, 2));
    if (state === 'device' && Date.now() - lastCollected >= 30000) {
      try { await writeFile(resolve(evidence, 'logcat-' + Math.floor((Date.now() - started) / 1000) + '.log'), await adb(['logcat', '-d', '-b', 'all', '-t', '1200'])); } catch { /* keep actual state observations */ }
      lastCollected = Date.now();
    }
    if (boot === '1') { completeAt = Date.now(); break; }
    if (onlineAt && Date.now() - onlineAt > 120000) throw new Error('Boot incomplete at original 120-second online health gate');
    await new Promise(accept => setTimeout(accept, 2000));
  }
  assert.ok(completeAt, 'Diagnostic startup did not complete');
  await writeFile(resolve(evidence, 'historical-system-app-anr.txt'), await adb(['shell', 'dumpsys', 'dropbox', '--print', 'system_app_anr']));
  health = await deviceHealth(previous.environment.adb, serial, evidence, 'diagnostic');
  const frame = await execute(previous.environment.adb, ['-s', serial, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 15000, maxBuffer: 20 * 1024 * 1024, windowsHide: true });
  await writeFile(resolve(evidence, 'native-frame.png'), frame.stdout);
} catch (error) { failure = String(error); process.exitCode = 1; console.log(JSON.stringify({ failure })); }
finally {
  if (onlineAt) {
    for (const [name, args] of [['final-logcat.log', ['logcat', '-d', '-b', 'all', '-t', '2500']], ['services.txt', ['shell', 'service', 'list']], ['boot-properties.txt', ['shell', 'getprop']]]) try { await writeFile(resolve(evidence, name), await adb(args)); } catch { /* diagnostic may be disconnected */ }
    try { await adb(['emu', 'kill']); } catch { /* stop only our own process tree below */ }
  }
  await stop(child);
  await writeFile(resolve(evidence, 'emulator.log'), output);
  const result = { recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', diagnosticOnly: true, mode, nativeAndroid: true, started, totalElapsedMs: completeAt ? completeAt - started : null, onlineToBootMs: completeAt && onlineAt ? completeAt - onlineAt : null, originalOnlineBootLimitMs: 120000, observations, health, failure };
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ result: result.result, onlineToBootMs: result.onlineToBootMs, totalElapsedMs: result.totalElapsedMs, evidence }));
}
