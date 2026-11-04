import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T050'), hash = bytes => createHash('sha256').update(bytes).digest('hex');
const kickoff = JSON.parse(await readFile(resolve(evidence, 'kickoff.json'), 'utf8')), current = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8'));
const expectedChanges = new Set(['apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'packages/agent-runtime/src/index.ts', 'packages/agent-runtime/src/protocol.ts', 'packages/git/src/conflicts/index.ts', 'packages/git/src/index.ts', 'packages/storage/src/index.ts', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/workbench.tsx', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tooling/verify-task.mjs', 'tooling/workspace.mjs', 'pnpm-lock.yaml', 'apps/desktop/package.json', 'docs/coding/tasks.json']);
const changed = [], unexpected = [], preserved = [];
for (const original of kickoff.originals) { let bytes; try { bytes = await readFile(resolve(root, original.path)); } catch { unexpected.push({ path: original.path, reason: 'missing' }); continue; }
  if (hash(bytes) === original.sha256) preserved.push(original.path); else { changed.push({ path: original.path, sha256: hash(bytes) }); if (!expectedChanges.has(original.path)) unexpected.push({ path: original.path, reason: 'unexpected change' }); }
}
const oldIndex = structuredClone(kickoff.tasks), newIndex = structuredClone(current), old = oldIndex.tasks.find(t => t.id === 'T050'), next = newIndex.tasks.find(t => t.id === 'T050');
for (const k of ['status', 'contractReady', 'report']) old[k] = next[k];
const taskOnly = JSON.stringify(oldIndex) === JSON.stringify(newIndex);
const verification = JSON.parse(await readFile(resolve(evidence, 'current-verification.json'), 'utf8')), inputs = JSON.parse(await readFile(resolve(verification.evidence, 'sources-before.json'), 'utf8'));
const drift = []; for (const f of inputs) if (hash(await readFile(resolve(root, f.path))) !== f.sha256) drift.push(f.path);
const artifacts = []; async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
for (const path of ['packages/agent-orchestrator/dist', 'packages/agent-runtime/dist', 'packages/git/dist', 'packages/storage/dist', 'apps/desktop/dist']) await walk(resolve(root, path));
const lockBefore = await readFile(resolve(kickoff.backup, 'pnpm-lock.yaml'), 'utf8'), lockNow = await readFile('pnpm-lock.yaml', 'utf8');
const externalLockSections = s => s.split(/\r?\n/).filter((_, i, lines) => { const importers = lines.lastIndexOf('importers:', i), packages = lines.lastIndexOf('packages:', i); return packages > importers; }).join('\n');
const gates = current.tasks.filter(t => ['T045', 'T066'].includes(t.id)).map(t => ({ task: t.id, required: 'all_done', incomplete: t.dependencies.filter(id => current.tasks.find(p => p.id === id).status !== 'done') }));
const result = { recordedAt: new Date().toISOString(), task: 'T050', state: next.status, contractReady: next.contractReady, taskOnly, unexpected, changed, preservedFiles: preserved.length, reportsPreserved: kickoff.originals.filter(f => /docs\/coding\/reports\/T\d+\.md$/.test(f.path)).every(f => preserved.includes(f.path)), frozenInputDrift: drift, verification, reportSha256: hash(await readFile('docs/coding/reports/T050.md')), externalLockUnchanged: externalLockSections(lockBefore) === externalLockSections(lockNow), artifacts, releaseGates: gates, userProcessIncident: 'pre-existing proxy mistakenly terminated in PID traversal; exact observed launch restored and original port confirmed, see proxy-restoration-verified.json' };
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ taskOnly, unexpected, frozenInputDrift: drift, reportsPreserved: result.reportsPreserved, changedFiles: changed.length, artifacts: artifacts.length, externalLockUnchanged: result.externalLockUnchanged, state: result.state, contractReady: result.contractReady }));
if (!taskOnly || unexpected.length || drift.length || !result.reportsPreserved || !result.externalLockUnchanged) process.exitCode = 1;
