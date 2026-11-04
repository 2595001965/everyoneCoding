import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T038');
const original = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')), tasksPath = resolve(root, 'docs/coding/tasks.json'), current = JSON.parse(await readFile(tasksPath, 'utf8'));
const verification = JSON.parse(await readFile(resolve(evidence, 'current-verification.json'), 'utf8')); assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
const expected = new Set(['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'apps/desktop/src/renderer/features/tasks/planner-panel.tsx', 'docs/coding/tasks.json', 'packages/providers/src/openai/index.ts', 'packages/providers/src/openai/parsers.ts', 'packages/providers/src/anthropic/index.ts', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs']);
const files = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8')), changed = [], preserved = [];
for (const f of files) { const actual = createHash('sha256').update(await readFile(resolve(root, f.path))).digest('hex'); if (actual === f.sha256) preserved.push(f.path); else { assert.ok(expected.has(f.path), 'Unexpected existing source change: ' + f.path); changed.push(f.path); } }
const kickoff = JSON.parse(await readFile(resolve(evidence, 'kickoff.json'), 'utf8'));
for (const r of kickoff.reports) assert.equal(createHash('sha256').update(await readFile(resolve(root, 'docs/coding/reports', r.name))).digest('hex'), r.sha256, 'Predecessor report changed: ' + r.name);
const yaml = createRequire(import.meta.url)(resolve(root, 'node_modules/.pnpm/node_modules/yaml'));
const oldLock = yaml.parseAllDocuments(await readFile(resolve(kickoff.backup, 'pnpm-lock.yaml'), 'utf8')).map(d => d.toJSON()).find(d => d.importers?.['templates/backend']);
const newLock = yaml.parseAllDocuments(await readFile(resolve(root, 'pnpm-lock.yaml'), 'utf8')).map(d => d.toJSON()).find(d => d.importers?.['templates/backend']);
assert.deepEqual(newLock.packages, oldLock.packages, 'External package versions changed'); assert.deepEqual(newLock.snapshots, oldLock.snapshots, 'External resolution snapshots changed');
function checkTasks(index) { for (const old of original.tasks) { const next = index.tasks.find(t => t.id === old.id); if (old.id !== 'T038') assert.deepEqual(next, old, old.id); else { const a = { ...old }, b = { ...next }; for (const k of ['status', 'contractReady', 'report']) { delete a[k]; delete b[k]; } assert.deepEqual(a, b); } } const a = { ...index }, b = { ...original }; delete a.tasks; delete b.tasks; assert.deepEqual(a, b); }
checkTasks(current);
if (process.argv.includes('--finish')) { const task = current.tasks.find(t => t.id === 'T038'); task.status = 'implemented'; task.contractReady = true; task.report = 'docs/coding/reports/T038.md'; await writeFile(tasksPath, JSON.stringify(current, null, 2) + '\n'); }
const final = JSON.parse(await readFile(tasksPath, 'utf8')); checkTasks(final);
const releaseGates = ['T045', 'T066'].map(id => { const task = final.tasks.find(t => t.id === id); assert.equal(task.dependencyPolicy, 'all_done'); const incomplete = task.dependencies.filter(dep => final.tasks.find(t => t.id === dep).status !== 'done'); assert.ok(incomplete.length); return { id, executable: false, policy: task.dependencyPolicy, incomplete }; });
const linked = [...(await readFile(resolve(root, 'docs/coding/reports/T038.md'), 'utf8')).matchAll(/\]\((\.\.\/[^)]+)\)/g)].map(m => resolve(root, 'docs/coding/reports', m[1])); for (const p of linked) await readFile(p);
const native = JSON.parse(await readFile(resolve(evidence, 'final-external.json'), 'utf8'));
const result = { task: 'T038', recordedAt: new Date().toISOString(), state: final.tasks.find(t => t.id === 'T038'), originalFiles: files.length, existingFilesChanged: changed, existingFilesPreserved: preserved.length, predecessorReportsPreserved: kickoff.reports.length, predecessorEvidencePreserved: verification.predecessorEvidenceFiles, externalPackageVersionsPreserved: true, localVerification: verification.evidence, localResult: verification.localResult, external: native, releaseGates, reportLinks: linked.length, releaseReady: false };
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ status: result.state.status, contractReady: result.state.contractReady, changed: changed.length, preserved: preserved.length, reportLinks: linked.length, releaseReady: false }));
