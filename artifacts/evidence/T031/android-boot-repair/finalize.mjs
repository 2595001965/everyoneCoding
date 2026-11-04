import { isEmptyLastAnr } from '../android-device-health-repaired-v3.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const base = 'artifacts/evidence/T031/android-boot-repair', proofs = [];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function json(path) { const bytes = await readFile(path); proofs.push({ path, sha256: digest(bytes) }); return JSON.parse(bytes); }
const before = base + '/source-before-verified';
const oldVerification = await json(before + '/artifacts--evidence--T031--current-verification.json');
const oldHandoff = await json(before + '/artifacts--evidence--T031--handoff.json');
const oldSources = await json(resolve(oldVerification.evidence, 'sources-after.json'));
const verification = await json('artifacts/evidence/T031/current-verification.json');
assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
assert.equal(verification.results.length, 11); assert.ok(verification.results.every(stage => stage.exitCode === 0));
assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
const sources = await json(resolve(verification.evidence, 'sources-after.json'));
const integration = await json(base + '/current-integration-1/verification.json'); assert.equal(integration.result, 'passed'); assert.equal(integration.sourceFrozen, true);
const currentSources = await json(integration.sourceManifest);
const currentStateAfterIntegration = [];
for (const source of currentSources) { const sha256 = digest(await readFile(source.path)); if (sha256 !== source.sha256) currentStateAfterIntegration.push({ path: source.path, verified: source.sha256, current: sha256 }); }
for (const path of integration.repairPathsUnchangedSinceNativePass) assert.equal(digest(await readFile(path)), sources.find(source => source.path === path).sha256, 'Android repair was changed after its native verification: ' + path);
assert.deepEqual(sources.map(source => source.path), oldSources.map(source => source.path));
const prior = new Map(oldSources.map(source => [source.path, source.sha256]));
const sourceChanges = sources.filter(source => prior.get(source.path) !== source.sha256).map(source => source.path).sort();
assert.deepEqual(sourceChanges, ['packages/mobile-runtime/src/android/environment.ts', 'packages/mobile-runtime/src/android/service.ts', 'tests/runtime/mobile-runtime.test.mjs', 'tooling/android/environment.mjs', 'tooling/android/run-tool.ps1'].sort());
const contracts = await readFile(resolve(verification.evidence, 'contracts-and-consumers.log'), 'utf8');
assert.ok(/^(?:#|ℹ) tests 67$/m.test(contracts)); assert.ok(/^(?:#|ℹ) pass 67$/m.test(contracts)); assert.ok(/^(?:#|ℹ) fail 0$/m.test(contracts)); assert.ok(/^(?:#|ℹ) skipped 0$/m.test(contracts));
const exit = await json(base + '/verification-exit.json'); assert.notEqual(exit.exitCode, 0);
const generated = await json(base + '/generated-3/android-annotations.json');
const imported = await json(base + '/imported-3/android-annotations.json');
for (const [kind, result, count] of [['generated', generated, 3], ['imported', imported, 2]]) {
  assert.equal(result.result, 'passed'); assert.equal(result.nativeAndroid, true); assert.equal(result.sandboxed, true); assert.equal(result.actualSourcesFrozen, true);
  assert.equal(result.checks.length, count); assert.ok(result.checks.every(check => check.result === 'passed'));
  assert.equal(result.actualSourceManifest, resolve(verification.evidence, 'sources-after.json'));
  assert.deepEqual(await json(result.actualSourceManifest), sources);
  const host = await json(base + '/' + kind + '-3/host-exit.json'); assert.equal(host.exitCode, 0);
  const vmNames = (await readdir(base + '/' + kind + '-3')).filter(name => /^native-vm.*\.json$/.test(name));
  assert.equal(vmNames.length, kind === 'generated' ? 2 : 1);
  for (const name of vmNames) { const vm = await json(base + '/' + kind + '-3/' + name); assert.equal(vm.operatingSystem.toLowerCase(), 'android'); assert.equal(vm.nativeAndroid, true); }
}
assert.equal(generated.coldBoots.length, 2); assert.notEqual(generated.coldBoots[0].bootId, generated.coldBoots[1].bootId);
const health = [];
for (const kind of ['generated', 'imported']) {
  const directory = base + '/' + kind + '-3';
  for (const name of (await readdir(directory)).filter(name => name.endsWith('-health.json'))) {
    const result = await json(directory + '/' + name); assert.equal(result.bootCompleted, true); assert.equal(result.bootTimeoutMs, 120000); assert.ok(result.bootWaitMs <= 120000);
    assert.equal(result.systemUiAnrVisible, false); assert.equal(result.crashDialogVisible, false); assert.equal(result.observedSystemUiWaitRecovery, false); assert.equal(result.currentBootLastAnrEmpty, true); assert.equal(result.bootAnimation, 'stopped');
    const anrPath = directory + '/' + name.replace('-health.json', '-last-anr.txt'); const anr = await readFile(anrPath, 'utf8'); assert.ok(isEmptyLastAnr(anr)); proofs.push({ path: anrPath, sha256: digest(anr) });
    const xmlPath = directory + '/' + name.replace('-health.json', '-healthy-native-ui.xml'); const xml = await readFile(xmlPath, 'utf8'); assert.ok(xml.includes('<node')); assert.ok(!xml.includes("System UI isn't responding")); proofs.push({ path: xmlPath, sha256: digest(xml) });
    health.push({ path: directory + '/' + name, ...result });
  }
}
assert.equal(health.length, 6); assert.equal(new Set(health.map(result => result.bootId)).size, 3);
const visual = await json(base + '/native-visual-qa.json'); assert.equal(visual.frames.length, 3);
for (const frame of visual.frames) { assert.equal(frame.reviewedWithViewImage, true); assert.equal(frame.systemUiAnrVisible, false); assert.equal(digest(await readFile(frame.path)), frame.sha256); }
const configuration = await json(base + '/configuration/configuration.json');
const hostConfiguration = await json(base + '/configuration/host-gles.json');
for (const change of configuration.changes) assert.equal(digest(await readFile(change.path)), change.path === hostConfiguration.path ? hostConfiguration.afterSha256 : change.afterSha256, 'Current Android configuration changed: ' + change.path);
const diagnostic = await json(base + '/diagnostic-5-host-gles/result.json'); assert.equal(diagnostic.result, 'passed'); assert.ok(diagnostic.onlineToBootMs <= 120000);
for (const path of ['generated-1/android-annotations.json', 'generated-2/android-annotations.json', 'diagnostic-2-vulkan-control/result.json', 'diagnostic-3-configured-windowed/result.json']) { const failure = await json(base + '/' + path); assert.equal(failure.result, 'failed', 'Keep every actual failed trial as failed'); }
const historicalAnrPath = base + '/diagnostic-5-host-gles/historical-system-app-anr.txt'; proofs.push({ path: historicalAnrPath, sha256: digest(await readFile(historicalAnrPath)) });
assert.equal(hostConfiguration.changedKeys['hw.gpu.mode'], 'host');
for (const id of new Set(health.map(result => result.bootId))) assert.equal(new Set(health.filter(result => result.bootId === id).map(result => result.systemUiPid)).size, 1, 'System UI process must remain stable through each accepted boot');
const log = await readFile(base + '/diagnostic-5-host-gles/emulator.log', 'utf8'); assert.ok(log.includes('android-user\\advancedFeatures.ini')); assert.ok(log.includes('gfxstreamFeature:Vulkan = 0'));
for (const proof of oldHandoff.supplements) assert.equal(digest(await readFile(proof.path)), proof.sha256, 'Historical T031 evidence changed: ' + proof.path);
const predecessors = await json(resolve(verification.evidence, 'predecessor-evidence-after.json'));
for (const source of predecessors) assert.equal(digest(await readFile(source.path)), source.sha256, 'Predecessor evidence changed: ' + source.path);
const kickoff = await json('artifacts/evidence/T031/kickoff.json'), originalIndex = await json(resolve(kickoff.destination, 'docs/coding/tasks.json')), index = await json('docs/coding/tasks.json');
const concurrentTaskDeltas = index.tasks.filter(task => task.id !== 'T031' && JSON.stringify(task) !== JSON.stringify(originalIndex.tasks.find(original => original.id === task.id))).map(task => ({ id: task.id, status: task.status, contractReady: task.contractReady, report: task.report }));
const originalTask = originalIndex.tasks.find(task => task.id === 'T031'), currentTask = index.tasks.find(task => task.id === 'T031');
const stripTask = task => Object.fromEntries(Object.entries(task).filter(([key]) => !['status', 'contractReady', 'report'].includes(key))); assert.deepEqual(stripTask(currentTask), stripTask(originalTask));
const task = index.tasks.find(task => task.id === 'T031'); assert.equal(task.status, 'implemented'); assert.equal(task.contractReady, true);
const releaseGates = ['T045', 'T066'].map(id => { const gate = index.tasks.find(task => task.id === id); return { id, policy: gate.dependencyPolicy, allDone: gate.dependencies.every(id => index.tasks.find(task => task.id === id).status === 'done') }; }); assert.ok(releaseGates.every(gate => !gate.allDone));
assert.equal(digest(await readFile('docs/软件需求文档.md')), oldHandoff.prdSha256);
const sample = JSON.parse(await readFile('C:/Users/hdl/EveryoneCode-T031/native/current-samples.json', 'utf8')); assert.equal(sample.directory, generated.samples); assert.equal(sample.directory, imported.samples);
const db = new DatabaseSync(sample.database, { readOnly: true }); let jobs; const launchJobs = [];
try {
  jobs = db.prepare("SELECT id,json_extract(json,'$.state') AS state FROM runtime_jobs").all(); assert.ok(jobs.length >= 6); assert.ok(jobs.every(job => ['cancelled', 'completed', 'failed'].includes(job.state)));
  for (const row of db.prepare('SELECT json FROM runtime_jobs').all()) {
    const job = JSON.parse(row.json); if (job.spec.name !== 'Android launch-emulator') continue;
    const argv = job.spec.steps[0].argv, position = argv.indexOf('-EmulatorUserRoot'); assert.ok(position >= 0); assert.equal(resolve(argv[position + 1]), resolve(configuration.profiles[0].userHome), 'Product launch must use the configured emulator preferences');
    const events = db.prepare('SELECT json FROM runtime_events WHERE job_id=? ORDER BY sequence').all(job.spec.jobId).map(row => JSON.parse(row.json));
    const bootEvents = events.filter(event => /boot completed|boot time|Cold boot|cold boot/i.test(event.payload?.text ?? '')).map(event => ({ timestamp: event.timestamp, text: event.payload.text.trim() }));
    launchJobs.push({ jobId: job.spec.jobId, state: job.state, emulatorUserRoot: argv[position + 1], argv, bootEvents });
  }
  assert.ok(launchJobs.length >= 3);
} finally { db.close(); }
await writeFile(base + '/native-launch-jobs.json', JSON.stringify(launchJobs, null, 2));
const nativeEnvironment = await json(base + '/native-environment.json');
const devices = (await promisify(execFile)(nativeEnvironment.environment.adb, ['devices', '-l'], { encoding: 'utf8', windowsHide: true, timeout: 10000 })).stdout;
assert.ok(!/^emulator-/m.test(devices));
const live = (await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(emulator|qemu-system-x86_64(?:-headless)?)\\.exe$' } | Select-Object ProcessId,Name) | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true, timeout: 15000 })).stdout.trim(); assert.ok(live === '' || live === '[]');
const binaries = [];
async function walk(directory) { for (const entry of await readdir(directory, { withFileTypes: true })) { const path = resolve(directory, entry.name); if (entry.isDirectory()) await walk(path); else binaries.push({ path, sha256: digest(await readFile(path)) }); } }
for (const directory of ['packages/mobile-runtime/dist', 'apps/desktop/dist']) await walk(directory);
const result = { recordedAt: new Date().toISOString(), request: '修复 Android 启动健康复验失败', task: 'T031', androidBootRepair: 'passed', taskStatus: task.status, contractReady: task.contractReady, iosNativeAcceptance: 'not_run', remainingIosEnvironment: 'User explicitly has no authenticated macOS/Xcode Runner; not replaced by local or protocol evidence', previousHandoff: before + '/artifacts--evidence--T031--handoff.json', verification: verification.evidence, sourceChanges, nativeVerifiedSourceFiles: sources.length, currentIntegration: base + '/current-integration-1/verification.json', currentIntegrationSourceFiles: currentSources.length, currentStateAfterIntegration, AndroidRepairFilesStillMatchNativePass: true, concurrentTaskDeltas, taskIndexWrittenByThisRepair: false, preservationScope: 'Historical native runs belong to their frozen 645-file revision. Later independent T032/source/lockfile edits were retained, and current Android/annotations consumers rechecked separately. No claim of complete current-workspace or native verification across those later edits.', predecessorEvidenceFilesPreserved: predecessors.length, historicalT031SupplementsPreserved: oldHandoff.supplements.length, taskIndexSha256: digest(await readFile('docs/coding/tasks.json')), reportSha256: digest(await readFile('docs/coding/reports/T031.md')), prdSha256: oldHandoff.prdSha256, generatedChecks: generated.checks, importedChecks: imported.checks, healthyColdBoots: 3, health, cleanup: { jobs, noLiveEmulators: true, noAdbEmulators: true }, proofs, binaries, binaryContext: 'Current binaries after independent integration; not relabelled as the earlier native-run binaries' };
await writeFile(base + '/handoff.json', JSON.stringify(result, null, 2));
await writeFile('artifacts/evidence/T031/handoff.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ androidBootRepair: result.androidBootRepair, taskStatus: task.status, healthyColdBoots: result.healthyColdBoots, generatedChecks: generated.checks.length, importedChecks: imported.checks.length, nativeVerifiedSourceFiles: sources.length, repairFilesStillMatch: true, currentIntegration: integration.result, concurrentTaskDeltas, ios: result.iosNativeAcceptance }));
