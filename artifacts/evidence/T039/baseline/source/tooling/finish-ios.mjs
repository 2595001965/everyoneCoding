import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T030'); const verification = JSON.parse(await readFile(resolve(evidence, 'current-verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true); assert.equal(verification.results.length, 8); assert.ok(verification.results.every(stage => stage.result === 'passed'));
const original = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')); const file = resolve(root, 'docs/coding/tasks.json'); const text = await readFile(file, 'utf8'); const current = JSON.parse(text);
for (const task of original.tasks) if (task.id !== 'T030') assert.deepEqual(current.tasks.find(item => item.id === task.id), task, 'Other task changed: ' + task.id);
assert.deepEqual({ ...current, tasks: undefined }, { ...original, tasks: undefined });
const start = text.indexOf('"id": "T030"'); const end = text.indexOf('"id": "T031"'); assert.ok(start >= 0 && end > start);
const section = text.slice(start, end); const before = current.tasks.find(task => task.id === 'T030'); assert.ok(['todo', 'in_progress', 'implemented'].includes(before.status));
const updated = section.replace(/"status": "(?:todo|in_progress|implemented)"/, '"status": "implemented"').replace(/"contractReady": (?:false|true)/, '"contractReady": true').replace(/"report": (?:null|"[^"]*")/, '"report": "docs/coding/reports/T030.md"');
const report = await readFile(resolve(root, 'docs/coding/reports/T030.md'), 'utf8'); assert.ok(report.includes('implemented')); assert.ok(report.includes('not_run'));
const output = text.slice(0, start) + updated + text.slice(end); const catalog = JSON.parse(output); assert.deepEqual({ ...catalog.tasks.find(task => task.id === 'T030'), status: before.status, contractReady: before.contractReady, report: before.report }, before);
await writeFile(file, output);
const kickoff = JSON.parse(await readFile(resolve(evidence, 'current-run.json'), 'utf8')); const baseline = JSON.parse(await readFile(resolve(kickoff.evidence, 'before.json'), 'utf8')); const changed = [];
for (const item of baseline.files) { const bytes = await readFile(resolve(root, item.path)); const sha256 = createHash('sha256').update(bytes).digest('hex'); if (sha256 !== item.sha256) changed.push({ path: item.path, before: item.sha256, sha256 }); }
const hashes = [];
for (const dir of ['apps/build-runner/dist', 'packages/mobile-runtime/dist/ios']) for (const name of await readdir(resolve(root, dir))) { if (!name.endsWith('.js')) continue; const path = dir + '/' + name; hashes.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') }); }
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T030', status: 'implemented', contractReady: true, other66TasksUnchanged: true, taskMetadataAndDependenciesUnchanged: true, releaseReady: false, verification: verification.evidence, backup: kickoff.backup, changedExistingFiles: changed, artifacts: hashes }, null, 2));
console.log(JSON.stringify({ status: 'implemented', contractReady: true, other66TasksUnchanged: true, changedExistingFiles: changed.length, releaseReady: false }));
