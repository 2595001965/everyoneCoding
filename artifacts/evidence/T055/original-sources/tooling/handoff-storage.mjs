import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';

const evidence = resolve(root, 'artifacts/evidence/T003');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['README.md', 'apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/renderer/main.tsx',
  'packages/domain/src/index.ts', 'packages/ui/package.json', 'packages/ui/src/index.tsx', 'packages/ui/src/style.css', 'pnpm-lock.yaml',
  'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs', 'tooling/handoff-task.mjs', 'docs/coding/tasks.json'];
const changed = [];
for (const file of originals) if (createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex') !== file.sha256) changed.push(file.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8'));
const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const previous = before.tasks.find(task => task.id === 'T003'); const current = after.tasks.find(task => task.id === 'T003');
const fields = ['status', 'contractReady', 'report'];
for (const name of Object.keys(previous)) if (!fields.includes(name)) assert.deepEqual(current[name], previous[name]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T003.md');
assert.deepEqual(after.tasks.filter(task => task.id !== 'T003'), before.tasks.filter(task => task.id !== 'T003'));
assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(task => task.id === id).dependencyPolicy, 'all_done');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
assert.equal(verification.results.length, 7); assert.ok(verification.results.every(item => item.result === 'passed' && item.exitCode === 0));
assert.equal(JSON.parse(await readFile(resolve(evidence, 'final-cli.json'), 'utf8')).nativeExitCode, 0);
for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256);
for (const path of ['storage-smoke.json', 'engineering-regression/smoke.json', 'contracts-regression/smoke.json']) assert.equal(JSON.parse(await readFile(resolve(evidence, path), 'utf8')).result, 'passed');
const storage = JSON.parse(await readFile(resolve(evidence, 'storage-tests.json'), 'utf8')); assert.equal(storage.results.length, 9); assert.ok(storage.results.every(item => item.result === 'passed'));
const release = JSON.parse(await readFile(resolve(evidence, 'release-gates.json'), 'utf8')); assert.ok(release.results.every(item => item.nativeExitCode === 2));
const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let reportLinks = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) {
  if (/^https?:/.test(match[1])) continue;
  await readFile(resolve(dirname(reportPath), match[1])); reportLinks++;
}
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', selectedTask: 'T003', unchangedTasks: 66,
  taskFieldsChanged: fields, changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, artifactHashesChecked: verification.artifacts.length,
  reportLinksChecked: reportLinks, storageTestsChecked: storage.results.length, releaseReady: false }, null, 2) + '\n');
console.log('T003 source ownership, 66 unchanged tasks, report links, storage and regression evidence passed.');
