import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T041');
await mkdir(evidence, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function files(folder, omit = []) {
  const result = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (omit.includes(entry.name) || entry.isSymbolicLink()) continue;
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) result.push(...await files(path, omit));
    else result.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) });
  }
  return result;
}
if (process.argv[2] === 'start') {
  const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
  const eligible = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const dep = index.tasks.find(d => d.id === id); return dep.status === 'done' || t.dependencyPolicy !== 'all_done' && dep.status === 'implemented' && dep.contractReady; })).map(t => t.id);
  assert.ok(eligible.includes('T041'));
  const original = await files(root, ['node_modules', 'dist', '.git', 'artifacts']);
  for (const f of original) { const dest = resolve(evidence, 'original-sources', f.path); await mkdir(dirname(dest), { recursive: true }); await copyFile(resolve(root, f.path), dest); }
  const predecessors = (await files(resolve(root, 'artifacts/evidence'))).filter(f => !f.path.startsWith('artifacts/evidence/T041/'));
  await writeFile(resolve(evidence, 'baseline.json'), JSON.stringify({ recordedAt: new Date().toISOString(), eligible, selected: 'T041', reason: 'Shared real Git service unlocks source import/history; T004/T005/T006 done with verified runtime, IPC and project scopes.', original, predecessors, index }, null, 2));
} else {
  const base = JSON.parse(await readFile(resolve(evidence, 'baseline.json'), 'utf8'));
  const changed = [];
  for (const f of base.original) if (hash(await readFile(resolve(root, f.path))) !== f.sha256) changed.push(f.path);
  for (const f of base.predecessors) assert.equal(hash(await readFile(resolve(root, f.path))), f.sha256, f.path);
  const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
  const expected = structuredClone(base.index); const selected = expected.tasks.find(t => t.id === 'T041');
  Object.assign(selected, { status: 'implemented', contractReady: true, report: 'docs/coding/reports/T041.md' });
  assert.deepEqual(index, expected);
  assert.equal(index.tasks.find(t => t.id === 'T045').dependencyPolicy, 'all_done'); assert.equal(index.tasks.find(t => t.id === 'T066').dependencyPolicy, 'all_done');
  await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), changed, unchanged: base.original.length - changed.length, predecessorEvidencePreserved: base.predecessors.length, otherTasksAndMetadataUnchanged: true, releaseReady: false }, null, 2));
}
