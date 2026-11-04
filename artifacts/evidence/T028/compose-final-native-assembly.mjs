import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), sha = b => createHash('sha256').update(b).digest('hex');
const basePath = resolve(root, 'artifacts/evidence/T028/native/2026-10-26T09-13-35-195Z/native-acceptance-combined.json');
const probePath = resolve(root, process.argv[2] ?? 'artifacts/evidence/T028/imported-note/2026-10-26T12-35-08-994Z/verification.json');
const output = resolve(root, 'artifacts/evidence/T028/final-assembly', new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(output, { recursive: true });
const baseBytes = await readFile(basePath), base = JSON.parse(baseBytes), probeBytes = await readFile(probePath), probe = JSON.parse(probeBytes);
assert.equal(base.result, 'passed'); assert.equal(base.consumerAcceptance, 'passed'); assert.equal(base.sourceFrozen, true);
assert.equal(probe.result, 'passed'); assert.equal(probe.nativeAndroid, true); assert.equal(probe.sourceFrozen, true); assert.ok(probe.checks.every(c => c.result === 'passed'));
assert.equal(probe.previousProof.sha256, sha(baseBytes), 'The recorded previous canonical proof must match the immutable base proof');
const sources = probe.sources, current = new Map(sources.map(s => [s.path, s.sha256]));
for (const s of base.sources.filter(s => !s.path.startsWith('apps/desktop/dist/renderer/'))) assert.equal(current.get(s.path), s.sha256, 'Native execution/consumer source changed: ' + s.path);
for (const s of sources) assert.equal(sha(await readFile(resolve(root, s.path))), s.sha256, 'Current source/compiled native byte mismatch: ' + s.path);
const files = new Map();
async function bind(path, expected) { path = resolve(root, path); const bytes = await readFile(path), actual = sha(bytes); if (expected) assert.equal(actual, expected, 'Evidence changed: ' + path); if (files.has(path)) assert.equal(files.get(path), actual); files.set(path, actual); return bytes; }
for (const f of [...base.files, ...probe.files]) await bind(f.path, f.sha256);
await bind(basePath); await bind(probePath);
const snapshotPath = resolve(root, 'artifacts/evidence/T028/native/2026-10-26T09-13-35-195Z/active-vm-2026-10-26T11-23-14-682Z/executed-current-renderer-snapshot.json');
const snapshot = JSON.parse(await bind(snapshotPath));
for (const f of snapshot.files) { assert.equal(base.sources.find(s => s.path === f.path)?.sha256, f.sha256); await bind(f.snapshot, f.sha256); }
const buildPointer = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/windows-web-android-v1/engineering.build.json'), 'utf8'));
const buildPath = resolve(root, buildPointer.evidence), build = JSON.parse(await bind(buildPath, buildPointer.sha256)); assert.equal(build.result, 'passed'); assert.equal(build.exitCode, 0);
const assembled = sources.filter(s => s.path.startsWith('apps/desktop/dist/renderer/'));
assert.ok(assembled.some(s => s.path.endsWith('.js')) && assembled.some(s => s.path.endsWith('/index.html')));
for (const s of assembled) assert.equal(build.compilationArtifacts.find(a => a.path === s.path)?.sha256, s.sha256, 'Final engineering build does not match actually executed renderer');
const affected = [];
for (const path of ['packages/context/src/index.ts', 'packages/context/src/protocol.ts', 'apps/desktop/src/renderer/features/context/context-panel.tsx', 'apps/desktop/src/renderer/features/chat/agent-panel.tsx']) {
  const s = build.sourceFiles.find(s => s.path === path); assert.ok(s); assert.equal(sha(await readFile(path)), s.sha256); affected.push(s);
}
// These AI/context branches keep their own gate results. They are not promoted
// into native-device acceptance or real external model/mail/OAuth claims here.
const related = [];
for (const id of ['T020.ui', 'T011.ui']) {
  const pointer = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/windows-web-android-v1/' + id + '.json'), 'utf8'));
  const path = resolve(root, pointer.evidence), receipt = JSON.parse(await bind(path, pointer.sha256));
  related.push({ id, path, result: receipt.result, exitCode: receipt.exitCode, interpretation: 'Independent feature gate; no result is rewritten by the native assembly composition' });
}
const combined = { ...base, recordedAt: new Date().toISOString(), sources, sourceFrozen: true, files: [...files].map(([path, sha256]) => ({ path, sha256 })),
  checks: base.checks.map(c => c.name === 'desktop-device-selection-to-Dart' ? { ...c, evidence: [...c.evidence, probePath, resolve(probePath, '../imported-exact-source-temporary-instance.json'), resolve(probePath, '../imported-pending-note.json'), resolve(probePath, '../imported-note-reopened.json')] } : c),
  additionalNativeChecks: [...base.additionalNativeChecks, ...probe.checks],
  finalAssemblyValidation: { build: { path: buildPath, sourceHash: build.sourceHash, result: build.result, exitCode: build.exitCode }, immutablePreviousProof: { path: basePath, sha256: sha(baseBytes) }, previousRendererSnapshots: snapshotPath, actualCurrentRenderer: assembled,
    unchangedNativeExecutionAndConsumerDependencies: true, unrelatedChangedAssemblyBranches: affected, relatedFeatureGates: related,
    currentAssembledRendererNativeProbe: { path: probePath, sha256: sha(probeBytes), result: probe.result, sourceFrozen: probe.sourceFrozen },
    coverage: 'Previous physical Android core experiments, current main/StructurePanel active-VM/notes/reopen consumer tests and their original byte versions remain immutable. All bound native sources/backend JS are identical. Final assembled renderer is tied to a passed engineering build and actually booted twice with a new native imported run/Dart mapping/pending-note write/reopen/source preservation. Context/AI branches have their own independent feature gates; their changes do not count as additional native evidence.', publication: 'not_run', productionSigning: 'not_run' }, releaseReady: false };
const path = resolve(output, 'native-acceptance.json'); await writeFile(path, JSON.stringify(combined, null, 2) + '\n');
await writeFile(resolve(root, 'artifacts/evidence/T028/native-acceptance.json'), JSON.stringify(combined, null, 2) + '\n');
console.log(JSON.stringify({ path, result: combined.result, sourceFiles: sources.length, evidenceFiles: combined.files.length, actualCurrentRenderer: assembled, releaseReady: false }));
