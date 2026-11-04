import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';

if (process.argv[2] === 'T003') { await import('./handoff-storage.mjs'); process.exit(0); }
if (process.argv[2] !== 'T002') throw new Error('No source ownership manifest for this task');
const evidence = resolve(root, 'artifacts/evidence/T002');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/renderer/main.tsx',
  'apps/platform-api/package.json', 'apps/platform-api/src/server.ts', 'apps/portal/package.json', 'apps/portal/src/main.tsx', 'packages/ui/package.json',
  'packages/ui/src/index.tsx', 'packages/ui/src/style.css', 'pnpm-lock.yaml', 'README.md', 'tests/e2e/engineering-smoke.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs', 'docs/coding/tasks.json'];
const changed = [];
for (const file of originals) if (createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex') !== file.sha256) changed.push(file.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8'));
const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const previous = before.tasks.find(task => task.id === 'T002'); const current = after.tasks.find(task => task.id === 'T002');
const fields = ['status', 'contractReady', 'report'];
for (const key of Object.keys(previous)) if (!fields.includes(key)) assert.deepEqual(current[key], previous[key]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T002.md');
assert.deepEqual(after.tasks.filter(task => task.id !== 'T002'), before.tasks.filter(task => task.id !== 'T002'));
assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(task => task.id === id).dependencyPolicy, 'all_done');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
assert.equal(verification.results.length, 6); assert.ok(verification.results.every(item => item.result === 'passed' && item.exitCode === 0));
assert.equal(JSON.parse(await readFile(resolve(evidence, 'final-cli.json'), 'utf8')).nativeExitCode, 0);
assert.equal(JSON.parse(await readFile(resolve(evidence, 'unsupported-task.json'), 'utf8')).nativeExitCode, 2);
for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256);
for (const path of ['smoke.json', 'engineering-regression/smoke.json']) assert.equal(JSON.parse(await readFile(resolve(evidence, path), 'utf8')).result, 'passed');
const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8');
let reportLinks = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) {
  if (/^https?:/.test(match[1])) continue;
  await readFile(resolve(dirname(reportPath), match[1])); reportLinks++;
}
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', selectedTask: 'T002', unchangedTasks: 66,
  taskFieldsChanged: fields, changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, artifactHashesChecked: verification.artifacts.length,
  reportLinksChecked: reportLinks, releaseReady: false }, null, 2) + '\n');
console.log('T002 source ownership, 66 unchanged tasks, report links and artifact evidence passed.');
