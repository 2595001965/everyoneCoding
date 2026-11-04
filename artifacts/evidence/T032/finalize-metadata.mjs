import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { root } from '../../../tooling/process.mjs';
import { sourceFingerprint } from '../../../tooling/structure-evidence.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const verificationPath = 'artifacts/evidence/T032/runs/2026-10-21T05-52-24-825Z-verify/verification.json';
const verificationBytes = await readFile(resolve(root, verificationPath));
const verification = JSON.parse(verificationBytes);
assert.equal(verification.localResult, 'passed');
assert.equal(verification.sourceFrozen, true);
assert.equal(verification.predecessorEvidencePreserved, true);
assert.equal(verification.results.length, 11);
assert.ok(verification.results.every(r => r.result === 'passed' && r.exitCode === 0));
const verifiedSources = JSON.parse(await readFile(resolve(verification.evidence, 'sources-after.json'), 'utf8'));
const currentSources = await sourceFingerprint();
const verifiedMap = new Map(verifiedSources.map(f => [f.path, f.sha256]));
const changed = currentSources.filter(f => verifiedMap.get(f.path) !== f.sha256);
assert.deepEqual(changed.map(f => f.path), ['tooling/verify-structure.mjs']);
assert.equal(currentSources.length, verifiedSources.length);

// Prove the entire change after the passing run consists only of these result
// disclosure fields. Reconstructed bytes must hash to the actual frozen file.
const path = 'tooling/verify-structure.mjs';
const currentText = await readFile(resolve(root, path), 'utf8');
const oldAndroid = 'T031 Android generated-project repeated-start/isolated-AVD boot health failed; stable-device full rerun still required';
const physicalBoundary = 'T028 physical ARM64/USB, native plugin network and production signing boundaries remain unverified';
const verifiedText = currentText
  .replace(/^  inheritedPassedChecks:.*\r?\n/m, '')
  .replace("'" + physicalBoundary + "', ", '')
  .replace('inheritedExternalChecks: [', "inheritedExternalChecks: ['" + oldAndroid + "', ");
assert.equal(hash(verifiedText), verifiedMap.get(path), 'Unexpected non-metadata verifier change');
await writeFile(new URL('./verify-structure-frozen-copy.mjs', import.meta.url), verifiedText);
const syntax = spawnSync(process.execPath, ['--check', resolve(root, path)], { encoding: 'utf8', windowsHide: true });
assert.equal(syntax.status, 0, syntax.stderr);

const androidPath = 'artifacts/evidence/T031/android-boot-repair/handoff.json';
const androidBytes = await readFile(resolve(root, androidPath));
const android = JSON.parse(androidBytes);
assert.equal(android.androidBootRepair, 'passed');
assert.equal(android.healthyColdBoots, 3);
assert.equal(android.AndroidRepairFilesStillMatchNativePass, true);
assert.ok([...android.generatedChecks, ...android.importedChecks].every(c => c.result === 'passed'));
const inheritedExternalChecks = verification.inheritedExternalChecks.filter(check => check !== oldAndroid);
inheritedExternalChecks.splice(1, 0, physicalBoundary);
const inheritedPassedChecks = [{ task: 'T031', check: 'Recorded local API36 Intel host GLES generated/imported Android and three healthy cold boots', evidence: androidPath, sha256: hash(androidBytes), nativeRerunInT032: false, scope: android.preservationScope }];
await writeFile(new URL('./final-sources.json', import.meta.url), JSON.stringify(currentSources, null, 2) + '\n');
await writeFile(new URL('./verification-addendum.json', import.meta.url), JSON.stringify({
  recordedAt: new Date().toISOString(), task: 'T032', verificationPath, verificationSha256: hash(verificationBytes),
  originalVerificationUnmodified: true, localResult: verification.localResult,
  originalSourceFrozen: verification.sourceFrozen, sourceFiles: currentSources.length,
  postVerificationSourceChange: { path, verifiedSha256: verifiedMap.get(path), currentSha256: hash(currentText), onlyResultDisclosureChanged: true, exactFrozenCopy: 'artifacts/evidence/T032/verify-structure-frozen-copy.mjs', syntaxCheckExitCode: syntax.status },
  productAndTestSourcesMatchFrozenRun: true,
  commandObservation: { command: 'node tooling/verify-task.mjs -- T032 --strict-external', outerShellToolExitCode: 1, allElevenStageExitCodes: 0, verifierConfiguredExternalExitCode: 2, note: 'Observed shell nonzero is retained. No claim that the strict external invocation succeeded or that a different exit code was observed.' },
  inheritedPassedChecks, inheritedExternalChecks, externalResult: 'incomplete', releaseReady: false,
  nativeApple: 'not_run', nativeAndroidInT032: 'not_run',
  reasonForNoFullRerun: 'Only result disclosure changed after all 11 stages passed. Exact reconstructed verifier hash and all other source hashes are checked; no product, test, stage, timeout, assertion or pass/fail logic changed.'
}, null, 2) + '\n');
console.log(JSON.stringify({ localResult: 'passed', stages: 11, sourceFiles: currentSources.length, onlyPostRunChange: path, correctedAndroidResult: 'inherited passed; no native rerun', externalResult: 'incomplete' }));
