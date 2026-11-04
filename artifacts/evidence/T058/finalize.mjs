import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), out = resolve(root, 'artifacts/evidence/T058'), kickoff = JSON.parse(await readFile(resolve(out, 'kickoff.json'), 'utf8')), verification = JSON.parse(await readFile(resolve(out, 'current-verification.json'), 'utf8'));
const hash = b => createHash('sha256').update(b).digest('hex');
const tasks = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8')), changes = [];
assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
for (const row of kickoff.files) { let current; try { current = hash(await readFile(row.path)); } catch { current = null; } if (current !== row.sha256) changes.push({ path: row.path, before: row.sha256, after: current }); }
for (const old of kickoff.tasks.tasks) {
  const current = tasks.tasks.find(t => t.id === old.id); if (old.id !== 'T058') assert.deepEqual(current, old);
  else { assert.equal(current.status, 'implemented'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T058.md'); const allowed = { ...current, status: old.status, contractReady: old.contractReady, report: old.report }; assert.deepEqual(allowed, old); }
}
assert.deepEqual({ ...tasks, tasks: [] }, { ...kickoff.tasks, tasks: [] });
for (const p of kickoff.reports) assert.equal(hash(await readFile(resolve('docs/coding/reports', p.path))), p.sha256);
const prior = JSON.parse(await readFile(resolve(out, 'predecessors.json'), 'utf8')), changedEvidence = [];
for (const p of prior) { try { if (hash(await readFile(p.path)) !== p.sha256) changedEvidence.push(p.path); } catch { changedEvidence.push(p.path); } }
assert.deepEqual(changedEvidence, []);
const frozen = JSON.parse(await readFile(resolve(verification.evidence, 'sources-after.json'), 'utf8')); for (const p of frozen) assert.equal(hash(await readFile(p.path)), p.sha256);
const artifacts = []; async function walk(path) { for (const e of await readdir(path, { withFileTypes: true })) { const name = resolve(path, e.name); if (e.isDirectory()) await walk(name); else if (e.isFile()) artifacts.push({ path: name, sha256: hash(await readFile(name)) }); } }
for (const p of ['packages/importers/core/dist', 'packages/context/dist', 'packages/documents/dist', 'packages/project-transfer/dist', 'apps/desktop/dist']) await walk(resolve(root, p));
const gates = ['T045', 'T066'].map(id => { const task = tasks.tasks.find(t => t.id === id); assert.equal(task.dependencyPolicy, 'all_done'); return { id, policy: task.dependencyPolicy, incompleteDependencies: task.dependencies.filter(id => tasks.tasks.find(t => t.id === id).status !== 'done') }; });
let gitMetadata = true; try { await access('.git'); } catch { gitMetadata = false; }
const result = { task: 'T058', at: new Date().toISOString(), status: 'implemented', contractReady: true, externalResult: 'incomplete', releaseReady: false, backup: kickoff.backup, gitMetadata, prdSha256: hash(await readFile('docs/软件需求文档.md')), reportSha256: hash(await readFile('docs/coding/reports/T058.md')), taskIndexSha256: hash(await readFile('docs/coding/tasks.json')), protectedOriginalFiles: kickoff.files.length - changes.length, changedExistingFiles: changes, reportsPreserved: kickoff.reports.length, predecessorEvidenceFilesPreserved: prior.length, finalFrozenFiles: frozen.length, artifacts, tasksOnlyT058StatusContractReportChanged: true, gates, verification: verification.evidence };
await writeFile(resolve(out, 'handoff.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ result: 'passed', changedExistingFiles: changes.map(c => c.path), reportsPreserved: result.reportsPreserved, predecessorEvidenceFilesPreserved: prior.length, artifacts: artifacts.length, gates: gates.map(g => ({ id: g.id, incomplete: g.incompleteDependencies.length })) }));
