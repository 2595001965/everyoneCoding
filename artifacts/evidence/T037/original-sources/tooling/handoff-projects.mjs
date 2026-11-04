import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T006');
const read = async name => JSON.parse(await readFile(resolve(evidence, name), 'utf8'));
const originals = await read('original-files.json');
const allowed = ['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/renderer/main.tsx',
  'docs/coding/tasks.json', 'packages/runtime/src/index.ts', 'packages/runtime/src/process.ts', 'packages/storage/src/index.ts', 'packages/storage/src/migrations.ts',
  'packages/ui/package.json', 'packages/ui/src/index.tsx', 'packages/ui/src/storage-panel.tsx', 'packages/ui/src/style.css', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx',
  'pnpm-lock.yaml', 'README.md', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tests/e2e/storage-smoke.mjs', 'tests/e2e/workbench-smoke.mjs', 'tests/storage/persistence.test.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs'];
const changed = [];
for (const file of originals) if (createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex') !== file.sha256) changed.push(file.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = await read('original-tasks.json'); const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const old = before.tasks.find(t => t.id === 'T006'); const current = after.tasks.find(t => t.id === 'T006'); const fields = ['status', 'contractReady', 'report'];
for (const key of Object.keys(old)) if (!fields.includes(key)) assert.deepEqual(current[key], old[key]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T006.md');
assert.deepEqual(after.tasks.filter(t => t.id !== 'T006'), before.tasks.filter(t => t.id !== 'T006')); assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(t => t.id === id).dependencyPolicy, 'all_done');
const verification = await read('verification.json'); assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
assert.equal(verification.results.length, 10); assert.ok(verification.results.every(r => r.result === 'passed' && r.exitCode === 0));
for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256);
const tests = await read('projects-tests.json'); assert.equal(tests.results.length, 9); assert.ok(tests.results.every(r => r.result === 'passed'));
const smoke = await read('projects-smoke.json'); assert.equal(smoke.result, 'passed'); assert.equal(smoke.checks.length, 7); assert.ok(smoke.checks.every(r => r.result === 'passed'));
for (const file of ['workbench-regression/workbench-smoke.json', 'runtime-regression/runtime-smoke.json', 'storage-regression/storage-smoke.json', 'contracts-regression/smoke.json', 'engineering-regression/smoke.json']) assert.equal((await read(file)).result, 'passed');
const gates = []; for (const id of ['T045', 'T066']) { const result = await run(process.execPath, ['tooling/verify-task.mjs', id], { echo: false }); assert.equal(result.exitCode, 2); gates.push({ task: id, nativeExitCode: result.exitCode, output: result.output }); }
await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results: gates }, null, 2) + '\n');
const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; const path = resolve(dirname(reportPath), match[1]); if (path !== resolve(evidence, 'handoff.json')) await readFile(path); links++; }
const sourceHashes = []; for (const path of [...allowed.filter(p => p !== 'docs/coding/tasks.json'), 'packages/projects/src/index.ts', 'packages/projects/src/protocol.ts', 'packages/projects/src/environment.ts', 'packages/projects/src/runs.ts', 'packages/projects/src/util.ts', 'apps/desktop/src/renderer/features/projects/project-panel.tsx', 'tests/runtime/projects.test.mjs', 'tests/e2e/projects-smoke.mjs', 'tests/fixtures/project-service.mjs']) sourceHashes.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T006', taskFieldsChanged: fields, unchangedTasks: 66,
  changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, reportLinksChecked: links, artifactHashesChecked: verification.artifacts.length, projectChecks: tests.results.length, desktopChecks: smoke.checks.length, sourceHashes, releaseReady: false }, null, 2) + '\n');
console.log('T006 source ownership, 66 unchanged tasks, actual project/service/UI checks, predecessor regressions, report links, artifact hashes and release refusals passed.');
