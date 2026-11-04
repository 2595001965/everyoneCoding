import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { root } from './process.mjs';
import { entitySchema } from '../packages/contracts/dist/index.js';
import { sessionSchema } from '../packages/agent-runtime/dist/protocol.js';
const evidence = resolve(root, 'artifacts/evidence/T019'), hash = value => createHash('sha256').update(value).digest('hex');
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')), index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const task = index.tasks.find(t => t.id === 'T019'); assert.equal(task.status, 'done'); assert.equal(task.contractReady, true); assert.equal(task.report, 'docs/coding/reports/T019.md');
for (const item of before.tasks) { const next = index.tasks.find(t => t.id === item.id); assert.ok(next); if (item.id === 'T019') { const expected = { ...item, status: task.status, contractReady: task.contractReady, report: task.report }; assert.deepEqual(next, expected); } else assert.deepEqual(next, item); }
assert.deepEqual({ ...index, tasks: [] }, { ...before, tasks: [] });
for (const id of ['T045', 'T066']) { const t = index.tasks.find(t => t.id === id); assert.equal(t.dependencyPolicy, 'all_done'); assert.ok(t.dependencies.some(id => index.tasks.find(t => t.id === id).status !== 'done')); }
const changed = [], original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const file of original) { const saved = await readFile(resolve(evidence, 'original-sources', file.path)); assert.equal(hash(saved), file.sha256, 'Original backup mismatch: ' + file.path); const current = await readFile(resolve(root, file.path)); if (hash(current) !== file.sha256) changed.push({ path: file.path, before: file.sha256, after: hash(current) }); }
const predecessors = JSON.parse(await readFile(resolve(evidence, 'predecessor-evidence-hashes.json'), 'utf8'));
for (const file of predecessors) assert.equal(hash(await readFile(resolve(root, file.path))), file.sha256, 'Predecessor evidence changed: ' + file.path);
const final = JSON.parse(await readFile(resolve(evidence, 'final-7/checks.json'), 'utf8')); assert.equal(final.result, 'passed'); assert.equal(final.checks.length, 8);
const real = JSON.parse(await readFile(resolve(evidence, 'real-attempt-8/external.json'), 'utf8')); assert.equal(real.result, 'passed'); assert.equal(real.checks.length, 9);
const rangeAudit = [];
for (let i = 0; i < 7; i++) {
  const sample = JSON.parse(await readFile(resolve(evidence, 'real-attempt-8', 'case-' + i + '.json'), 'utf8'));
  const record = real.checks.find(check => check.sessionId === sample.sessionId); assert.equal(record.result, 'passed');
  const call = sample.calls.find(call => call.logicalRequestId === record.classificationRequestId); assert.equal(call.state, 'completed'); assert.equal(call.attempts.length, 1); assert.equal(call.attempts[0].httpStatus, 200);
  const paths = [];
  async function sessions(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await sessions(path); else if (entry.name === sample.sessionId + '.json') paths.push(path); } }
  await sessions(resolve(real.directory, 'sessions')); assert.equal(paths.length, 1); const session = sessionSchema.parse(JSON.parse(await readFile(paths[0], 'utf8'))); assert.equal(session.mode, 'memory'); assert.equal(session.tools.length, 0); assert.equal(session.messages[0].content, sample.message);
  for (const record of sample.memories) { const memory = entitySchema.parse(record.memory); assert.equal(memory.ref.kind, 'memory');
    const anchor = memory.memoryInfo.provenance[0].extraction; assert.equal(anchor.sessionId, sample.sessionId); assert.equal(anchor.messageHash, hash(sample.message)); assert.ok(anchor.end <= sample.message.length); assert.equal(sample.message.slice(anchor.start, anchor.end), anchor.quote); assert.equal(anchor.end - anchor.start, anchor.quote.length); assert.equal(memory.source.stableId, session.agentId);
    rangeAudit.push({ case: i, memoryId: memory.ref.stableId, start: anchor.start, end: anchor.end, messageLength: sample.message.length, result: 'passed' });
  }
}
await writeFile(resolve(evidence, 'real-current-contract-audit.json'), JSON.stringify({ result: 'passed', ranges: rangeAudit }, null, 2));
const artifacts = []; async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
for (const folder of ['packages/contracts/dist', 'packages/domain/dist', 'packages/memory/dist', 'packages/agent-runtime/dist', 'apps/desktop/dist']) await walk(resolve(root, folder));
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: task.id, status: task.status, changed, originalCopies: original.length, predecessorEvidenceUnchanged: predecessors.length, finalChecks: final.checks, realChecks: real.checks, artifacts, releaseReady: false }, null, 2));
console.log(JSON.stringify({ result: 'passed', changedExistingFiles: changed.length, predecessorEvidenceUnchanged: predecessors.length, artifactHashes: artifacts.length, taskStatus: task.status, releaseReady: false }));
