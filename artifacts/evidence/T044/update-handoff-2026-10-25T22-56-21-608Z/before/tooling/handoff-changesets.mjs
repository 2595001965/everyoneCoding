import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T037'); const sourceHashes = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8')); const original = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')); const current = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const allowed = new Set(['apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'packages/projects/src/index.ts', 'packages/storage/src/index.ts', 'packages/ui/src/style.css', 'packages/ui/src/workbench.tsx', 'packages/ui/src/workbench-protocol.ts', 'pnpm-lock.yaml', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'docs/coding/tasks.json', 'README.md']);
const changes = []; const intact = []; const unexpected = [];
for (const file of sourceHashes) {
  const hash = createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex');
  if (hash === file.sha256) intact.push(file.path); else { changes.push(file.path); if (!allowed.has(file.path)) unexpected.push(file.path); }
}
assert.deepEqual(unexpected, [], 'Unrelated files or predecessor evidence changed');
assert.deepEqual({ ...original, tasks: undefined }, { ...current, tasks: undefined });
assert.equal(current.tasks.length, original.tasks.length);
for (const old of original.tasks) {
  const next = current.tasks.find(t => t.id === old.id);
  if (old.id === 'T037') { const fields = ['status', 'contractReady', 'report']; assert.deepEqual(Object.fromEntries(Object.entries(old).filter(([k]) => !fields.includes(k))), Object.fromEntries(Object.entries(next).filter(([k]) => !fields.includes(k)))); }
  else assert.deepEqual(next, old);
}
const task = current.tasks.find(t => t.id === 'T037'); assert.equal(task.status, 'done'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T037.md');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); assert.equal(verification.localResult, 'passed'); assert.equal(verification.results.length, 14); assert.ok(verification.results.every(r => r.exitCode === 0));
assert.equal(verification.finalChecks.length, 5); assert.ok(verification.finalChecks.every(r => r.exitCode === 0));
for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256, artifact.path);
const links = []; const report = await readFile(resolve(root, task.report), 'utf8'); for (const match of report.matchAll(/\]\(([^)]+)\)/g)) if (!/^https?:/.test(match[1])) { const path = resolve(dirname(resolve(root, task.report)), match[1].split('#')[0]); if (![resolve(evidence, 'handoff.json'), resolve(evidence, 'release-gates.json')].includes(path)) await readFile(path); links.push(match[1]); }
const gates = [];
for (const id of ['T045', 'T066']) { const gate = current.tasks.find(t => t.id === id); assert.equal(gate.dependencyPolicy, 'all_done'); const notDone = gate.dependencies.filter(dep => current.tasks.find(t => t.id === dep).status !== 'done'); assert.ok(notDone.length); const result = await run(process.execPath, ['tooling/verify-task.mjs', id], { echo: false }); assert.equal(result.exitCode, 2); gates.push({ id, dependencyPolicy: gate.dependencyPolicy, notDone, result: 'not_passed', exitCode: result.exitCode, output: result.output }); }
await mkdir(evidence, { recursive: true }); await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ releaseReady: false, gates }, null, 2));
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T037', changes, intactSourceCount: intact.filter(p => !p.startsWith('artifacts/')).length, intactPredecessorEvidenceCount: intact.filter(p => p.startsWith('artifacts/evidence/') && !p.startsWith('artifacts/evidence/T037/')).length, otherTasksUnchanged: 66, metadataUnchanged: true, reportLinks: links, artifactCount: verification.artifacts.length, releaseReady: false }, null, 2));
console.log(`T037 handoff passed: ${changes.length} integration changes; 66 other tasks and all preserved predecessor evidence unchanged.`);
