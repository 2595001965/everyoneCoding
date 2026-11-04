import { readFile, writeFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { root } from './process.mjs';

const evidence = resolve(root, 'artifacts/evidence/T008');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const originalIndex = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8'));
const currentIndex = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const allowed = new Set(['.env.example', 'README.md', 'package.json', 'pnpm-lock.yaml', 'apps/platform-api/package.json',
  'apps/platform-api/src/accounts/service.ts', 'apps/platform-api/src/accounts/migration.ts', 'apps/platform-api/src/accounts/migrate.ts', 'apps/platform-api/src/server.ts', 'apps/platform-api/src/main.ts',
  'apps/portal/index.html', 'apps/portal/src/main.tsx', 'apps/portal/src/account-panel.tsx', 'packages/contracts/src/index.ts',
  'tests/integration/platform-accounts.test.mjs', 'tooling/verify-task.mjs', 'docs/coding/tasks.json']);
const changed = []; const preserved = [];
for (const item of original) {
  const sha256 = createHash('sha256').update(await readFile(resolve(root, item.path))).digest('hex');
  if (sha256 !== item.sha256) { assert.ok(allowed.has(item.path), 'Unexpected original file change: ' + item.path); changed.push({ path: item.path, before: item.sha256, after: sha256 }); }
  else preserved.push(item.path);
}
const { tasks: oldTasks, ...oldMetadata } = originalIndex; const { tasks: tasks, ...metadata } = currentIndex;
assert.deepEqual(metadata, oldMetadata); assert.equal(tasks.length, oldTasks.length);
for (const old of oldTasks) {
  const current = tasks.find(value => value.id === old.id);
  if (old.id !== 'T008') assert.deepEqual(current, old);
  else {
    assert.equal(current.status, 'implemented'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T008.md');
    const omit = ({ status: _status, contractReady: _ready, report: _report, ...rest }) => rest;
    assert.deepEqual(omit(current), omit(old));
  }
}
const reportPath = resolve(root, 'docs/coding/reports/T008.md'); const report = await readFile(reportPath, 'utf8'); const links = [];
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) {
  if (/^https?:/.test(match[1])) continue;
  const path = resolve(dirname(reportPath), match[1].split('#')[0]);
  // This report links to the output this check is about to create. Validate that
  // single self-reference after writing, rather than requiring a stale result.
  if (path !== resolve(evidence, 'handoff.json')) await access(path);
  links.push(match[1]);
}
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.results.length, 8); assert.ok(verification.results.every(step => step.exitCode === 0));
const ui = JSON.parse(await readFile(resolve(evidence, 'email-ui/email-smoke.json'), 'utf8')); assert.equal(ui.result, 'passed'); assert.equal(ui.checks.length, 8);
const prerequisites = ['T007'].map(id => ({ id, status: tasks.find(value => value.id === id).status, contractReady: tasks.find(value => value.id === id).contractReady }));
const gates = ['T045','T066'].map(id => { const task = tasks.find(value => value.id === id); return { id, policy: task.dependencyPolicy, allDone: task.dependencies.every(dependency => tasks.find(value => value.id === dependency).status === 'done') }; });
assert.ok(gates.every(gate => gate.policy === 'all_done' && !gate.allDone));
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T008',
  changed, preservedOriginalFiles: preserved.length, preservedPriorReports: preserved.filter(path => /^docs\/coding\/reports\/T\d+\.md$/.test(path)),
  taskIndex: 'Only T008 status/contractReady/report changed; dependencies/requirements/other tasks/metadata preserved', reportLinksChecked: links.length,
  prerequisites, gates, localResult: verification.localResult, externalEmail: 'not_run', externalResult: 'incomplete', releaseReady: false,
  baselineCoverage: 'Source/document hashes; artifacts excluded by kickoff. No claim of reconstructing prior lost evidence.' }, null, 2) + '\n');
await access(resolve(evidence, 'handoff.json'));
console.log(`T008 handoff passed: ${changed.length} authorized existing files changed, ${preserved.length} preserved; local verified, external incomplete.`);
