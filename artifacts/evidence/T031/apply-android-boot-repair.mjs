import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, realpath, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configureAndroidEnvironment } from '../../../tooling/android/environment.mjs';

configureAndroidEnvironment(process.cwd());
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = resolve('artifacts/evidence/T031/android-boot-repair/configuration');
await mkdir(evidence); // A repair always preserves a new, non-overwritten backup.
const execute = promisify(execFile);
const live = (await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(emulator|qemu-system-x86_64(?:-headless)?)\\.exe$' } | Select-Object ProcessId,Name) | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true, timeout: 15000 })).stdout.trim();
assert.ok(live === '' || live === '[]', 'Stop actual emulator processes before editing SDK configuration; never kill unrelated processes');
const isolated = JSON.parse(await readFile('artifacts/evidence/T031/isolated-avd.json', 'utf8'));
assert.ok(process.env.ANDROID_USER_HOME && process.env.ANDROID_AVD_HOME);
const profiles = [
  { kind: 'configured-workspace-Android', userHome: await realpath(process.env.ANDROID_USER_HOME), avdHome: await realpath(process.env.ANDROID_AVD_HOME), name: 'EveryoneCode_API36' },
  { kind: 'T031-isolated-Android', userHome: await realpath(isolated.userHome), avdHome: await realpath(isolated.avdHome), name: isolated.name }
];
const options = { 'hw.gpu.enabled': 'yes', 'hw.gpu.mode': 'swiftshader', 'hw.ramSize': '3072', 'hw.cpu.ncore': '4', 'fastboot.forceColdBoot': 'yes', 'fastboot.forceFastBoot': 'no', 'fastboot.forceChosenSnapshotBoot': 'no' };
const changes = [];
function update(text, entries) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  for (const [key, value] of Object.entries(entries)) {
    const expression = new RegExp('^' + key.replaceAll('.', '\\.') + '\\s*=.*$', 'gm');
    const matches = text.match(expression) ?? []; assert.ok(matches.length <= 1, 'Ambiguous duplicate SDK config key: ' + key);
    text = matches.length ? text.replace(expression, key + '=' + value) : text + (text.endsWith('\n') || !text ? '' : newline) + key + '=' + value + newline;
  }
  return text;
}
for (const [index, profile] of profiles.entries()) {
  for (const [name, path, entries, optional] of [
    ['advancedFeatures.ini', resolve(profile.userHome, 'advancedFeatures.ini'), { Vulkan: 'off' }, true],
    ['config.ini', resolve(profile.avdHome, profile.name + '.avd/config.ini'), options, false]
  ]) {
    let before;
    try { before = await readFile(path); } catch (error) { if (!optional || error.code !== 'ENOENT') throw error; }
    const after = Buffer.from(update(before?.toString('utf8') ?? '# EveryoneCode local Android boot compatibility; prior settings are backed up.\n', entries));
    const backup = before ? resolve(evidence, index + '-' + name + '.before') : null;
    if (before) await copyFile(path, backup, constants.COPYFILE_EXCL);
    const now = await readFile(path).catch(error => { if (error.code === 'ENOENT' && !before) return; throw error; });
    assert.equal(now ? digest(now) : null, before ? digest(before) : null, 'Concurrent SDK config edit detected: ' + path);
    if (!before) await writeFile(path, after, { flag: 'wx' }); else await writeFile(path, after);
    await writeFile(resolve(evidence, index + '-' + name + '.after'), after, { flag: 'wx' });
    changes.push({ profile: profile.kind, path, existedBefore: Boolean(before), backup, beforeSha256: before ? digest(before) : null, afterSha256: digest(after), changedKeys: entries });
  }
}
const result = { recordedAt: new Date().toISOString(), profiles, changes, emulatorProcessesWereStopped: true, rootEnvUnchanged: true, userDataAndSnapshotsDeleted: false, productionSourcesChanged: false, reason: 'Explicit Vulkan override avoids emulator auto-enabling the Vulkan path that reproduced System UI ANR. SwiftShader GLES and cold boot retain a real API36 device, its data, native display and app runtime.' };
await writeFile(resolve(evidence, 'configuration.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ profiles: profiles.map(profile => ({ kind: profile.kind, avd: profile.name })), changedFiles: changes.length, evidence }));
