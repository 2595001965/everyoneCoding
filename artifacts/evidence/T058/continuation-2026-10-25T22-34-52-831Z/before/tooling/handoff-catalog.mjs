import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T052'), hash = b => createHash('sha256').update(b).digest('hex');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['README.md', 'pnpm-lock.yaml', 'apps/desktop/package.json', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/node/provider-host.ts', 'apps/desktop/src/node/openai-host.ts', 'apps/desktop/src/node/anthropic-host.ts', 'apps/desktop/src/renderer/features/models/models-panel.tsx', 'packages/contracts/src/index.ts', 'packages/providers/src/index.ts', 'packages/providers/src/protocol.ts', 'packages/providers/src/openai/protocol.ts', 'packages/providers/src/anthropic/protocol.ts', 'packages/agent-runtime/src/index.ts', 'apps/platform-api/src/server.ts', 'apps/platform-api/src/accounts/migrate.ts', 'apps/portal/src/main.tsx', 'apps/portal/src/account-panel.css', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'docs/coding/tasks.json'];
const changed = [];
for (const item of original) if (hash(await readFile(resolve(root, item.path))) !== item.sha256) changed.push(item.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const previous = JSON.parse(await readFile(resolve(evidence, 'predecessor-files.json'), 'utf8'));
for (const item of previous) assert.equal(hash(await readFile(resolve(root, item.path))), item.sha256, 'Previous evidence changed: ' + item.path);
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')), after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
assert.deepEqual(before.tasks.filter(t => t.id !== 'T052'), after.tasks.filter(t => t.id !== 'T052')); assert.deepEqual({ ...before, tasks: null }, { ...after, tasks: null });
const task = after.tasks.find(t => t.id === 'T052'), old = before.tasks.find(t => t.id === 'T052');
for (const key of Object.keys(task)) if (!['status', 'contractReady', 'report'].includes(key)) assert.deepEqual(task[key], old[key]);
assert.equal(task.status, 'done'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T052.md');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.results.length, 8); assert.ok(verification.results.every(r => r.exitCode === 0 && r.result === 'passed'));
const final = JSON.parse(await readFile(resolve(evidence, 'final-checks.json'), 'utf8'));
assert.equal(final.localResult, 'passed'); assert.equal(final.results.length, 4); assert.ok(final.results.every(r => r.exitCode === 0 && r.result === 'passed'));
assert.deepEqual(final.standardArtifactChanges, ['packages/remote-catalog/dist/index.js']);
for (const item of final.artifacts) assert.equal(hash(await readFile(resolve(root, item.path))), item.sha256, 'Verified artifact differs: ' + item.path);
const contracts = JSON.parse(await readFile(resolve(evidence, 'final-contracts/catalog-tests.json'), 'utf8')), ui = JSON.parse(await readFile(resolve(evidence, 'final-ui/catalog-smoke.json'), 'utf8'));
assert.ok(contracts.checks.every(r => r.result === 'passed')); assert.match(contracts.database, /18\.6/); assert.equal(ui.result, 'passed'); assert.equal(ui.checks.length, 10);
const reportPath = resolve(root, task.report), report = await readFile(reportPath, 'utf8'); let links = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; await readFile(resolve(dirname(reportPath), match[1])); links++; }
const releaseGates = [];
for (const id of ['T045', 'T066']) { const gate = after.tasks.find(t => t.id === id); assert.equal(gate.dependencyPolicy, 'all_done'); const result = await run(process.execPath, ['tooling/verify-task.mjs', id], { echo: false }); assert.equal(result.exitCode, 2); releaseGates.push({ id, exitCode: result.exitCode, notDone: gate.dependencies.filter(dep => after.tasks.find(t => t.id === dep).status !== 'done') }); }
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', selectedTask: 'T052', changedOriginalFiles: changed, preservedOriginalFiles: original.length - changed.length, preservedPreviousEvidence: previous.length,
  unchangedOtherTasks: 66, reportLinksChecked: links, artifactHashesChecked: final.artifacts.length, releaseGates, inheritedExternalChecks: verification.inheritedExternalChecks, releaseReady: false }, null, 2) + '\n');
console.log('T052 source ownership, 66 unchanged tasks, previous evidence, verified artifacts and report links passed.');
