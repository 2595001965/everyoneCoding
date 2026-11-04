import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run, pnpmCommand } from '../../../tooling/process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T036'), read = async p => JSON.parse(await readFile(resolve(root, p), 'utf8'));
const digest = async p => createHash('sha256').update(await readFile(resolve(root, p))).digest('hex');
const kickoff = await read('artifacts/evidence/T036/kickoff.json'), data = await read('docs/coding/tasks.json'), verification = await read('artifacts/evidence/T036/current-verification.json');
assert.deepEqual(data.tasks.filter(t => t.id !== 'T036'), kickoff.tasks.tasks.filter(t => t.id !== 'T036'));
const { tasks: _a, ...meta } = data, { tasks: _b, ...oldMeta } = kickoff.tasks; void _a; void _b; assert.deepEqual(meta, oldMeta);
const task = data.tasks.find(t => t.id === 'T036'), oldTask = kickoff.tasks.tasks.find(t => t.id === 'T036'); const { status: _s, contractReady: _c, report: _r, ...rest } = task, { status: _os, contractReady: _oc, report: _or, ...oldRest } = oldTask; void _s; void _c; void _r; void _os; void _oc; void _or; assert.deepEqual(rest, oldRest);
assert.equal(task.status, 'implemented'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T036.md');
const changed = [], preserved = []; for (const f of kickoff.files) { if (await digest(f.path) === f.sha256) preserved.push(f.path); else changed.push({ path: f.path, before: f.sha256, after: await digest(f.path) }); }
const prior = await read('artifacts/evidence/T036/predecessors.json'); for (const f of prior) assert.equal(await digest(f.path), f.sha256, f.path);
const sources = JSON.parse(await readFile(resolve(verification.evidence, 'sources-before.json'), 'utf8')); for (const f of sources) assert.equal(await digest(f.path), f.sha256, 'Frozen final source changed: ' + f.path);
const report = await readFile(resolve(root, task.report), 'utf8'), links = [...report.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]); for (const link of links) if (!/^https?:/.test(link)) await readdir(resolve(dirname(resolve(root, task.report)), link)).catch(async e => { if (e.code === 'ENOTDIR') await readFile(resolve(dirname(resolve(root, task.report)), link)); else throw e; });
const artifacts = []; async function walk(p) { for (const f of await readdir(resolve(root, p), { withFileTypes: true })) { const name = p + '/' + f.name; if (f.isDirectory()) await walk(name); else if (f.isFile()) artifacts.push({ path: name, sha256: await digest(name) }); } }
for (const path of ['packages/planner/dist', 'apps/desktop/dist', 'packages/ui/dist']) await walk(path);
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.predecessorEvidencePreserved, true);
const [pnpm, ...args] = pnpmCommand(), install = await run(pnpm, [...args, 'install', '--offline', '--frozen-lockfile'], { echo: false }); await writeFile(resolve(evidence, 'install-frozen-final.log'), install.output); assert.equal(install.exitCode, 0);
const gates = data.tasks.filter(t => ['T045', 'T066'].includes(t.id)).map(t => ({ id: t.id, dependencyPolicy: t.dependencyPolicy, status: t.status, unmet: t.dependencies.filter(id => data.tasks.find(d => d.id === id).status !== 'done') })); assert.ok(gates.every(t => t.dependencyPolicy === 'all_done' && t.unmet.length && t.status === 'todo'));
const result = { task: 'T036', recordedAt: new Date().toISOString(), result: 'passed', finalStatus: task.status, contractReady: task.contractReady, localResult: verification.localResult, externalResult: verification.externalResult, releaseReady: false, otherTasksUnchanged: true, metadataUnchanged: true, selectedSourceFilesPreserved: preserved.length, necessaryExistingChanges: changed, predecessorEvidenceFilesPreserved: prior.length, frozenFinalSourceFiles: sources.length, linksChecked: links.length, installExitCode: install.exitCode, releaseGates: gates, artifacts, backup: kickoff.backup };
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ result: result.result, oldFilesPreserved: preserved.length, existingChanged: changed.map(c => c.path), predecessorEvidencePreserved: prior.length, frozenFiles: sources.length, artifacts: artifacts.length, gates: gates.map(g => ({ id: g.id, unmet: g.unmet.length })) }));
