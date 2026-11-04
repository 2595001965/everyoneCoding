import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T024'); const path = resolve(root, 'docs/coding/tasks.json');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); assert.equal(verification.localResult, 'passed');
const text = await readFile(path, 'utf8'); const before = JSON.parse(text); const start = text.indexOf('"id": "T024"'); const end = text.indexOf('"id": "T025"', start); assert.ok(start >= 0 && end > start);
const span = text.slice(start, end); const replacement = span.replace(/"status": "(?:todo|in_progress|implemented)"/, '"status": "done"').replace('"contractReady": false', '"contractReady": true').replace('"report": null', '"report": "docs/coding/reports/T024.md"');
const output = text.slice(0, start) + replacement + text.slice(end); const after = JSON.parse(output);
assert.deepEqual(before.tasks.filter(x => x.id !== 'T024'), after.tasks.filter(x => x.id !== 'T024')); assert.deepEqual({ ...before, tasks: undefined }, { ...after, tasks: undefined });
const task = after.tasks.find(x => x.id === 'T024'); assert.equal(task.status, 'done'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T024.md');
// Preserve concurrently edited task entries. Refuse if the index changes between read and write.
assert.equal(await readFile(path, 'utf8'), text); await writeFile(path, output);
const previous = before.tasks.find(x => x.id === 'T024');
const modifiedFields = ['status', 'contractReady', 'report'].filter(key => JSON.stringify(previous[key]) !== JSON.stringify(task[key])).map(key => 'T024.' + key);
await writeFile(resolve(evidence, 'task-update.json'), JSON.stringify({ recordedAt: new Date().toISOString(), before, after, modifiedFields }, null, 2));
console.log('Updated only T024 status, contractReady and report; concurrent task entries preserved.');
