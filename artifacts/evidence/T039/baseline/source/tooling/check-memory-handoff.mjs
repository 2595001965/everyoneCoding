import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T018');
const hash = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const read = async name => JSON.parse(await readFile(resolve(evidence, name), 'utf8'));
async function evidenceHashes() {
  const hashes = [];
  async function walk(path) { for (const item of await readdir(resolve(root, path), { withFileTypes: true })) { if (item.name === 'T018' || item.name === 'current') continue; const child = path + '/' + item.name; if (item.isDirectory()) await walk(child); else hashes.push({ path: child, sha256: await hash(child) }); } }
  await walk('artifacts/evidence'); return hashes;
}
if (process.argv.includes('--snapshot-evidence')) {
  await writeFile(resolve(evidence, 'predecessor-evidence-hashes.json'), JSON.stringify(await evidenceHashes(), null, 2) + '\n', { flag: 'wx' });
  console.log('Predecessor evidence captured before final verification.');
} else {
  const allowed = ['README.md', 'apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'packages/contracts/src/models.ts', 'packages/domain/src/index.ts', 'packages/ui/src/style.css', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx', 'pnpm-lock.yaml', 'docs/coding/tasks.json', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'tests/e2e/engineering-smoke.mjs', 'tests/e2e/contracts-smoke.mjs'];
  const originals = await read('original-files.json'); const changed = [];
  for (const file of originals) if (await hash(file.path) !== file.sha256) changed.push(file.path);
  assert.deepEqual(changed.toSorted(), allowed.toSorted());
  const before = await read('original-tasks.json'); const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
  const current = after.tasks.find(t => t.id === 'T018'); const previous = before.tasks.find(t => t.id === 'T018');
  assert.deepEqual({ ...current, status: previous.status, contractReady: previous.contractReady, report: previous.report }, previous);
  assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T018.md');
  assert.deepEqual(after.tasks.filter(t => t.id !== 'T018'), before.tasks.filter(t => t.id !== 'T018')); assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
  for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(t => t.id === id).dependencyPolicy, 'all_done');
  const verification = await read('verification.json'); assert.equal(verification.localResult, 'passed'); assert.equal(verification.results.length, 11); assert.ok(verification.results.every(r => r.result === 'passed' && r.exitCode === 0)); assert.equal(verification.releaseReady, false);
  for (const artifact of verification.artifacts) assert.equal(await hash(artifact.path), artifact.sha256);
  const unit = await read('memory-tests.json'); assert.equal(unit.results.length, 8); assert.ok(unit.results.every(r => r.result === 'passed'));
  const smoke = await read('memory-smoke.json'); assert.equal(smoke.result, 'passed'); assert.equal(smoke.checks.length, 8); assert.ok(smoke.checks.every(r => r.result === 'passed'));
  for (const path of ['documents-regression/documents-smoke.json', 'design-regression/design-smoke.json', 'workbench-regression/workbench-smoke.json', 'storage-regression/storage-smoke.json', 'contracts-regression/smoke.json', 'engineering-regression/smoke.json']) assert.equal((await read(path)).result, 'passed');
  const preserved = await read('predecessor-evidence-hashes.json'); for (const file of preserved) assert.equal(await hash(file.path), file.sha256);
  const gates = [];
  for (const task of ['T045', 'T066']) { const result = await run(process.execPath, ['tooling/verify-task.mjs', task], { echo: false }); assert.equal(result.exitCode, 2); gates.push({ task, nativeExitCode: result.exitCode, output: result.output }); }
  await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ results: gates }, null, 2) + '\n');
  const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
  for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; const path = resolve(dirname(reportPath), match[1]); if (path !== resolve(evidence, 'handoff.json')) await readFile(path); links++; }
  const sourceHashes = [];
  async function walk(path) { for (const item of await readdir(resolve(root, path), { withFileTypes: true })) { if (['dist', 'node_modules'].includes(item.name)) continue; const child = path + '/' + item.name; if (item.isDirectory()) await walk(child); else sourceHashes.push({ path: child, sha256: await hash(child) }); } }
  await walk('packages/memory'); await walk('apps/desktop/src/renderer/features/memory');
  for (const path of allowed) sourceHashes.push({ path, sha256: await hash(path) });
  await mkdir(evidence, { recursive: true }); await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T018', result: 'passed', changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, unchangedTasks: 66, taskFieldsChanged: ['status', 'contractReady', 'report'],
    predecessorEvidenceHashesVerified: preserved.length, reportLinksChecked: links, artifactsVerified: verification.artifacts.length, localSteps: verification.results.length, unitTests: unit.results.length, uiChecks: smoke.checks.length, sourceHashes, externalResult: verification.externalResult, releaseReady: false }, null, 2) + '\n');
  console.log('T018 handoff verified: implementation, actual UI, predecessor consumers/evidence, artifacts and 66 unchanged task records.');
}
