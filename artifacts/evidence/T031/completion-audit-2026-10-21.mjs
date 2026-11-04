import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const evidence = [];
async function json(path) {
  const bytes = await readFile(path);
  evidence.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') });
  return JSON.parse(bytes);
}
const verification = await json('artifacts/evidence/T031/current-verification.json');
assert.equal(verification.localResult, 'passed');
assert.equal(verification.results.length, 11);
assert.ok(verification.results.every(stage => stage.exitCode === 0));
const sources = await json(resolve(verification.evidence, 'sources-after.json'));
for (const source of sources) assert.equal(createHash('sha256').update(await readFile(source.path)).digest('hex'), source.sha256, source.path);
const handoff = await json('artifacts/evidence/T031/handoff.json');
assert.equal(handoff.finalCodeMatchesVerification, true);
assert.equal(handoff.other66TasksAndMetadataUnchanged, true);
assert.equal(createHash('sha256').update(await readFile('docs/coding/reports/T031.md')).digest('hex'), handoff.reportSha256);
assert.equal(createHash('sha256').update(await readFile('docs/coding/tasks.json')).digest('hex'), handoff.taskIndexSha256);
const index = await json('docs/coding/tasks.json'), task = index.tasks.find(item => item.id === 'T031');
assert.equal(task.status, 'implemented'); assert.equal(task.contractReady, true);
const ui = await json(resolve(verification.evidence, 'annotations-ui/annotations-smoke.json'));
assert.equal(ui.result, 'passed'); assert.equal(ui.nativeApple, false); assert.equal(ui.nativeAndroid, false);
const web = await json('artifacts/evidence/T031/actual-web-attempt-5/preview-web-smoke.json');
assert.equal(web.checks.length, 9); assert.ok(web.checks.every(check => check.result === 'passed'));
const android = await json('artifacts/evidence/T031/actual-android-attempt-3/android-annotations.json');
assert.equal(android.result, 'passed'); assert.equal(android.actualSourcesFrozen, true);
const continuation = await json('artifacts/evidence/T031/native-continuation.json');
assert.equal(continuation.actualNativeTrial.result, 'failed');
assert.equal(continuation.actualNativeTrial.applicationAcceptanceStarted, false);
assert.equal(continuation.ios.result, 'not_run'); assert.equal(continuation.ios.userResponse, '没有');
const contracts = await readFile(resolve(verification.evidence, 'contracts-and-consumers.log'), 'utf8');
for (const name of ['many-to-many page/features, shared instance paths, actual memories/documents/problems and T020 active-only context', 'three target designs: real persisted selection, rename/reopen retains ID, deletion never binds same-name replacement, explicit rebind retains immutable source', 'CAS/history, exact runtime selection validation, cross-scope/unknown contracts, duplicate create and credential filtering']) assert.ok(contracts.includes(name));
assert.ok(/^(?:#|ℹ) fail 0$/m.test(contracts), 'Zero failing contracts required in the actual Node reporter format');
assert.ok(/^(?:#|ℹ) tests 66$/m.test(contracts), 'All 66 contracts required');
assert.ok(/^(?:#|ℹ) pass 66$/m.test(contracts), 'All 66 contracts must pass');
assert.ok(/^(?:#|ℹ) skipped 0$/m.test(contracts), 'No skipped contracts allowed');
const nativeEnvironment = await json('artifacts/evidence/T031/native-environment.json');
const acceleration = await promisify(execFile)(nativeEnvironment.environment.emulator, ['-accel-check'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
assert.match(acceleration.stdout, /WHPX.*installed and usable/);
const processes = (await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(emulator|qemu-system-x86_64)\\.exe$' } | Select-Object ProcessId,Name) | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true, timeout: 15000 })).stdout.trim();
assert.ok(processes === '' || processes === '[]');
const report = {
  recordedAt: new Date().toISOString(), task: 'T031', completionProven: false,
  previousGoalTurnClassification: 'progress: isolated real AVD trial produced new failed boot evidence, preserved source and previous evidence, and updated task report',
  currentTurnClassification: 'no progress toward remaining native acceptance: current-state audit confirms the same external environment blocker',
  recurringBlocker: { condition: 'Authenticated macOS/Xcode runtime required for actual iOS selection and annotation refresh/rename is unavailable', consecutiveGoalTurnsObserved: 3, observations: ['Implementation and frozen local verification turn: native iOS not_run', 'Dedicated Android AVD continuation: user explicitly answered 没有; native iOS not_run', 'Current completion audit: task still requires native iOS; user answer remains authoritative; no supplied environment or live native session'] },
  requirements: [
    { item: 'Dependency-based selection, one task, inherited gaps and T045/T066 all-done gates', result: 'verified', evidence: ['kickoff.json', 'handoff.json', 'docs/coding/reports/T031.md'] },
    { item: 'Task implementation requirements 1-3: annotations/status/history/problems, memory/documents, pending/rebind/shared instances', result: 'local verified', evidence: ['contracts-and-consumers.log', 'annotations-ui/annotations-smoke.json'], nativeProofClaimed: false },
    { item: 'Mandatory acceptance 1: real Web, Android and iOS selected element notes survive refresh and rename', result: 'incomplete', web: 'passed', android: 'functional pass with unresolved boot/ANR health risk', ios: 'not_run' },
    { item: 'Mandatory acceptance 2: many-to-many feature/page associations stay consistent across pages', result: 'verified by actual SQLite contract and Electron UI evidence' },
    { item: 'Mandatory acceptance 3: deletion avoids same-name rebinding and explicit rebind preserves source', result: 'verified by actual persisted designs and Electron UI; not substituted for native acceptance 1' },
    { item: 'Failure handling and T020 reuse without automatic long-term promotion', result: 'verified locally; native external gaps remain inherited' },
    { item: 'Task report/status and user-work protection', result: 'verified', status: task.status, contractReady: task.contractReady, other66TasksUnchanged: true, sourceFilesMatched: sources.length }
  ],
  hardwareDiagnostic: { exitCode: 0, stdout: acceleration.stdout.trim(), implication: 'WHPX availability alone does not establish healthy Android startup or its failure root cause' },
  liveEmulatorProcesses: 0, iosUserResponse: '没有',
  remainingAction: 'Provide an authenticated real Apple runtime and perform T031 native acceptance; resolve Android AVD health and rerun the preserved real workflow. No additional task or substitute test is authorized as completion.',
  evidence
};
await writeFile('artifacts/evidence/T031/completion-audit-2026-10-21.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ task: report.task, completionProven: report.completionProven, sourceFilesMatched: sources.length, consecutiveGoalTurnsObserved: report.recurringBlocker.consecutiveGoalTurnsObserved, liveEmulatorProcesses: report.liveEmulatorProcesses, ios: continuation.ios.result }));
