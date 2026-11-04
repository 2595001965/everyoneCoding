import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T004');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/renderer/main.tsx',
  'packages/storage/package.json', 'packages/storage/src/migrations.ts', 'packages/ui/package.json', 'packages/ui/src/index.tsx', 'packages/ui/src/style.css',
  'pnpm-lock.yaml', 'README.md', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tests/e2e/storage-smoke.mjs',
  'tests/storage/persistence.test.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs', 'docs/coding/tasks.json'];
const changed = [];
for (const file of originals) if (createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex') !== file.sha256) changed.push(file.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8'));
const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const previous = before.tasks.find(task => task.id === 'T004'); const current = after.tasks.find(task => task.id === 'T004'); const fields = ['status', 'contractReady', 'report'];
for (const name of Object.keys(previous)) if (!fields.includes(name)) assert.deepEqual(current[name], previous[name]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T004.md');
assert.deepEqual(after.tasks.filter(task => task.id !== 'T004'), before.tasks.filter(task => task.id !== 'T004'));
assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(task => task.id === id).dependencyPolicy, 'all_done');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
assert.equal(verification.results.length, 8); assert.ok(verification.results.every(item => item.result === 'passed' && item.exitCode === 0));
for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256);
for (const path of ['runtime-smoke.json', 'storage-regression/storage-smoke.json', 'engineering-regression/smoke.json', 'contracts-regression/smoke.json']) assert.equal(JSON.parse(await readFile(resolve(evidence, path), 'utf8')).result, 'passed');
const tests = JSON.parse(await readFile(resolve(evidence, 'runtime-tests.json'), 'utf8')); assert.equal(tests.results.length, 10); assert.ok(tests.results.every(item => item.result === 'passed'));
const storage = JSON.parse(await readFile(resolve(evidence, 'storage-regression/storage-tests.json'), 'utf8')); assert.equal(storage.results.length, 9); assert.ok(storage.results.every(item => item.result === 'passed'));
const gates = []; for (const id of ['T045', 'T066']) {
  const result = await run(process.execPath, ['tooling/verify-task.mjs', id], { echo: false }); assert.equal(result.exitCode, 2);
  gates.push({ task: id, nativeExitCode: result.exitCode, output: result.output });
}
await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results: gates }, null, 2) + '\n');
const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; await readFile(resolve(dirname(reportPath), match[1])); links++; }
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T004', taskFieldsChanged: fields,
  unchangedTasks: 66, changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, reportLinksChecked: links,
  artifactHashesChecked: verification.artifacts.length, runtimeResultsChecked: tests.results.length, storageResultsChecked: storage.results.length, releaseReady: false }, null, 2) + '\n');
console.log('T004 ownership, 66 unchanged tasks, report links, actual runtime/desktop/storage regressions, release gate refusal and artifact hashes passed.');
