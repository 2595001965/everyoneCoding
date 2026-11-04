import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T017');
const read = async name => JSON.parse(await readFile(resolve(evidence, name), 'utf8'));
const hash = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const allowed = ['README.md', 'apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx',
  'docs/coding/tasks.json', 'packages/contracts/src/models.ts', 'packages/domain/src/index.ts', 'packages/storage/src/index.ts', 'packages/ui/src/style.css', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx', 'pnpm-lock.yaml',
  'tests/contracts/design.test.mjs', 'tests/runtime/jobs.test.mjs', 'tests/runtime/projects.test.mjs', 'tests/e2e/engineering-smoke.mjs', 'tests/e2e/contracts-smoke.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs'];
const originals = await read('original-files.json'); const changed = [];
for (const file of originals) if (await hash(file.path) !== file.sha256) changed.push(file.path);
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const before = await read('original-tasks.json'); const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const previous = before.tasks.find(t => t.id === 'T017'); const current = after.tasks.find(t => t.id === 'T017');
for (const key of Object.keys(previous)) if (!['status', 'contractReady', 'report'].includes(key)) assert.deepEqual(current[key], previous[key]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T017.md');
assert.deepEqual(after.tasks.filter(t => t.id !== 'T017'), before.tasks.filter(t => t.id !== 'T017')); assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
assert.ok(['T045', 'T066'].every(id => after.tasks.find(t => t.id === id).dependencyPolicy === 'all_done'));
const verification = await read('verification.json'); assert.equal(verification.localResult, 'passed'); assert.equal(verification.releaseReady, false); assert.equal(verification.results.length, 10); assert.ok(verification.results.every(r => r.exitCode === 0 && r.result === 'passed'));
for (const artifact of verification.artifacts) assert.equal(await hash(artifact.path), artifact.sha256);
const tests = await read('documents-tests.json'); assert.equal(tests.results.length, 9); assert.ok(tests.results.every(r => r.result === 'passed'));
const smoke = await read('documents-smoke.json'); assert.equal(smoke.result, 'passed'); assert.equal(smoke.checks.length, 8); assert.ok(smoke.checks.every(r => r.result === 'passed'));
for (const path of ['design-regression/design-smoke.json', 'workbench-regression/workbench-smoke.json', 'storage-regression/storage-smoke.json', 'contracts-regression/smoke.json', 'engineering-regression/smoke.json']) assert.equal((await read(path)).result, 'passed');
assert.match(await readFile(resolve(evidence, 'test.log'), 'utf8'), /tests 54/);
const final = await read('final-source-checks.json'); assert.ok(final.results.every(r => r.exitCode === 0)); for (const file of final.sourceHashes) assert.equal(await hash(file.path), file.sha256);
const defaultEvidence = await read('default-evidence-check.json'); assert.equal(defaultEvidence.result, 'passed'); assert.equal(defaultEvidence.nativeExitCode, 0); assert.equal(defaultEvidence.documentChecks, 9);
for (const file of defaultEvidence.preservedHashes) assert.equal(await hash(file.path), file.sha256);
const gates = [];
for (const task of ['T045', 'T066']) { const result = await run(process.execPath, ['tooling/verify-task.mjs', task], { echo: false }); assert.equal(result.exitCode, 2); gates.push({ task, nativeExitCode: result.exitCode, output: result.output }); }
await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results: gates }, null, 2) + '\n');
const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; const path = resolve(dirname(reportPath), match[1]); if (path !== resolve(evidence, 'handoff.json')) await readFile(path); links++; }
const sourceHashes = [];
async function walk(path) { for (const entry of await readdir(resolve(root, path), { withFileTypes: true })) { if (['dist', 'node_modules'].includes(entry.name)) continue; const file = path + '/' + entry.name; if (entry.isDirectory()) await walk(file); else sourceHashes.push({ path: file, sha256: await hash(file) }); } }
await walk('packages/documents'); await walk('apps/desktop/src/renderer/features/documents');
for (const path of allowed.filter(path => path !== 'docs/coding/tasks.json')) sourceHashes.push({ path, sha256: await hash(path) });
const incident = await read('predecessor-output-incident.json'); assert.equal(incident.originalT021BytesRecovered, false);
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T017', result: 'passed', taskFieldsChanged: ['status', 'contractReady', 'report'], unchangedTasks: 66, changedOriginalFiles: changed,
  preservedOriginalFiles: originals.length - changed.length, sourceHashes, reportLinksChecked: links, artifactHashesChecked: verification.artifacts.length, localSteps: verification.results.length, documentTests: tests.results.length, desktopChecks: smoke.checks.length,
  externalResult: verification.externalResult, releaseReady: false, evidenceIncident: relative(root, resolve(evidence, 'predecessor-output-incident.json')).replaceAll('\\', '/') }, null, 2) + '\n');
console.log('T017 implementation, UI, contracts, predecessor consumers, artifacts and 66 unchanged task records verified; historical evidence incident remains disclosed.');
