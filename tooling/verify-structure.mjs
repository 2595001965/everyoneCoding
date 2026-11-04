import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T032');
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
import { sourceFingerprint, fingerprint } from './structure-evidence.mjs';
const evidence = resolve(root, 'artifacts/evidence/T032/runs', new Date().toISOString().replace(/[:.]/g, '-') + '-verify'); await mkdir(evidence, { recursive: true });
const before = await sourceFingerprint(), predecessors = await fingerprint(['artifacts/evidence'], ['T032']);
await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2)); await writeFile(resolve(evidence, 'predecessors-before.json'), JSON.stringify(predecessors, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/structure-index.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/design.test.mjs', 'tests/contracts/designer.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/annotations.test.mjs', 'tests/contracts/context.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/runtime/source-import.test.mjs', 'tests/runtime/codegen-flutter.test.mjs', 'tests/runtime/mobile-runtime.test.mjs', 'tests/runtime/ios.test.mjs']],
  ...['structure', 'annotations', 'design', 'memory', 'source-import', 'contracts', 'engineering'].map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']])
];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true });
  const env = { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir, EVERYONECODE_FLUTTER_SDK: process.env.EVERYONECODE_FLUTTER_SDK ?? resolve(root, 'artifacts/tools/flutter-3.47.7/flutter') };
  const result = await run(process.execPath, args, { env, timeout: 1200000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' }); console.log(`${name}: ${result.exitCode}`); if (result.exitCode !== 0) break;
}
const after = await sourceFingerprint(), predecessorAfter = await fingerprint(['artifacts/evidence'], ['T032']);
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const predecessorMap = new Map(predecessorAfter.map(f => [f.path, f.sha256])), predecessorPaths = new Set(predecessors.map(f => f.path));
const predecessorChanges = predecessors.filter(f => predecessorMap.get(f.path) !== f.sha256), predecessorAdditions = predecessorAfter.filter(f => !predecessorPaths.has(f.path));
const sourceFrozen = JSON.stringify(before) === JSON.stringify(after), predecessorEvidencePreserved = predecessorChanges.length === 0, passed = sourceFrozen && predecessorEvidencePreserved && results.length === stages.length && results.every(r => r.result === 'passed');
const summary = { recordedAt: new Date().toISOString(), task: 'T032', evidence, localResult: passed ? 'passed' : 'failed', sourceFrozen, predecessorEvidencePreserved, predecessorChanges, predecessorAdditions, sourceFiles: before.length, predecessorFiles: predecessors.length, results,
  inheritedPassedChecks: [{ task: 'T031', check: 'Android generated/imported project and three healthy cold boots on the recorded local API36 Intel host GLES configuration', evidence: 'artifacts/evidence/T031/android-boot-repair/handoff.json', nativeRerunInT032: false }],
  inheritedExternalChecks: ['T029/T030/T031 authenticated macOS/Xcode/iOS native run/selection/annotations/build/signing not_run; user confirmed no Apple environment', 'T028 physical ARM64/USB, native plugin network and production signing boundaries remain unverified', 'T026 final T046/T047/T050 consumers not run; T032 used Dart/Flutter consumers rechecked locally', 'remaining real mail/Google/GitHub/WeChat application callbacks; T010 contractReady=false blocks T011', 'remaining Provider/Agent complete external acceptance; existing T055 real-channel evidence preserved', 'T041 real AI commit suggestion/system credential manager/private repository authentication', 'Windows installer/update/signing/new-machine/cloud CI; five authorized tool versions/samples; deployment/recovery/commercial payment inputs', 'T005/T006/T017 historical evidence loss; current hashes cannot recreate missing bytes'],
  externalResult: 'incomplete', releaseReady: false, nativeApple: 'not_run', nativeAndroid: 'not_run', note: 'T032 local semantic extraction acceptance only; not native joint release acceptance' };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ evidence, localResult: summary.localResult, sourceFrozen, predecessorEvidencePreserved, externalResult: 'incomplete' }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
