import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const hash = b => createHash('sha256').update(b).digest('hex'), kickoff = JSON.parse(await readFile('artifacts/evidence/T031/kickoff.json', 'utf8'));
const initial = JSON.parse(await readFile(resolve(kickoff.destination, 'docs/coding/tasks.json'), 'utf8')), current = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8'));
const strip = data => ({ ...data, tasks: data.tasks.map(t => t.id === 'T031' ? Object.fromEntries(Object.entries(t).filter(([k]) => !['status', 'contractReady', 'report'].includes(k))) : t) }); assert.deepEqual(strip(current), strip(initial));
const verification = JSON.parse(await readFile('artifacts/evidence/T031/current-verification.json', 'utf8')); assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
const finalSources = JSON.parse(await readFile(resolve(verification.evidence, 'sources-after.json'), 'utf8'));
for (const entry of finalSources) assert.equal(hash(await readFile(entry.path)), entry.sha256, entry.path);
const supplements = [];
for (const path of ['artifacts/evidence/T031/actual-android-attempt-3/android-annotations.json', 'artifacts/evidence/T031/actual-android-imported-attempt-3/android-annotations.json']) {
  const bytes = await readFile(path), result = JSON.parse(bytes); assert.equal(result.result, 'passed', path); assert.equal(result.actualSourcesFrozen, true, path);
  const used = JSON.parse(await readFile(result.actualSourceManifest, 'utf8')), actual = new Map(finalSources.map(s => [s.path, s.sha256])); assert.equal(used.length, finalSources.length);
  assert.deepEqual(used.map(s => s.path).sort(), finalSources.map(s => s.path).sort());
  const differences = used.filter(s => actual.get(s.path) !== s.sha256).map(s => s.path);
  if (path.includes('actual-android-attempt-3/')) assert.deepEqual(differences, ['tests/e2e/preview-web-smoke.mjs'], 'Only the documented connection-wait test fix may differ; no production code difference is allowed');
  else assert.deepEqual(differences, []);
  supplements.push({ path, sha256: hash(bytes), checks: result.checks.length, nativeAndroid: true, productionSourcesMatchFinalVerification: true, verificationSourceDifferences: differences });
}
const failedBootPath = 'artifacts/evidence/T031/actual-android-attempt-4/android-annotations.json', failedBootBytes = await readFile(failedBootPath), failedBoot = JSON.parse(failedBootBytes);
assert.equal(failedBoot.result, 'failed'); assert.ok(failedBoot.checks.some(c => c.result === 'failed' && c.reason.includes('finish boot'))); supplements.push({ path: failedBootPath, sha256: hash(failedBootBytes), result: 'failed', remainingRisk: 'API36 repeated boot readiness failed; never relabelled passed' });
const continuationPath = 'artifacts/evidence/T031/native-continuation.json', continuationBytes = await readFile(continuationPath), continuation = JSON.parse(continuationBytes);
assert.equal(continuation.result, 'incomplete'); assert.equal(continuation.actualNativeTrial.result, 'failed'); assert.equal(continuation.actualNativeTrial.observedHostExitCode, 1); assert.equal(continuation.actualNativeTrial.applicationAcceptanceStarted, false); assert.equal(continuation.actualNativeTrial.bootCompletionObserved, false);
assert.equal(continuation.independentPostTrialSourceAudit.passed, true); assert.equal(continuation.independentPostTrialSourceAudit.files, finalSources.length); assert.equal(continuation.ios.result, 'not_run'); assert.equal(continuation.ios.userResponse, '没有');
assert.equal(continuation.cleanup.ownedEmulatorProcessesGone, true); assert.equal(continuation.cleanup.ownedAdbDeviceGone, true); assert.ok(continuation.cleanup.runtimeJobs.every(job => job.state === 'cancelled')); assert.equal(continuation.nextTaskStarted, false);
for (const entry of continuation.files) { assert.equal(hash(await readFile(entry.path)), entry.sha256, entry.path); supplements.push(entry); }
supplements.push({ path: continuationPath, sha256: hash(continuationBytes), result: 'incomplete', applicationAcceptanceStarted: false, remainingRisk: 'Isolated SwiftShader API36 cold boot failed at unchanged 120-second health gate; iOS environment explicitly unavailable' });
for (const path of ['artifacts/evidence/T031/native-continuation-check.mjs', 'artifacts/evidence/T031/handoff-before-isolated-avd.json', 'artifacts/evidence/T031/report-before-isolated-avd.md', 'artifacts/evidence/T031/finalize-handoff-before-isolated-avd.mjs']) supplements.push({ path, sha256: hash(await readFile(path)) });
for (const healthPath of ['artifacts/evidence/T031/actual-android-attempt-4/selected-native-note-health.json', 'artifacts/evidence/T031/actual-android-imported-attempt-3/imported-selected-note-health.json']) {
  const bytes = await readFile(healthPath), health = JSON.parse(bytes); assert.equal(health.bootCompleted, true); assert.equal(health.systemUiAnrVisible, false); assert.equal(health.crashDialogVisible, false); supplements.push({ path: healthPath, sha256: hash(bytes), nativeAndroid: true });
  const xmlPath = healthPath.replace('-health.json', '-healthy-native-ui.xml'), xml = await readFile(xmlPath, 'utf8'); assert.match(xml, /package="com\.example\.everyonecode/); supplements.push({ path: xmlPath, sha256: hash(xml) });
}
const webPath = 'artifacts/evidence/T031/actual-web-attempt-5/preview-web-smoke.json', webBytes = await readFile(webPath), web = JSON.parse(webBytes);
assert.equal(web.checks.length, 9); assert.ok(web.checks.every(c => c.result === 'passed')); supplements.push({ path: webPath, sha256: hash(webBytes), checks: web.checks.length, actualWeb: true });
for (const path of ['artifacts/evidence/T031/actual-web-check.mjs', 'artifacts/evidence/T031/actual-android-check-attempt-3.mjs', 'artifacts/evidence/T031/actual-android-current-check.mjs', 'artifacts/evidence/T031/actual-android-imported-attempt-3/driver-used.mjs', 'artifacts/evidence/T031/actual-android-imported-attempt-3/helper-used.mjs', 'artifacts/evidence/T031/android-device-health.mjs']) supplements.push({ path, sha256: hash(await readFile(path)) });
const visualPath = 'artifacts/evidence/T031/native-frame-visual-qa.json', visualBytes = await readFile(visualPath), visual = JSON.parse(visualBytes);
assert.equal(visual.checks.length, 2); for (const c of visual.checks) { assert.equal(c.result, 'passed'); assert.equal(hash(await readFile(c.path)), c.sha256); assert.equal(c.systemUiAnrDialogVisible, false); } supplements.push({ path: visualPath, sha256: hash(visualBytes), scope: 'Captured frames only; does not override failed repeated-boot check' });
const oldEvidence = JSON.parse(await readFile('artifacts/evidence/T031/runs/2026-10-20T14-08-51-185Z-verify/predecessor-evidence-before.json', 'utf8'));
for (const entry of oldEvidence) assert.equal(hash(await readFile(entry.path)), entry.sha256, 'Old evidence changed: ' + entry.path);
const finalPredecessorEvidence = JSON.parse(await readFile(resolve(verification.evidence, 'predecessor-evidence-after.json'), 'utf8'));
for (const entry of finalPredecessorEvidence) assert.equal(hash(await readFile(entry.path)), entry.sha256, 'Final baseline evidence changed: ' + entry.path);
const changed = [], unchanged = [];
for (const entry of kickoff.hashes) { const after = hash(await readFile(entry.path)); (after === entry.sha256 ? unchanged : changed).push({ path: entry.path, before: entry.sha256, after }); }
const binaries = [];
async function walk(path) { for (const e of await readdir(path, { withFileTypes: true })) { const p = resolve(path, e.name); if (e.isDirectory()) await walk(p); else binaries.push({ path: p, sha256: hash(await readFile(p)) }); } }
for (const dir of ['packages/annotations/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/context/dist', 'packages/preview-web/dist', 'packages/mobile-runtime/dist', 'packages/ui/dist', 'apps/desktop/dist']) await walk(dir);
const prdSha256 = hash(await readFile('docs/软件需求文档.md')); assert.equal(prdSha256.toUpperCase(), initial.source.sha256);
const byId = new Map(current.tasks.map(t => [t.id, t])), releaseGates = ['T045', 'T066'].map(id => ({ id, policy: byId.get(id).dependencyPolicy, allDone: byId.get(id).dependencies.every(dep => byId.get(dep).status === 'done') })); assert.ok(releaseGates.every(g => !g.allDone));
const summary = { recordedAt: new Date().toISOString(), task: current.tasks.find(t => t.id === 'T031'), reportSha256: hash(await readFile('docs/coding/reports/T031.md')), taskIndexSha256: hash(await readFile('docs/coding/tasks.json')), other66TasksAndMetadataUnchanged: true, originalSourceAndDocumentFiles: kickoff.hashes.length, changed, unchangedCount: unchanged.length, existingEvidenceFilesPreservedSinceFirstAggregate: oldEvidence.length, finalBaselineEvidenceFilesPreserved: finalPredecessorEvidence.length, finalCodeMatchesVerification: true, prdSha256, releaseGates, verification: verification.evidence, supplements, binaries };
await writeFile('artifacts/evidence/T031/handoff.json', JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ task: summary.task.id, status: summary.task.status, contractReady: summary.task.contractReady, changedFiles: changed.length, unchangedFiles: unchanged.length, previousEvidencePreserved: oldEvidence.length, artifacts: binaries.length, finalCodeMatchesVerification: true }));
