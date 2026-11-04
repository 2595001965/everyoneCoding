import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T030');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T030/runs', new Date().toISOString().replace(/[:.]/g, '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function sources() {
  const files = [];
  async function walk(dir) { for (const entry of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle'].includes(entry.name)) continue; const path = resolve(dir, entry.name); if (entry.isDirectory()) await walk(path); else if (entry.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
  for (const dir of ['apps', 'packages', 'templates', 'tests', 'tooling']) await walk(resolve(root, dir));
  for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) files.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await sources(); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/runtime/ios.test.mjs', 'tests/runtime/remote-build.test.mjs', 'tests/runtime/mobile-runtime.test.mjs', 'tests/runtime/codegen-flutter.test.mjs', 'tests/runtime/source-import.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/workbench.test.mjs']],
  ['actual-Flutter-bridge-NOT-iOS', ['tooling/verify-ios-bridge.mjs']], ['ios-desktop-ui', ['tests/e2e/ios-smoke.mjs']], ['builds-ui-consumer', ['tests/e2e/builds-smoke.mjs']], ['android-ui-consumer', ['tests/e2e/android-smoke.mjs']],
];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true });
  const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir }, timeout: 900000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(`${name}: ${result.exitCode}`);
  if (result.exitCode !== 0) break;
}
const external = await run(process.execPath, ['tooling/verify-ios-external.mjs', ...(process.argv.includes('--strict-external') ? ['--strict-external'] : [])], { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: resolve(evidence, 'external') }, timeout: 1800000, echo: false });
await writeFile(resolve(evidence, 'external.log'), external.output); const externalResult = JSON.parse(await readFile(resolve(evidence, 'external/ios-external.json'), 'utf8'));
const after = await sources(); const frozen = JSON.stringify(before) === JSON.stringify(after); await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const passed = frozen && results.length === stages.length && results.every(result => result.result === 'passed');
const summary = { recordedAt: new Date().toISOString(), task: 'T030', localResult: passed ? 'passed' : 'failed', sourceFrozen: frozen, sourceFiles: before.length, nativeAppleResult: externalResult.result, externalProcessExitCode: external.exitCode, externalResult: 'incomplete', releaseReady: false, results, inheritedExternalChecks: ['T029 authenticated macOS/Xcode/iOS run/build/signing not_run', 'T026 final shared consumers T046/T047/T050 not verified; own used consumers rechecked here', 'remaining real mail/Google/GitHub/WeChat callbacks', 'remaining Provider/Agent/upstream complete acceptance; T055 own passed evidence preserved', 'Windows installer/update/signing/new-machine/cloud CI', 'five authorized external-tool samples, deployment/recovery/payment inputs', 'T005/T006 disclosed historical evidence loss'] };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T030/current-verification.json'), JSON.stringify({ evidence, ...summary }, null, 2));
console.log(JSON.stringify({ evidence, localResult: summary.localResult, nativeAppleResult: summary.nativeAppleResult, sourceFrozen: frozen }));
if (!passed || external.exitCode === 1) process.exitCode = 1; else if (process.argv.includes('--strict-external') && externalResult.result !== 'passed') process.exitCode = 2;
