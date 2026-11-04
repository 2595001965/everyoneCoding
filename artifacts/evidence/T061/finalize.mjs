import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
const root = resolve(new URL('../../../', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')), base = resolve(root, 'artifacts/evidence/T061');
const json = async p => JSON.parse(await readFile(p, 'utf8')), hash = b => createHash('sha256').update(b).digest('hex');
const kickoff = await json(resolve(base, 'kickoff.json')), verification = await json(resolve(base, 'current-verification.json'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
const oldTasks = await json(resolve(kickoff.backup, 'docs/coding/tasks.json')), tasks = await json(resolve(root, 'docs/coding/tasks.json')), selected = tasks.tasks.find(t => t.id === 'T061');
assert.equal(selected.status, 'implemented'); assert.equal(selected.contractReady, true); assert.equal(selected.report, 'docs/coding/reports/T061.md');
const normalized = structuredClone(tasks); for (const key of ['status', 'contractReady', 'report']) normalized.tasks.find(t => t.id === 'T061')[key] = oldTasks.tasks.find(t => t.id === 'T061')[key]; assert.deepEqual(normalized, oldTasks);
for (const id of ['T045', 'T066']) assert.equal(tasks.tasks.find(t => t.id === id).dependencyPolicy, 'all_done');
// The kickoff helper was created by T061 before it took its own snapshot; lint removed an unused import afterwards.
const allowed = new Set(['apps/desktop/package.json', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/renderer/features/importers/importers-panel.tsx', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'tooling/kickoff-claude-import.mjs', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'docs/coding/tasks.json']);
const changed = [];
for (const f of kickoff.files) { const current = hash(await readFile(resolve(root, f.path))); if (current !== f.sha256) { changed.push(f.path); assert.ok(allowed.has(f.path), 'Unrelated pre-existing file changed: ' + f.path); } }
const reports = await json(resolve(base, 'reports-audit.json')); for (const r of reports) assert.equal(hash(await readFile(resolve(root, r.path))), r.sha256, 'Prior report changed: ' + r.path);
const yaml = createRequire(resolve(root, 'packages/importers/claude-code/package.json'))('yaml');
const parseLock = bytes => yaml.parseAllDocuments(bytes).map(d => { assert.equal(d.errors.length, 0); return d.toJS(); });
const beforeLock = parseLock(await readFile(resolve(kickoff.backup, 'pnpm-lock.yaml'), 'utf8')), lock = parseLock(await readFile(resolve(root, 'pnpm-lock.yaml'), 'utf8')); assert.equal(lock.length, beforeLock.length);
for (let i = 0; i < lock.length; i++) { assert.deepEqual(lock[i].packages, beforeLock[i].packages); assert.deepEqual(lock[i].snapshots, beforeLock[i].snapshots); }
const normalizedLock = structuredClone(lock); const workspaceLock = normalizedLock.find(d => d.importers?.['apps/desktop']); assert.ok(workspaceLock); delete workspaceLock.importers['packages/importers/claude-code']; delete workspaceLock.importers['apps/desktop'].dependencies['@everyonecode/importers-claude-code']; assert.deepEqual(normalizedLock, beforeLock);
const reportPath = resolve(root, 'docs/coding/reports/T061.md'), report = await readFile(reportPath, 'utf8'); for (const m of report.matchAll(/\]\(([^)]+)\)/g)) if (!/^[a-z]+:/i.test(m[1]) && !m[1].startsWith('#')) { const target = resolve(dirname(reportPath), m[1].split('#')[0]); if (target !== resolve(base, 'handoff.json')) await readFile(target); }
const artifacts = [];
async function tree(path) { for (const e of await readdir(resolve(root, path), { withFileTypes: true })) { const p = path + '/' + e.name; if (e.isDirectory()) await tree(p); else artifacts.push({ path: p, sha256: hash(await readFile(resolve(root, p))) }); } }
for (const p of ['packages/importers/claude-code/dist', 'packages/importers/core/dist', 'apps/desktop/dist']) await tree(p);
await writeFile(resolve(base, 'handoff.json'), JSON.stringify({ at: new Date().toISOString(), task: 'T061', status: selected.status, contractReady: true, verification: verification.evidence, sourceFrozen: true, predecessorEvidencePreserved: true, reportsPreserved: reports.length, originalFilesAudited: kickoff.files.length, changedPreexistingFiles: changed, tasksOtherThanSelectedPreserved: true, lockExternalPackagesAndSnapshotsPreserved: true, reportLinksResolved: true, artifacts, releaseReady: false }, null, 2)); console.log(JSON.stringify({ result: 'passed', changed, reportsPreserved: reports.length, artifacts: artifacts.length }));
