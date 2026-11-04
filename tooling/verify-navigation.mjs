import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T034');
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
import { sourceFingerprint, fingerprint } from './structure-evidence.mjs';
if (process.argv.slice(2).filter(a => !['--', 'T034', '--strict-external'].includes(a)).length) throw Error('Usage: pnpm verify:task -- T034 [--strict-external]');
const evidence = resolve(root, 'artifacts/evidence/T034/runs', new Date().toISOString().replace(/[:.]/g, '-') + '-verify'); await mkdir(evidence, { recursive: true });
const before = await sourceFingerprint(), predecessors = await fingerprint(['artifacts/evidence'], ['T034']);
await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2)); await writeFile(resolve(evidence, 'predecessors-before.json'), JSON.stringify(predecessors, null, 2));
const stages = [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/navigation.test.mjs', 'tests/contracts/api-index.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/structure-index.test.mjs', 'tests/contracts/annotations.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/contracts/git-source-lease.test.mjs', 'tests/runtime/source-import.test.mjs', 'tests/runtime/preview-web.test.mjs', 'tests/runtime/codegen-flutter.test.mjs']],
  ['navigation-orphan-draft-ui', ['tests/e2e/navigation-orphan-draft.mjs']],
  ...['navigation', 'api-index', 'annotations', 'structure', 'preview-web', 'workbench', 'contracts', 'engineering'].map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']])];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true });
  const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir, EVERYONECODE_FLUTTER_SDK: process.env.EVERYONECODE_FLUTTER_SDK ?? resolve(root, 'artifacts/tools/flutter-3.47.7/flutter') }, timeout: 1200000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' }); console.log(`${name}: ${result.exitCode}`); if (result.exitCode !== 0) break;
}
const after = await sourceFingerprint(), current = await fingerprint(['artifacts/evidence'], ['T034']), map = new Map(current.map(f => [f.path, f.sha256]));
const predecessorChanges = predecessors.filter(f => map.get(f.path) !== f.sha256), sourceFrozen = JSON.stringify(before) === JSON.stringify(after), passed = sourceFrozen && !predecessorChanges.length && results.length === stages.length && results.every(r => r.result === 'passed');
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const summary = { recordedAt: new Date().toISOString(), task: 'T034', evidence, node: process.version, platform: process.platform, localResult: passed ? 'passed' : 'failed', sourceFrozen, predecessorEvidencePreserved: !predecessorChanges.length, predecessorChanges, sourceFiles: before.length, predecessorFiles: predecessors.length, results,
  inheritedPassedChecks: ['T031 generated/imported native Android and healthy cold boots in the recorded local API36 Intel host GLES environment; not rerun in T034', 'Existing T007/T054 PostgreSQL and T055 own two real-channel evidence; not rerun here'],
  inheritedExternalChecks: [
    'T029/T030/T031/T032/T033 authenticated macOS/Xcode/iOS native run/mapping/annotations/build/signing and Apple failure recovery not_run; existing user confirmed no environment',
    'T028 physical ARM64/USB, native plugin networking and production signing boundaries; T026 final T046/T047/T050 consumers not run',
    'Remaining real mail and Google/GitHub/WeChat callbacks; T010.contractReady=false still blocks T011',
    'Remaining T013/T014/Agent complete external validation and old unknown gateway costs; T055 own channel acceptance does not erase them',
    'T041 real AI commit suggestion, system credential manager and external private repository authentication',
    'Windows installer/update/signing/new machine/cloud CI; five authorized tool versions/samples; deployment/operations/recovery/commercial payment inputs',
    'T005/T006/T017 historical evidence loss; current hashes cannot reconstruct missing original bytes'
  ], externalResult: 'incomplete', releaseReady: false, nativeAndroid: 'not_run', nativeApple: 'not_run',
  artifacts: passed ? await fingerprint(['packages/navigation/dist', 'packages/api-index/dist', 'packages/preview-web/dist', 'packages/ui/dist', 'apps/desktop/dist']) : [] };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); console.log(JSON.stringify({ evidence, localResult: summary.localResult, sourceFrozen, predecessorEvidencePreserved: summary.predecessorEvidencePreserved, externalResult: 'incomplete', releaseReady: false }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
