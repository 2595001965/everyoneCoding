import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), dir = resolve(root, 'artifacts/evidence/T035'), kickoff = JSON.parse(await readFile(resolve(dir, 'kickoff.json'), 'utf8'));
const digest = data => createHash('sha256').update(data).digest('hex');
const allowed = new Set(['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'packages/documents/src/index.ts', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx', 'pnpm-lock.yaml', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/documents-smoke.mjs', 'tests/e2e/design-smoke.mjs', 'docs/coding/tasks.json']);
const changed = [], unchanged = [];
for (const f of kickoff.files) { const after = digest(await readFile(resolve(root, f.path))); (after === f.sha256 ? unchanged : changed).push({ ...f, currentSha256: after }); if (after !== f.sha256) assert.ok(allowed.has(f.path), 'Unexpected modification: ' + f.path); }
const tasks = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8')), original = JSON.parse(await readFile(resolve(kickoff.backup, 'docs/coding/tasks.json'), 'utf8'));
const task = tasks.tasks.find(t => t.id === 'T035'); assert.equal(task.status, 'implemented'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T035.md');
const copy = structuredClone(tasks), current = copy.tasks.find(t => t.id === 'T035'), prior = original.tasks.find(t => t.id === 'T035'); for (const field of ['status', 'contractReady', 'report']) current[field] = prior[field]; assert.deepEqual(copy, original);
const verification = JSON.parse(await readFile(resolve(dir, 'current-verification.json'), 'utf8')); assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
const frozen = JSON.parse(await readFile(resolve(verification.evidence, 'sources-before.json'), 'utf8')); for (const f of frozen) assert.equal(digest(await readFile(resolve(root, f.path))), f.sha256, 'Changed after passed run: ' + f.path);
for (const f of kickoff.reports) assert.equal(digest(await readFile(resolve(root, 'docs/coding/reports', f.name))), f.sha256, 'Predecessor report changed');
const artifacts = []; async function walk(folder) { for (const e of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: digest(await readFile(path)) }); } }
for (const folder of ['packages/workflows/dist', 'packages/documents/dist', 'packages/ui/dist', 'apps/desktop/dist']) await walk(resolve(root, folder));
const gates = ['T045', 'T066'].map(id => { const gate = tasks.tasks.find(t => t.id === id), pending = gate.dependencies.filter(d => tasks.tasks.find(t => t.id === d).status !== 'done'); assert.ok(pending.length); assert.equal(gate.dependencyPolicy, 'all_done'); return { id, ready: false, pending }; });
await writeFile(resolve(dir, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T035', status: task.status, contractReady: true, baselineUnchanged: unchanged.length, allowedChanged: changed, reportsPreserved: kickoff.reports.length, sourceFrozen: frozen.length, verification: relative(root, verification.evidence).replaceAll('\\', '/'), artifacts, releaseReady: false, gates }, null, 2));
console.log(JSON.stringify({ result: 'passed', sourceFrozen: frozen.length, allowedChanged: changed.length, reportsPreserved: kickoff.reports.length, artifacts: artifacts.length, releaseReady: false }));
