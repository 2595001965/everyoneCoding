import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T012');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['README.md', 'apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx',
  'packages/contracts/src/index.ts', 'packages/contracts/src/models.ts', 'packages/ui/src/style.css', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx', 'pnpm-lock.yaml',
  'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'docs/coding/tasks.json'];
const changed = [];
for (const file of originals) { assert.equal(hash(await readFile(resolve(evidence, 'original-sources', file.path))), file.sha256, 'Original source snapshot changed: ' + file.path);
  if (hash(await readFile(resolve(root, file.path))) !== file.sha256) { assert.ok(allowed.includes(file.path), 'Unexpected original source changed: ' + file.path); changed.push(file.path); } }
const predecessor = JSON.parse(await readFile(resolve(evidence, 'predecessor-files.json'), 'utf8'));
for (const file of predecessor) assert.equal(hash(await readFile(resolve(root, file.path))), file.sha256, 'Predecessor evidence changed: ' + file.path);
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')); const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
assert.deepEqual({ ...before, tasks: null }, { ...after, tasks: null }); assert.deepEqual(before.tasks.filter(t => t.id !== 'T012'), after.tasks.filter(t => t.id !== 'T012'));
const previous = before.tasks.find(t => t.id === 'T012'); const current = after.tasks.find(t => t.id === 'T012');
for (const key of Object.keys(previous)) if (!['status', 'contractReady', 'report'].includes(key)) assert.deepEqual(current[key], previous[key]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T012.md');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); assert.equal(verification.localResult, 'passed'); assert.equal(verification.releaseReady, false);
assert.equal(verification.results.length, 9); assert.ok(verification.results.every(step => step.result === 'passed' && step.exitCode === 0));
const final = JSON.parse(await readFile(resolve(evidence, 'final-checks.json'), 'utf8')); assert.equal(final.result, 'passed'); assert.ok(final.checks.every(step => step.exitCode === 0));
for (const item of final.artifacts) assert.equal(hash(await readFile(resolve(root, item.path))), item.sha256);
for (const path of ['providers-smoke.json', 'workbench-regression/workbench-smoke.json', 'storage-regression/storage-smoke.json', 'contracts-regression/smoke.json', 'engineering-regression/smoke.json', 'secret-fault.json']) assert.equal(JSON.parse(await readFile(resolve(evidence, path), 'utf8')).result, 'passed');
const report = await readFile(resolve(root, current.report), 'utf8'); let links = 0; const linkedFiles = [];
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) if (!/^https?:/.test(match[1])) { const path = resolve(dirname(resolve(root, current.report)), match[1]); linkedFiles.push(path); if (path !== resolve(evidence, 'handoff.json')) await readFile(path); links++; }
const gates = after.tasks.filter(t => ['T045', 'T066'].includes(t.id)).map(t => { assert.equal(t.dependencyPolicy, 'all_done'); return { id: t.id, unmet: t.dependencies.filter(id => after.tasks.find(item => item.id === id).status !== 'done') }; });
assert.ok(gates.every(g => g.unmet.length > 0));
const sources = [];
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { if (['node_modules', 'dist', 'artifacts', '.git', 'evidence'].includes(entry.name) || entry.name.startsWith('.env') && entry.name !== '.env.example') continue; const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else if (entry.isFile()) sources.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
await walk(root);
const originalPaths = new Set(originals.map(file => file.path));
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', selected: 'T012', changedOriginalFiles: changed, newSourceFiles: sources.filter(s => !originalPaths.has(s.path)).map(s => s.path), preservedOriginalFiles: originals.length - changed.length,
  protectedSourceCopies: originals.length, protectedPredecessorEvidence: predecessor.length, unchangedTasks: 66, reportLinks: links, releaseGates: gates, releaseReady: false, currentSources: sources }, null, 2));
for (const path of linkedFiles) await readFile(path);
console.log(JSON.stringify({ result: 'passed', selected: 'T012', changedOriginalFiles: changed.length, protectedPredecessorEvidence: predecessor.length, unchangedTasks: 66, releaseReady: false }));
