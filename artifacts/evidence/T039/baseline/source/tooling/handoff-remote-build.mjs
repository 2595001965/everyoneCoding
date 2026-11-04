import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const kickoff = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/T029/current-run.json'), 'utf8'));
const before = JSON.parse(await readFile(resolve(kickoff.evidence, 'before.json'), 'utf8'));
const verification = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/T029/current-verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.sourceFrozen, true);
const verified = JSON.parse(await readFile(resolve(verification.evidence, 'sources-after.json'), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const file of verified) assert.equal(hash(await readFile(resolve(root, file.path))), file.sha256, `Source changed after verification: ${file.path}`);
const tests = JSON.parse(await readFile(resolve(verification.evidence, 'contracts-and-consumers/remote-build-tests.json'), 'utf8'));
assert.equal(tests.result, 'passed'); assert.equal(tests.results.length, 14); assert.equal(tests.nativeApple, false);
const ui = JSON.parse(await readFile(resolve(verification.evidence, 'builds-ui/builds-smoke.json'), 'utf8')); assert.equal(ui.result, 'passed'); assert.equal(ui.checks.length, 7); assert.equal(ui.sandboxed, true);
const path = resolve(root, 'docs/coding/tasks.json'); let text = await readFile(path, 'utf8'); let catalog = JSON.parse(text);
const otherTasksUnchanged = before.catalog.tasks.filter(task => task.id !== 'T029').every(task => JSON.stringify(task) === JSON.stringify(catalog.tasks.find(now => now.id === task.id)));
assert.ok(otherTasksUnchanged, 'Another task changed; preserve it and inspect rather than overwriting');
assert.deepEqual({ ...catalog, tasks: [] }, { ...before.catalog, tasks: [] });
const strip = task => { const value = { ...task }; delete value.status; delete value.contractReady; delete value.report; return value; };
assert.deepEqual(strip(catalog.tasks.find(task => task.id === 'T029')), strip(before.catalog.tasks.find(task => task.id === 'T029')));
const requiredReport = await readFile(resolve(root, 'docs/coding/reports/T029.md'), 'utf8'); assert.ok(requiredReport.includes('implemented') && requiredReport.includes('contractReady=true') && requiredReport.includes('not_run'));
if (process.argv.includes('--finalize')) {
  const start = text.indexOf('"id": "T029"'); const end = text.indexOf('"id": "T030"', start);
  const segment = text.slice(start, end).replace(/"status": "[a-z_]+"/, '"status": "implemented"').replace(/"contractReady": (?:true|false)/, '"contractReady": true').replace(/"report": (?:null|"[^"]*")/, '"report": "docs/coding/reports/T029.md"');
  text = text.slice(0, start) + segment + text.slice(end); await writeFile(path, text); catalog = JSON.parse(text);
}
const artifacts = [];
async function walk(dir) { for (const entry of await readdir(dir, { withFileTypes: true })) { const path = resolve(dir, entry.name); if (entry.isDirectory()) await walk(path); else if (entry.isFile()) artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), bytes: (await stat(path)).size, sha256: hash(await readFile(path)) }); } }
for (const folder of ['apps/build-runner/dist', 'packages/remote-build/dist', 'apps/desktop/dist']) await walk(resolve(root, folder));
const changed = []; for (const file of before.files) if (hash(await readFile(resolve(root, file.path))) !== file.sha256) changed.push(file.path);
for (const gate of ['T045', 'T066']) { const task = catalog.tasks.find(t => t.id === gate); assert.equal(task.dependencyPolicy, 'all_done'); assert.notEqual(task.status, 'done'); }
const output = { recordedAt: new Date().toISOString(), result: 'passed', task: catalog.tasks.find(t => t.id === 'T029'), otherTasksUnchanged, otherTasksCount: 66, verifiedSourcesUnchanged: true, changedOriginalFiles: changed, unchangedOriginalFiles: before.files.length - changed.length, backup: kickoff.backup, verification: relative(root, resolve(verification.evidence, 'verification.json')).replaceAll('\\', '/'), artifacts, releaseReady: false };
await writeFile(resolve(verification.evidence, 'handoff.json'), JSON.stringify(output, null, 2)); console.log(JSON.stringify({ result: output.result, status: output.task.status, contractReady: output.task.contractReady, otherTasksUnchanged, artifacts: artifacts.length }));
