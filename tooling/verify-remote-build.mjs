import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T029');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T029/runs', new Date().toISOString().replace(/[:.]/g, '-') + '-verify'); await mkdir(evidence, { recursive: true });
async function sources() {
  const files = [];
  async function walk(dir) { for (const entry of await readdir(dir, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle'].includes(entry.name)) continue; const path = resolve(dir, entry.name); if (entry.isDirectory()) await walk(path); else if (entry.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
  for (const dir of ['apps', 'packages', 'templates', 'tests', 'tooling']) await walk(resolve(root, dir));
  for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) files.push({ path: file, sha256: createHash('sha256').update(await readFile(resolve(root, file))).digest('hex') });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await sources(); await writeFile(resolve(evidence, 'sources-before.json'), JSON.stringify(before, null, 2));
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/runtime/remote-build.test.mjs', 'tests/runtime/jobs.test.mjs', 'tests/runtime/projects.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/workbench.test.mjs']],
  ['builds-ui', ['tests/e2e/builds-smoke.mjs']], ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']], ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']],
];
const results = [];
for (const [name, args] of stages) {
  const dir = resolve(evidence, name); await mkdir(dir, { recursive: true });
  const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: dir, EVERYONECODE_TEST_EVIDENCE_DIR: dir }, timeout: 900000, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); console.log(`${name}: ${result.exitCode}`);
  if (result.exitCode !== 0) break;
}
const external = await run(process.execPath, ['tooling/verify-remote-build-external.mjs'], { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: resolve(evidence, 'external') }, timeout: 1100000, echo: false }); await writeFile(resolve(evidence, 'external.log'), external.output);
const externalResult = JSON.parse(await readFile(resolve(evidence, 'external/remote-build-external.json'), 'utf8'));
const after = await sources(); const frozen = JSON.stringify(before) === JSON.stringify(after); await writeFile(resolve(evidence, 'sources-after.json'), JSON.stringify(after, null, 2));
const passed = frozen && results.length === stages.length && results.every(r => r.result === 'passed');
const summary = { recordedAt: new Date().toISOString(), task: 'T029', node: process.version, platform: process.platform, localResult: passed ? 'passed' : 'failed', sourceFrozen: frozen, sourceFiles: before.length, externalResult: externalResult.result, releaseReady: false, results, inheritedExternalChecks: ['T006/T005 historical evidence overwrite remains disclosed', 'macOS/Xcode/iOS native run, build and signing', 'remaining real email/OAuth/WeChat callbacks', 'unresolved Provider and end-to-end upstream acceptance', 'Windows installer/update/signing and new-machine/cloud CI', 'five authorized external tool samples, deployment/recovery and commercial payment inputs'] };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(summary, null, 2)); await writeFile(resolve(root, 'artifacts/evidence/T029/current-verification.json'), JSON.stringify({ evidence, ...summary }, null, 2));
console.log(JSON.stringify({ evidence, localResult: summary.localResult, externalResult: summary.externalResult, sourceFrozen: frozen }));
if (!passed || external.exitCode !== 0) process.exitCode = 1; else if (process.argv.includes('--strict-external') && externalResult.result !== 'passed') process.exitCode = 2;
