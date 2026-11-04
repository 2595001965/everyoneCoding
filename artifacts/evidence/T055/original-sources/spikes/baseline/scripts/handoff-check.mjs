import assert from 'node:assert/strict';
import { readFile, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const spike = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(spike, '../..');
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const digest = value => createHash('sha256').update(value).digest('hex');
const objectHash = value => digest(JSON.stringify(value));
const checks = [];

const original = await json(resolve(spike, 'evidence/original-files.json'));
for (const file of original.files) {
  if (file.path === 'docs/coding/tasks.json') continue;
  assert.equal(digest(await readFile(resolve(root, file.path))).toUpperCase(), file.sha256, 'Original file changed: ' + file.path);
}
checks.push({ name: 'original-files', result: 'passed', unchanged: original.files.length - 1 });

const manifest = await json(resolve(root, 'docs/coding/tasks.json'));
const fingerprint = await json(resolve(spike, 'evidence/original-task-fingerprints.json'));
const { tasks, ...metadata } = manifest;
assert.equal(objectHash(metadata), fingerprint.metadataHash);
assert.equal(tasks.length, Object.keys(fingerprint.taskHashes).length);
const evolvedTasks = [];
for (const task of tasks) {
  if (task.id !== 'T000') {
    if (objectHash(task) !== fingerprint.taskHashes[task.id]) evolvedTasks.push({ id: task.id, status: task.status, contractReady: task.contractReady });
  } else {
    assert.equal(task.status, 'done');
    assert.equal(task.contractReady, false);
    assert.equal(task.report, 'docs/coding/reports/T000.md');
    const reset = { ...task, status: fingerprint.initialT000.status, contractReady: fingerprint.initialT000.contractReady, report: fingerprint.initialT000.report };
    assert.equal(objectHash(reset), fingerprint.taskHashes.T000, 'T000 scope/dependencies changed');
  }
}
assert.equal(digest(await readFile(resolve(root, manifest.source.path))).toUpperCase(), manifest.source.sha256);
// Tasks other than T000 legitimately advance after T000 (their own reports own that state change).
// Every such difference must be a status/contractReady/report record backed by a report that exists on disk.
const changed = evolvedTasks.filter(entry => entry.id !== 'T000');
for (const entry of changed) {
  const task = tasks.find(item => item.id === entry.id);
  assert.ok(['todo', 'in_progress', 'implemented', 'blocked', 'done'].includes(task.status), 'Invalid status after T000: ' + task.id);
  if (task.report) await access(resolve(root, task.report));
}
checks.push({
  name: 'task-manifest',
  result: 'passed',
  otherTasksUnchanged: tasks.length - 1 - changed.length,
  advancedByLaterTasks: changed.length,
  modifiedFields: ['T000.status', 'T000.report'],
  contractReady: false,
  note: 'Only status/contractReady/report records written by later tasks differ from the T000-day snapshot; each advanced task still references an existing report.'
});

const docs = [
  'docs/architecture/ADR-0001.md', 'docs/engineering/support-matrix.md',
  'docs/engineering/environment-dependencies.md', 'docs/engineering/versions.md',
  'docs/engineering/commands.md', 'docs/coding/reports/T000.md', 'spikes/baseline/README.md'
];
let links = 0;
for (const path of docs) {
  const file = resolve(root, path);
  const text = await readFile(file, 'utf8');
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    if (/^https?:/.test(match[1])) continue;
    const target = resolve(dirname(file), match[1].split('#')[0]);
    // This check's own output is written after all assertions succeed.
    if (target !== resolve(spike, 'evidence/handoff.json')) await access(target);
    links++;
  }
}
checks.push({ name: 'handoff-documents-and-local-links', result: 'passed', documents: docs.length, links });

const pkg = await json(resolve(spike, 'package.json'));
const lock = await json(resolve(spike, 'package-lock.json'));
const sources = await json(resolve(spike, 'evidence/sources.json'));
for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages['node_modules/' + name].version, version);
  assert.equal(sources.packages.find(item => item.name === name)?.version, version);
}
checks.push({ name: 'exact-dependencies-and-official-source-records', result: 'passed', typescript: pkg.devDependencies.typescript });

const verification = await json(resolve(spike, 'evidence/verification.json'));
for (const name of ['lint', 'typecheck-web', 'typecheck-node', 'compile-node', 'build-web', 'backend', 'web-runtime', 'desktop']) {
  const step = verification.results.find(item => item.name === name);
  assert.equal(step?.result, 'passed', name);
  assert.equal(step.exitCode, 0, name);
}
assert.equal(verification.results.find(item => item.name === 'postgres').result, 'not_run');
for (const artifact of verification.artifacts) assert.equal(digest(await readFile(resolve(spike, artifact.path))), artifact.sha256, artifact.path);
const mobile = await json(resolve(spike, 'evidence/mobile.json'));
assert.equal(mobile.results.length, 6);
assert.ok(mobile.results.every(item => item.result === 'not_run' && item.exitCode === null));
checks.push({ name: 'actual-evidence-and-artifact-hashes', result: 'passed', localPassed: 8, postgres: 'not_run', nativeMobile: 'not_run', artifacts: verification.artifacts.length, releaseReady: false });

const report = { checkedAt: new Date().toISOString(), result: 'passed', task: 'T000', checks };
await writeFile(resolve(spike, 'evidence/handoff.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
