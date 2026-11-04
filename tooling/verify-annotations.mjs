import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T031');
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T031/runs', new Date().toISOString().replace(/[:.]/g, '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function tree(dirs, skip = []) {
  const files = [];
  async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle', ...skip].includes(e.name)) continue; const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
  for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path));
}
async function sources() {
  const files = await tree(['apps', 'packages', 'templates', 'tests', 'tooling']);
  for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) files.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await sources(), previous = await tree(['artifacts/evidence'], ['T031']); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
await writeFile(resolve(evidence, 'predecessor-evidence-before.json'), JSON.stringify(previous, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/annotations.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/design.test.mjs', 'tests/contracts/designer.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/context.test.mjs', 'tests/contracts/workbench.test.mjs', 'tests/runtime/preview-web.test.mjs', 'tests/runtime/mobile-runtime.test.mjs', 'tests/runtime/ios.test.mjs', 'tests/runtime/context-agent.test.mjs']],
  ['annotations-ui', ['tests/e2e/annotations-smoke.mjs']], ['design-ui-consumer', ['tests/e2e/design-smoke.mjs']], ['context-ui-consumer', ['tests/e2e/context-smoke.mjs']],
  ['preview-web-ui-consumer', ['tests/e2e/preview-web-smoke.mjs']], ['android-ui-consumer', ['tests/e2e/android-smoke.mjs']], ['ios-ui-consumer', ['tests/e2e/ios-smoke.mjs']], ['contracts-ui-consumer', ['tests/e2e/contracts-smoke.mjs']]
];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true });
  const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_STORAGE_EVIDENCE_DIR: dir }, timeout: 1200000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(`${name}: ${result.exitCode}`); if (result.exitCode !== 0) break;
}
const after = await sources(), previousAfter = await tree(['artifacts/evidence'], ['T031']);
const frozen = JSON.stringify(before) === JSON.stringify(after), preserved = JSON.stringify(previous) === JSON.stringify(previousAfter);
await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2)); await writeFile(resolve(evidence, 'predecessor-evidence-after.json'), JSON.stringify(previousAfter, null, 2));
const passed = frozen && preserved && results.length === stages.length && results.every(r => r.result === 'passed');
const summary = { recordedAt: new Date().toISOString(), task: 'T031', evidence, localResult: passed ? 'passed' : 'failed', sourceFrozen: frozen, predecessorEvidencePreserved: preserved, sourceFiles: before.length, previousEvidenceFiles: previous.length, results,
  acceptance: { threeTargetDesigns: 'See annotations-ui and contracts-and-consumers; actual design objects, not native mobile runtime', nativeWebAndroidIosJointRuntime: 'incomplete; actual Web/Android supplemental evidence is recorded separately; T030 authenticated Apple environment is unavailable and native iOS remains not_run' },
  externalResult: 'incomplete', releaseReady: false, inheritedExternalChecks: ['T030/T029 authenticated macOS/Xcode/iOS device or simulator: native run/selection, annotation refresh/rename, build/signing and failure acceptance not_run', 'T026 final shared consumers T046/T047/T050 not verified; used consumers rechecked here', 'remaining real mail and Google/GitHub/WeChat callbacks; T010 contractReady=false still blocks T011', 'remaining Provider/Agent complete external acceptance; existing T055 real-channel passed evidence preserved', 'Windows installer/update/signing/new-machine/cloud CI', 'five authorized tool-version samples; deployment/recovery/payment inputs', 'T005/T006 disclosed historical evidence loss; current evidence hash preservation does not reconstruct lost bytes'] };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T031/current-verification.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ evidence, localResult: summary.localResult, sourceFrozen: frozen, predecessorEvidencePreserved: preserved, externalResult: summary.externalResult }));
if (!passed) process.exitCode = 1; else if (process.argv.includes('--strict-external')) process.exitCode = 2;
