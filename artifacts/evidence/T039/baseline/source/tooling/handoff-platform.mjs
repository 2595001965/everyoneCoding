import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T007');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['.env.example', 'README.md', 'package.json', 'packages/contracts/src/index.ts', 'apps/platform-api/src/server.ts', 'apps/portal/src/main.tsx', 'tooling/verify-task.mjs', 'docs/coding/tasks.json'];
const changed = [];
for (const item of original) if (hash(await readFile(resolve(root, item.path))) !== item.sha256) changed.push(item.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8'));
const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
assert.deepEqual(after.tasks.filter(task => task.id !== 'T007'), before.tasks.filter(task => task.id !== 'T007'));
assert.deepEqual({ ...before, tasks: null }, { ...after, tasks: null });
const task = after.tasks.find(task => task.id === 'T007'); const old = before.tasks.find(task => task.id === 'T007');
for (const key of Object.keys(task)) if (!['status', 'contractReady', 'report'].includes(key)) assert.deepEqual(task[key], old[key]);
assert.equal(task.status, 'done'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T007.md');
for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(task => task.id === id).dependencyPolicy, 'all_done');
const aggregate = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
const final = JSON.parse(await readFile(resolve(evidence, 'final-checks.json'), 'utf8'));
assert.equal(aggregate.localResult, 'passed'); assert.equal(aggregate.results.length, 7);
assert.equal(final.localResult, 'passed'); assert.equal(final.results.length, 4);
for (const result of [...aggregate.results, ...final.results]) { assert.equal(result.result, 'passed'); assert.equal(result.exitCode, 0); }
for (const result of final.releaseGates) assert.equal(result.exitCode, 2);
for (const item of final.artifacts) assert.equal(hash(await readFile(resolve(root, item.path))), item.sha256);
const ui = JSON.parse(await readFile(resolve(evidence, 'final-platform-ui/platform-smoke.json'), 'utf8'));
assert.equal(ui.result, 'passed'); assert.equal(ui.checks.length, 7); assert.ok(ui.checks.every(check => check.result === 'passed'));
const contracts = JSON.parse(await readFile(resolve(evidence, 'final-platform-contracts/platform-accounts.json'), 'utf8'));
assert.ok(contracts.checks.every(check => check.result === 'passed')); assert.match(contracts.database, /18\.6/);
const reportPath = resolve(root, task.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) {
  if (/^https?:/.test(match[1])) continue;
  await readFile(resolve(dirname(reportPath), match[1])); links++;
}
const releaseBlockers = ['T045', 'T066'].map(id => { const gate = after.tasks.find(item => item.id === id); return { id, notDone: gate.dependencies.filter(dep => after.tasks.find(item => item.id === dep)?.status !== 'done') }; });
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', selectedTask: 'T007', changedOriginalFiles: changed,
  preservedOriginalFiles: original.length - changed.length, originalFiles: original.length, unchangedOtherTasks: 66, unchangedExistingReports: original.filter(item => /docs\/coding\/reports\/T\d+\.md/.test(item.path)).length,
  artifactHashesChecked: final.artifacts.length, reportLinksChecked: links, releaseBlockers, releaseReady: false }, null, 2) + '\n');
console.log('T007 ownership, 66 unchanged tasks, all existing reports, final artifact hashes and report links passed.');
