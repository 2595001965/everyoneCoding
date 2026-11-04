import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { root } from '../../../../tooling/process.mjs';
import { loadScope, readReceipts, evaluateGate } from '../../../../tooling/release/scope.mjs';

const folder = resolve(root, 'artifacts/evidence/T038/followup-2026-10-27');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const kickoff = await json(resolve(folder, 'kickoff.json'));
const before = await json(resolve(folder, 'before/docs/coding/tasks.json'));
const indexPath = resolve(root, 'docs/coding/tasks.json');
const raw = await readFile(indexPath, 'utf8');
const index = JSON.parse(raw), task = index.tasks.find(t => t.id === 'T038');
const dependencies = task.dependencies.map(id => {
  const value = index.tasks.find(t => t.id === id);
  assert.ok(value.status === 'done' || value.status === 'implemented' && value.contractReady === true);
  return { id, status: value.status, contractReady: value.contractReady, report: value.report, validation: 'Existing implementation consumers and the recorded contracts-and-consumers/43-test runs' };
});
const gateDependencies = ['T045', 'T066'].map(id => ({ id, executable: false, nonDone: index.tasks.find(t => t.id === id).dependencies.filter(dep => index.tasks.find(t => t.id === dep).status !== 'done') }));
assert.ok(gateDependencies.every(g => g.nonDone.length > 0));
const scope = await loadScope(), receipts = await readReceipts(scope), gate = evaluateGate(scope, receipts, task.id);
const checked = ['engineering.lint', 'engineering.typecheck', 'engineering.build', 'scope.policy', 'T038.ui'];
for (const id of checked) assert.equal(receipts[id]?.result, 'passed', id);
assert.equal(gate.releaseReady, false);
const previousTask = before.tasks.find(t => t.id === task.id);
task.status = 'implemented'; task.contractReady = true; task.report = 'docs/coding/reports/T038.md';
task.currentScope.lastAuditedAt = new Date().toISOString();
task.currentScope.result = gate.result;
task.currentScope.openChecks = [...new Set(gate.blockers.flatMap(a => a.checks.filter(c => c.result !== 'passed').map(c => c.id)))];
const segmentStart = raw.indexOf('    {\n      "id": "T038"');
assert.ok(segmentStart >= 0);
const segmentEnd = raw.indexOf('\n    },', segmentStart) + '\n    }'.length;
assert.ok(segmentEnd > segmentStart);
const expectedSegment = JSON.stringify(previousTask, null, 2).split('\n').map(line => '    ' + line).join('\n');
assert.equal(raw.slice(segmentStart, segmentEnd), expectedSegment);
const nextSegment = JSON.stringify(task, null, 2).split('\n').map(line => '    ' + line).join('\n');
await writeFile(indexPath, raw.slice(0, segmentStart) + nextSegment + raw.slice(segmentEnd));
const updated = await json(indexPath);
assert.deepEqual(updated.tasks.filter(t => t.id !== task.id), before.tasks.filter(t => t.id !== task.id));
assert.deepEqual({ ...updated, tasks: [] }, { ...before, tasks: [] });
const reports = await Promise.all(kickoff.reports.map(async file => ({ ...file, after: hash(await readFile(resolve(root, file.path))) })));
assert.ok(reports.filter(f => !f.path.endsWith('/T038.md')).every(f => f.sha256 === f.after));
const changed = [];
for (const file of kickoff.files) {
  const after = hash(await readFile(resolve(root, file.path)));
  if (after !== file.sha256) changed.push({ path: file.path, before: file.sha256, after });
}
const originalSources = await json(resolve(root, 'artifacts/evidence/T038/runs/2026-10-27T02-59-13.257Z-verify/sources-after.json'));
const sources = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', '.gradle', 'build'].includes(entry.name) || entry.isSymbolicLink()) continue;
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) sources.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) });
  }
}
for (const dir of ['apps/desktop/src', 'packages', 'templates', 'tests', 'tooling']) await walk(resolve(root, dir));
const originals = new Map(originalSources.map(f => [f.path, f.sha256]));
const changes = sources.filter(f => originals.get(f.path) !== f.sha256).map(f => f.path);
assert.deepEqual(changes.sort(), ['apps/desktop/src/renderer/features/tasks/implementation-panel.tsx', 'packages/implementation-engine/src/index.ts', 'tests/contracts/implementation.test.mjs', 'tests/e2e/changesets-smoke.mjs', 'tests/e2e/implementation-smoke.mjs'].sort());
assert.ok(originalSources.every(f => sources.some(s => s.path === f.path)));
const log = await readFile(resolve(folder, 'contracts.tap.log'), 'utf8');
assert.match(log, /# tests 43\s+# suites 0\s+# pass 43\s+# fail 0\s+# cancelled 0\s+# skipped 0/);
const ui = await json(resolve(folder, 'implementation-ui-final/implementation-smoke.json'));
const changesUi = await json(resolve(folder, 'changesets-ui/changesets-smoke.json'));
assert.equal(ui.result, 'passed'); assert.equal(changesUi.result, 'passed');
const summary = {
  recordedAt: new Date().toISOString(), task: task.id, status: task.status, contractReady: task.contractReady,
  selection: { reason: 'Dependency contracts available; concrete recovery identity defect in the already implemented generation/apply flow', dependencies, gateDependencies },
  localResult: 'passed', tests: { passed: 43, failed: 0, skipped: 0 },
  uiGroups: ui.results.length + changesUi.checks.length, realModelRequestsThisFollowup: 0,
  scopedChecks: Object.fromEntries(checked.map(id => [id, { result: receipts[id].result, evidence: receipts[id].evidence, sourceHash: receipts[id].sourceHash }])),
  inheritedOpenChecks: task.currentScope.openChecks, externalResult: 'incomplete', nativeIOS: 'not_run', releaseReady: false,
  originalTaskCardThreePlatformRequirementPreserved: true,
  scopeNote: 'Existing release policy still records Apple suspended; this followup does not use that disposition to mark the original three-platform task done.',
  changes: changed, sourceChanges: changes, sourceFiles: sources.length,
  otherTasksPreserved: true, otherReportsPreserved: true, sources,
};
await writeFile(resolve(folder, 'verification.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ task: task.id, status: task.status, localResult: summary.localResult, checks: checked, inheritedOpenChecks: summary.inheritedOpenChecks, sourceChanges: changes, otherTasksPreserved: true }));
