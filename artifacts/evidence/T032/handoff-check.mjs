import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from '../../../tooling/process.mjs';
import { fingerprint, sourceFingerprint } from '../../../tooling/structure-evidence.mjs';
const kickoff = JSON.parse(await readFile(new URL('./kickoff.json', import.meta.url), 'utf8'));
const verificationPath = process.argv[2]; assert.ok(verificationPath, 'Pass the exact final verification.json path');
const verification = JSON.parse(await readFile(resolve(verificationPath), 'utf8'));
const addendumBytes = await readFile(new URL('./verification-addendum.json', import.meta.url));
const addendum = JSON.parse(addendumBytes);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(await readFile(resolve(verificationPath))), addendum.verificationSha256, 'Original verification must remain unchanged');
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const normalize = index => ({ ...index, tasks: index.tasks.map(t => t.id === 'T032' ? { ...t, status: '_', contractReady: '_', report: '_' } : t) });
assert.deepEqual(normalize(index), normalize(kickoff.index), 'Only T032 status/contractReady/report may change');
const finalSources = await sourceFingerprint(); assert.deepEqual(finalSources, JSON.parse(await readFile(new URL('./final-sources.json', import.meta.url), 'utf8')), 'Final source differs from documented post-run metadata correction');
const verifiedSources = JSON.parse(await readFile(resolve(verification.evidence, 'sources-after.json'), 'utf8'));
const verifiedMap = new Map(verifiedSources.map(f => [f.path, f.sha256]));
const sourceChanges = finalSources.filter(f => verifiedMap.get(f.path) !== f.sha256);
assert.deepEqual(sourceChanges.map(f => f.path), ['tooling/verify-structure.mjs']);
assert.equal(finalSources.length, verifiedSources.length);
assert.equal(hash(await readFile(new URL('./verify-structure-frozen-copy.mjs', import.meta.url))), verifiedMap.get('tooling/verify-structure.mjs'));
assert.equal(sourceChanges[0].sha256, addendum.postVerificationSourceChange.currentSha256);
assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
const currentEvidence = await fingerprint(['artifacts/evidence'], ['T032']);
const currentPredecessors = new Map(currentEvidence.map(f => [f.path, f.sha256]));
const frozenPredecessors = JSON.parse(await readFile(resolve(verification.evidence, 'predecessors-before.json'), 'utf8'));
for (const f of frozenPredecessors) assert.equal(currentPredecessors.get(f.path), f.sha256, 'Evidence changed after passing run: ' + f.path);
// These pre-run T031 continuation changes are disclosed, never rolled back or
// relabelled as unchanged. Every other kickoff path must retain its exact bytes.
const knownConcurrentPaths = ['artifacts/evidence/T031/android-boot-repair/finalize.mjs', 'artifacts/evidence/T031/current-verification.json', 'artifacts/evidence/T031/handoff.json'];
const concurrentChanges = kickoff.predecessorEvidence.filter(f => currentPredecessors.get(f.path) !== f.sha256);
assert.deepEqual(concurrentChanges.map(f => f.path), knownConcurrentPaths);
const frozenMap = new Map(frozenPredecessors.map(f => [f.path, f.sha256]));
const documentedConcurrentUpdates = concurrentChanges.map(f => {
  assert.equal(currentPredecessors.get(f.path), frozenMap.get(f.path));
  return { path: f.path, kickoffSha256: f.sha256, frozenRunAndCurrentSha256: frozenMap.get(f.path), originalByteCopies: currentEvidence.filter(c => c.sha256 === f.sha256).map(c => c.path), note: f.path.endsWith('/finalize.mjs') ? 'T031 helper script updated before this passing run; original hash retained, original script bytes not found. No native result or screenshot is this file.' : 'T031 continuation pointer updated before this passing run; original bytes also preserved at the listed immutable path(s).' };
});
const changes = [];
for (const f of kickoff.files) { let sha256; try { sha256 = createHash('sha256').update(await readFile(resolve(root, f.path))).digest('hex'); } catch { sha256 = 'missing'; } if (sha256 !== f.sha256) changes.push({ path: f.path, before: f.sha256, after: sha256 }); }
const prd = createHash('sha256').update(await readFile(resolve(root, 'docs/软件需求文档.md'))).digest('hex'); assert.equal(prd, kickoff.index.source.sha256.toLowerCase());
const gates = index.tasks.filter(t => ['T045','T066'].includes(t.id)).map(t => ({ id: t.id, ready: t.dependencies.every(id => index.tasks.find(d => d.id === id).status === 'done'), unsatisfied: t.dependencies.filter(id => index.tasks.find(d => d.id === id).status !== 'done') }));
const builtArtifacts = await fingerprint(['packages/structure-index/dist', 'apps/desktop/dist', 'packages/project-adapters/dist', 'packages/codegen-flutter/dist']);
const selected = index.tasks.find(t => t.id === 'T032'); assert.equal(selected.report, 'docs/coding/reports/T032.md');
assert.equal(selected.status, 'implemented'); assert.equal(selected.contractReady, true);
assert.ok(gates.every(g => !g.ready));
const reportBytes = await readFile(resolve(root, selected.report));
assert.ok(reportBytes.toString('utf8').includes('verification-addendum.json'));
const reportText = reportBytes.toString('utf8');
for (const match of reportText.matchAll(/\]\(([^)]+)\)/g)) {
  if (!/^(https?:|#)/.test(match[1])) {
    const target = resolve(root, 'docs/coding/reports', match[1].split('#')[0]);
    if (target !== resolve(root, 'artifacts/evidence/T032/handoff.json')) await readFile(target);
  }
}
await writeFile(new URL('./handoff.json', import.meta.url), JSON.stringify({ recordedAt: new Date().toISOString(), task: selected, verificationPath, verificationSha256: addendum.verificationSha256, addendumSha256: hash(addendumBytes), sourceFiles: finalSources.length, originalRunSourceFrozen: true, allCurrentSourcesExactlyMatchRun: false, productAndTestSourcesMatchRun: true, onlyPostRunChange: addendum.postVerificationSourceChange, frozenRunPredecessorFilesPreserved: frozenPredecessors.length, kickoffPredecessorPathsUnchanged: kickoff.predecessorEvidence.length - concurrentChanges.length, documentedConcurrentUpdates, prd, onlySelectedTaskFieldsChanged: true, taskIndexSha256: hash(await readFile(resolve(root, 'docs/coding/tasks.json'))), reportSha256: hash(reportBytes), changedExistingFilesSinceKickoff: changes, builtArtifacts, gates, inheritedPassedChecks: addendum.inheritedPassedChecks, inheritedExternalChecks: addendum.inheritedExternalChecks, externalResult: verification.externalResult, releaseReady: false }, null, 2) + '\n');
console.log(JSON.stringify({ selected: selected.status, contractReady: selected.contractReady, sourceFiles: finalSources.length, productAndTestSourcesMatchRun: true, frozenRunPredecessorFilesPreserved: frozenPredecessors.length, kickoffPredecessorPathsUnchanged: kickoff.predecessorEvidence.length - concurrentChanges.length, documentedConcurrentUpdates: concurrentChanges.length, changedFilesSinceKickoff: changes.length, gates, externalResult: verification.externalResult }));
