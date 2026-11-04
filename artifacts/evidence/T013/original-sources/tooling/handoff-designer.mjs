import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T022');
const hash = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const read = async name => JSON.parse(await readFile(resolve(evidence, name), 'utf8'));
if (process.argv.includes('--snapshot')) {
  const files = [];
  async function walk(path) { for (const item of await readdir(resolve(root, path), { withFileTypes: true })) { if (['T022', 'current'].includes(item.name)) continue; const child = path + '/' + item.name; if (item.isDirectory()) await walk(child); else files.push({ path: child, sha256: await hash(child) }); } }
  await walk('artifacts/evidence');
  await writeFile(resolve(evidence, 'predecessor-evidence-hashes.json'), JSON.stringify(files, null, 2) + '\n', { flag: 'wx' });
  for (const file of await read('original-files.json')) { const target = resolve(evidence, 'original-sources', file.path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, file.path), target); }
  console.log(`Preserved ${files.length} predecessor evidence files and original source copies.`);
} else {
  const originals = await read('original-files.json'); const changed = [];
  for (const file of originals) if (await hash(file.path) !== file.sha256) changed.push(file.path);
  const allowed = ['README.md', 'apps/desktop/src/renderer/features/design/design-panel.tsx', 'packages/design-engine/package.json', 'packages/ui/src/style.css', 'packages/ui/src/workbench.tsx', 'tooling/verify-task.mjs', 'tests/e2e/design-smoke.mjs', 'docs/coding/tasks.json'];
  assert.deepEqual(changed.toSorted(), allowed.toSorted());
  const before = await read('original-tasks.json'); const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
  const current = after.tasks.find(t => t.id === 'T022'); const previous = before.tasks.find(t => t.id === 'T022');
  assert.deepEqual({ ...current, status: previous.status, contractReady: previous.contractReady, report: previous.report }, previous);
  assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T022.md');
  assert.deepEqual(after.tasks.filter(t => t.id !== 'T022'), before.tasks.filter(t => t.id !== 'T022')); assert.deepEqual({ ...after, tasks: null }, { ...before, tasks: null });
  for (const id of ['T045', 'T066']) assert.equal(after.tasks.find(t => t.id === id).dependencyPolicy, 'all_done');
  const verification = await read('verification.json'); assert.equal(verification.localResult, 'passed'); assert.equal(verification.results.length, 10); assert.ok(verification.results.every(r => r.result === 'passed' && r.exitCode === 0)); assert.equal(verification.releaseReady, false);
  for (const artifact of verification.artifacts) assert.equal(await hash(artifact.path), artifact.sha256);
  const smoke = await read('designer-smoke.json'); assert.equal(smoke.result, 'passed'); assert.ok(smoke.checks.length >= 8 && smoke.checks.every(c => c.result === 'passed'));
  const unit = await read('designer-tests.json'); assert.equal(unit.results.length, 4); assert.ok(unit.results.every(r => r.result === 'passed'));
  for (const path of ['design-regression/design-smoke.json', 'workbench-regression/workbench-smoke.json', 'storage-regression/storage-smoke.json', 'contracts-regression/smoke.json', 'engineering-regression/smoke.json']) assert.equal((await read(path)).result, 'passed');
  const preserved = await read('predecessor-evidence-hashes.json'); for (const file of preserved) assert.equal(await hash(file.path), file.sha256);
  const gates = [];
  for (const task of ['T045', 'T066']) { const result = await run(process.execPath, ['tooling/verify-task.mjs', task], { echo: false }); assert.equal(result.exitCode, 2); gates.push({ task, nativeExitCode: result.exitCode, output: result.output }); }
  await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ results: gates }, null, 2) + '\n');
  const reportPath = resolve(root, current.report); const report = await readFile(reportPath, 'utf8'); let links = 0;
  for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; const path = resolve(dirname(reportPath), match[1]); if (path !== resolve(evidence, 'handoff.json')) await readFile(path); links++; }
  const sourceHashes = [];
  for (const path of [...changed, 'packages/design-engine/src/editor.ts', 'apps/desktop/src/renderer/features/designer/designer.tsx', 'apps/desktop/src/renderer/features/designer/designer.css', 'tests/contracts/designer.test.mjs', 'tests/e2e/designer-smoke.mjs', 'tooling/handoff-designer.mjs', 'docs/architecture/designer-v1.md', 'docs/coding/reports/T022.md']) sourceHashes.push({ path, sha256: await hash(path) });
  await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T022', result: 'passed', changedOriginalFiles: changed, preservedOriginalFiles: originals.length - changed.length, unchangedTasks: 66, taskFieldsChanged: ['status', 'contractReady', 'report'], predecessorEvidenceHashesVerified: preserved.length, reportLinksChecked: links, artifactsVerified: verification.artifacts.length, localSteps: verification.results.length, uiChecks: smoke.checks.length, sourceHashes, externalResult: verification.externalResult, releaseReady: false }, null, 2) + '\n');
  console.log('T022 handoff verified: actual canvas, persistence, predecessor evidence and 66 unchanged tasks.');
}
