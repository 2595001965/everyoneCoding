import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { configureAndroidEnvironment } from '../../../../tooling/android/environment.mjs';
import { root, run } from '../../../../tooling/process.mjs';

configureAndroidEnvironment(root);
const directory = resolve('artifacts/evidence/T031/android-boot-repair/current-integration-1'); await mkdir(directory);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function sources() {
  const result = [];
  async function walk(path) { for (const entry of await readdir(path, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle'].includes(entry.name)) continue; const file = resolve(path, entry.name); if (entry.isDirectory()) await walk(file); else if (entry.isFile()) result.push({ path: relative(root, file).replaceAll('\\', '/'), sha256: digest(await readFile(file)) }); } }
  for (const path of ['apps', 'packages', 'templates', 'tests', 'tooling']) await walk(resolve(root, path));
  for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) result.push({ path, sha256: digest(await readFile(path)) });
  return result.sort((a, b) => a.path.localeCompare(b.path));
}
const before = await sources(); await writeFile(resolve(directory, 'sources-before.json'), JSON.stringify(before, null, 2));
const baseline = JSON.parse(await readFile('artifacts/evidence/T031/current-verification.json', 'utf8'));
const nativeSources = JSON.parse(await readFile(resolve(baseline.evidence, 'sources-after.json'), 'utf8'));
const repairPaths = ['packages/mobile-runtime/src/android/environment.ts', 'packages/mobile-runtime/src/android/service.ts', 'tests/runtime/mobile-runtime.test.mjs', 'tooling/android/environment.mjs', 'tooling/android/run-tool.ps1'];
for (const path of repairPaths) assert.equal(before.find(source => source.path === path)?.sha256, nativeSources.find(source => source.path === path)?.sha256, 'Do not overwrite or silently rebase Android repair code: ' + path);
const indexBefore = await readFile('docs/coding/tasks.json');
const results = [];
for (const [name, args] of [
  ['android-annotations-contracts', ['--test', '--test-concurrency=1', 'tests/runtime/mobile-runtime.test.mjs', 'tests/contracts/annotations.test.mjs']],
  ['android-entry-ui', ['tests/e2e/android-smoke.mjs']],
  ['annotations-entry-ui', ['tests/e2e/annotations-smoke.mjs']]
]) {
  const evidence = resolve(directory, name); await mkdir(evidence);
  const result = await run(process.execPath, args, { env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: evidence, EVERYONECODE_TEST_EVIDENCE_DIR: evidence, EVERYONECODE_STORAGE_EVIDENCE_DIR: evidence }, timeout: 300000, echo: false });
  await writeFile(resolve(directory, name + '.log'), result.output); results.push({ name, exitCode: result.exitCode }); console.log(name + ': ' + result.exitCode); if (result.exitCode !== 0) break;
}
const after = await sources(), indexAfter = await readFile('docs/coding/tasks.json');
await writeFile(resolve(directory, 'sources-after.json'), JSON.stringify(after, null, 2));
const frozen = JSON.stringify(before) === JSON.stringify(after), passed = frozen && results.length === 3 && results.every(result => result.exitCode === 0);
const nativeMap = new Map(nativeSources.map(source => [source.path, source.sha256]));
const currentChangesAfterNativeVerification = after.filter(source => nativeMap.get(source.path) !== source.sha256);
const result = { recordedAt: new Date().toISOString(), task: 'T031', request: 'Android startup repair', localScope: 'Current Android and annotations contracts and real Electron entry consumers, after independent T032 integration edits; not a replacement for full-workspace or native acceptance', result: passed ? 'passed' : 'failed', sourceFrozen: frozen, results, sourceFiles: after.length, repairPathsUnchangedSinceNativePass: repairPaths, currentChangesAfterNativeVerification, taskIndexBeforeSha256: digest(indexBefore), taskIndexAfterSha256: digest(indexAfter), taskIndexUnchangedDuringCheck: digest(indexBefore) === digest(indexAfter), nativeAcceptance: 'See earlier generated-3/imported-3 with their own frozen source manifest; this scoped check is not a new native run', sourceManifest: resolve(directory, 'sources-after.json') };
await writeFile(resolve(directory, 'verification.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ result: result.result, sourceFrozen: frozen, sourceFiles: after.length, postNativeChanges: currentChangesAfterNativeVerification.length }));
if (!passed) process.exitCode = 1;
