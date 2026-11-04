import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), out = resolve(root, 'artifacts/evidence/T044');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const kickoff = JSON.parse(await readFile(resolve(out, 'kickoff.json')));
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json')));
const originalIndex = JSON.parse(await readFile(resolve(root, kickoff.backup, 'docs/coding/tasks.json')));
const current = index.tasks.find(t => t.id === 'T044'), original = originalIndex.tasks.find(t => t.id === 'T044');
assert.equal(current.status, 'implemented'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T044.md');
assert.deepEqual(index.tasks.filter(t => t.id !== 'T044'), originalIndex.tasks.filter(t => t.id !== 'T044'));
assert.deepEqual({ ...index, tasks: [] }, { ...originalIndex, tasks: [] });
const immutable = t => Object.fromEntries(Object.entries(t).filter(([key]) => !['status', 'contractReady', 'report'].includes(key)));
assert.deepEqual(immutable(current), immutable(original));
const changed = [], missing = [];
for (const file of kickoff.files) {
  try { const digest = sha(await readFile(resolve(root, file.path))); if (digest !== file.sha256) changed.push({ path: file.path, before: file.sha256, after: digest }); }
  catch { missing.push(file.path); }
}
assert.deepEqual(missing, []);
const reports = kickoff.files.filter(f => /^docs\/coding\/reports\/T\d{3}\.md$/.test(f.path));
assert.ok(reports.every(f => !changed.some(c => c.path === f.path)));
const all = [];
async function walk(path) { for (const d of await readdir(resolve(root, path), { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.git', '.dart_tool', 'ephemeral'].includes(d.name)) continue; const p = path + '/' + d.name; if (d.isDirectory()) await walk(p); else if (d.isFile()) all.push(p); } }
for (const path of ['apps', 'packages', 'tooling', 'tests', 'docs', 'templates', '.github']) await walk(path);
const added = all.filter(path => !kickoff.files.some(f => f.path === path));
const verification = JSON.parse(await readFile(resolve(out, 'current-verification.json')));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'failed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.reportsPreserved, true);
const packages = [];
for (const [kind, info] of Object.entries(verification.packages)) {
  const bytes = await readFile(resolve(info.output, info.manifest.file)); assert.equal(sha(bytes), info.manifest.sha256);
  packages.push({ kind, path: resolve(info.output, info.manifest.file), bytes: bytes.length, sha256: sha(bytes), signing: info.manifest.signing });
}
const data = { task: 'T044', recordedAt: new Date().toISOString(), status: current.status, contractReady: current.contractReady, report: current.report, localResult: verification.localResult, externalResult: verification.externalResult, installationAcceptance: verification.installationAcceptance, releaseReady: false, verification: verification.runDirectory + '/verification.json', existingFileCount: kickoff.files.length, unchangedExistingFileCount: kickoff.files.length - changed.length, changedExisting: changed, added, other66TasksPreserved: true, topLevelMetadataPreserved: true, ownDependencyAndRequirementsPreserved: true, existingReportsPreserved: reports.length, packages,
  releaseGates: index.tasks.filter(t => ['T045', 'T066'].includes(t.id)).map(t => ({ id: t.id, dependencyPolicy: t.dependencyPolicy, unmet: t.dependencies.filter(id => index.tasks.find(d => d.id === id).status !== 'done') })) };
await writeFile(resolve(out, 'handoff.json'), JSON.stringify(data, null, 2)); console.log(JSON.stringify({ task: data.task, status: data.status, contractReady: data.contractReady, local: data.localResult, external: data.externalResult, changedExisting: changed.length, added: added.length, reportsPreserved: reports.length, otherTasksPreserved: true, packages }));
