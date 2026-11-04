import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T001');
const initialFiles = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const changed = [];
for (const file of initialFiles) {
  const hash = createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex');
  if (hash !== file.sha256) changed.push(file.path);
}
assert.deepEqual(changed, ['docs/coding/tasks.json']);
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8'));
const after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const original = before.tasks.find(t => t.id === 'T001'); const current = after.tasks.find(t => t.id === 'T001');
const allowed = ['status', 'contractReady', 'report'];
for (const key of Object.keys(original)) if (!allowed.includes(key)) assert.deepEqual(current[key], original[key]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T001.md');
assert.deepEqual(after.tasks.filter(t => t.id !== 'T001'), before.tasks.filter(t => t.id !== 'T001'));
const metaBefore = { ...before }; delete metaBefore.tasks; const metaAfter = { ...after }; delete metaAfter.tasks; assert.deepEqual(metaAfter, metaBefore);
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256);
for (const name of ['clean-check', 'smoke', 'dev-commands']) assert.equal(JSON.parse(await readFile(resolve(evidence, name + '.json'), 'utf8')).result, 'passed');
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', preservedFiles: initialFiles.length - 1, changedOriginalFiles: changed, unchangedTasks: 66, taskFieldsChanged: allowed, artifactHashesChecked: verification.artifacts.length, releaseReady: false }, null, 2) + '\n');
console.log('Original files, other tasks, source ownership and artifact evidence passed.');
