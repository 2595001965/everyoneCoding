import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const verification = JSON.parse(await readFile('artifacts/evidence/T031/current-verification.json', 'utf8'));
const sources = JSON.parse(await readFile(resolve(verification.evidence, 'sources-after.json'), 'utf8'));
assert.equal(verification.localResult, 'passed');
for (const source of sources) assert.equal(digest(await readFile(source.path)), source.sha256, source.path);
const directory = 'artifacts/evidence/T031/actual-android-isolated-attempt-2';
const resultPath = resolve(directory, 'android-annotations.json');
const trial = JSON.parse(await readFile(resultPath, 'utf8'));
assert.equal(trial.result, 'failed');
assert.equal(trial.actualSourcesFrozen, false, 'The failed driver never reached its final source check; preserve that fact');
assert.ok(trial.checks.some(check => check.reason?.includes('finish boot')));
const bootName = (await readdir(directory)).find(name => name.endsWith('-boot-observations.json'));
assert.ok(bootName);
const boot = JSON.parse(await readFile(resolve(directory, bootName), 'utf8'));
assert.equal(boot.timeoutMs, 120000);
assert.ok(boot.observations.length > 0);
assert.ok(boot.observations.every(observation => observation.boot !== '1'));
const samples = JSON.parse(await readFile('C:/Users/hdl/EveryoneCode-T031/native/current-samples.json', 'utf8'));
const database = new DatabaseSync(samples.database, { readOnly: true });
let jobs;
try {
  jobs = database.prepare("SELECT id,json_extract(json,'$.state') AS state FROM runtime_jobs").all();
  assert.deepEqual(jobs.map(job => job.state), ['cancelled']);
} finally { database.close(); }
const environment = JSON.parse(await readFile('artifacts/evidence/T031/native-environment.json', 'utf8'));
const execute = promisify(execFile);
const devices = (await execute(environment.environment.adb, ['devices', '-l'], { encoding: 'utf8', windowsHide: true, timeout: 10000 })).stdout;
assert.ok(!devices.includes('emulator-5554'), 'Owned emulator must actually be stopped');
const processOutput = (await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -in @(50568,60224) } | Select-Object ProcessId,Name) | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true, timeout: 15000 })).stdout.trim();
assert.ok(processOutput === '' || processOutput === '[]', 'Observed owned emulator processes must be gone');
const eventsPath = 'artifacts/evidence/T031/isolated-avd-events.json';
const events = JSON.parse(await readFile(eventsPath, 'utf8')).map(row => JSON.parse(row.json));
const graphics = events.filter(event => /Graphics Adapter|Graphics API Version|gles_mode_selected/.test(event.payload?.text ?? '')).map(event => event.payload.text.trim());
assert.ok(graphics.some(line => line.includes('Google SwiftShader')));
const files = [];
for (const path of [resultPath, resolve(directory, bootName), resolve(directory, 'driver-used.mjs'), resolve(directory, 'helper-used.mjs'), eventsPath, 'artifacts/evidence/T031/isolated-avd.json', 'artifacts/evidence/T031/isolated-avd-config.ini', 'artifacts/evidence/T031/apple-environment-check.json']) files.push({ path, sha256: digest(await readFile(path)) });
const summary = {
  recordedAt: new Date().toISOString(), task: 'T031', result: 'incomplete',
  actualNativeTrial: { result: 'failed', observedHostExitCode: 1, applicationAcceptanceStarted: false, timeoutMs: boot.timeoutMs, observedBootWaitMs: boot.elapsedMs, observations: boot.observations.length, bootCompletionObserved: false, graphics, sourceGuardReachedByDriver: false },
  independentPostTrialSourceAudit: { passed: true, files: sources.length, verification: verification.evidence },
  cleanup: { runtimeJobs: jobs, ownedEmulatorProcessesGone: true, ownedAdbDeviceGone: true },
  ios: { result: 'not_run', reason: 'No authenticated macOS/Xcode Runner configuration; user explicitly answered 没有 in this conversation', userResponse: '没有' },
  status: 'implemented', contractReady: true, nextTaskStarted: false, files,
  note: 'Independent source preservation does not turn the failed native trial into a pass. The failed driver JSON and older evidence are unchanged; no device health or app acceptance is inferred from an empty boot property.'
};
await writeFile('artifacts/evidence/T031/native-continuation.json', JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ task: summary.task, result: summary.result, actualNativeTrial: summary.actualNativeTrial.result, sourceAudit: summary.independentPostTrialSourceAudit, cleanup: summary.cleanup, ios: summary.ios.result }));
