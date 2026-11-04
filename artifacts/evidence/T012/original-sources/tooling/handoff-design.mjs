import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T021');
const read = async name => JSON.parse(await readFile(resolve(evidence, name), 'utf8'));
const hash = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const allowed = ['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx',
  'docs/coding/tasks.json', 'packages/storage/src/index.ts', 'packages/ui/src/style.css', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx', 'pnpm-lock.yaml', 'README.md', 'tests/e2e/engineering-smoke.mjs', 'tests/e2e/contracts-smoke.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs'];
const originals = await read('original-files.json'); const changed = [];
for (const file of originals) if (await hash(file.path) !== file.sha256) changed.push(file.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = await read('original-tasks.json'); const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8')); const previous = before.tasks.find(task => task.id === 'T021'); const current = after.tasks.find(task => task.id === 'T021');
for (const key of Object.keys(previous)) if (!['status', 'contractReady', 'report'].includes(key)) assert.deepEqual(current[key], previous[key]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T021.md');
assert.deepEqual(after.tasks.filter(task => task.id !== 'T021'), before.tasks.filter(task => task.id !== 'T021')); assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
assert.ok(['T045', 'T066'].every(id => after.tasks.find(task => task.id === id).dependencyPolicy === 'all_done'));
const verification = await read('verification.json'); assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
assert.equal(verification.results.length, 9); assert.ok(verification.results.every(result => result.result === 'passed' && result.exitCode === 0));
for (const artifact of verification.artifacts) assert.equal(await hash(artifact.path), artifact.sha256);
const finalSource = await read('final-source-checks.json'); assert.equal(finalSource.result, 'passed'); assert.equal(finalSource.results.length, 2); assert.ok(finalSource.results.every(result => result.exitCode === 0));
for (const file of finalSource.sourceHashes) assert.equal(await hash(file.path), file.sha256);
const tests = await read('design-tests.json'); assert.equal(tests.results.length, 6); assert.ok(tests.results.every(result => result.result === 'passed'));
const smoke = await read('design-smoke.json'); assert.equal(smoke.checks.length, 8); assert.equal(smoke.result, 'passed'); assert.ok(smoke.checks.every(result => result.result === 'passed'));
for (const file of ['workbench-regression/workbench-smoke.json', 'storage-regression/storage-smoke.json', 'contracts-regression/smoke.json', 'engineering-regression/smoke.json']) assert.equal((await read(file)).result, 'passed');
const gates = [];
for (const id of ['T045', 'T066']) { const result = await run(process.execPath, ['tooling/verify-task.mjs', id], { echo: false }); assert.equal(result.exitCode, 2); gates.push({ task: id, nativeExitCode: result.exitCode, output: result.output }); }
await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results: gates }, null, 2) + '\n');
const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; const path = resolve(dirname(reportPath), match[1]); if (path !== resolve(evidence, 'handoff.json')) await readFile(path); links++; }
const sourceFiles = [...allowed.filter(path => path !== 'docs/coding/tasks.json'), 'packages/design-schema/src/index.ts', 'packages/design-engine/src/index.ts', 'packages/design-engine/src/conversion.ts', 'packages/design-engine/src/protocol.ts', 'packages/design-engine/src/service.ts', 'apps/desktop/src/renderer/features/design/design-panel.tsx', 'tests/contracts/design.test.mjs', 'tests/e2e/design-smoke.mjs', 'tests/fixtures/design.mjs', 'docs/architecture/design-v2.md'];
const sourceHashes = []; for (const path of sourceFiles) sourceHashes.push({ path, sha256: await hash(path) });
const evidenceHashes = []; for (const name of ['verification.json', 'design-tests.json', 'design-smoke.json', 'test.log', 'design-web.png', 'design-history.png', 'design-unsupported.png', 'design-conflict.png', 'design-cancel.png', 'design-android.png', 'design-ios.png', 'design-disconnected.png', 'design-reopened.png']) evidenceHashes.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(evidence, name))).digest('hex') });
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T021', result: 'passed', unchangedTasks: 66, taskFieldsChanged: ['status', 'contractReady', 'report'], changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, reportLinksChecked: links, artifactHashesChecked: verification.artifacts.length, designChecks: tests.results.length, desktopChecks: smoke.checks.length, sourceHashes, evidenceHashes, releaseReady: false }, null, 2) + '\n');
console.log('T021 identity/model/history/contracts, real UI, predecessor regressions, source ownership, 66 unchanged tasks, hashes and release refusal passed.');
