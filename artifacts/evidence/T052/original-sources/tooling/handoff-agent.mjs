import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T016');
const finalName = process.argv[2] ?? 'final-5-checks.json'; if (!/^final-(?:\d+-)?checks\.json$/.test(finalName)) throw new Error('Expected final checks evidence filename');
const digest = data => createHash('sha256').update(data).digest('hex');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const allowed = ['README.md', 'apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'packages/ui/src/workbench.tsx', 'packages/ui/src/workbench-protocol.ts', 'tooling/workspace.mjs', 'tooling/verify-task.mjs', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tests/e2e/workbench-smoke.mjs', 'pnpm-lock.yaml', 'docs/coding/tasks.json'];
const changed = [];
for (const item of original) {
  assert.equal(digest(await readFile(resolve(evidence, 'original-sources', item.path))), item.sha256, 'Original backup changed: ' + item.path);
  if (digest(await readFile(resolve(root, item.path))) !== item.sha256) changed.push(item.path);
}
assert.deepEqual(changed.toSorted(), allowed.toSorted());
const previous = JSON.parse(await readFile(resolve(evidence, 'previous-evidence.json'), 'utf8'));
for (const item of previous) assert.equal(digest(await readFile(resolve(root, item.path))), item.sha256, 'Earlier evidence changed: ' + item.path);
const before = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')), after = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
assert.deepEqual(before.tasks.filter(task => task.id !== 'T016'), after.tasks.filter(task => task.id !== 'T016')); assert.deepEqual({ ...before, tasks: null }, { ...after, tasks: null });
const current = after.tasks.find(task => task.id === 'T016'), previousTask = before.tasks.find(task => task.id === 'T016');
for (const field of Object.keys(previousTask)) if (!['status', 'contractReady', 'report'].includes(field)) assert.deepEqual(current[field], previousTask[field]);
assert.equal(current.status, 'done'); assert.equal(current.contractReady, true); assert.equal(current.report, 'docs/coding/reports/T016.md');
const realDirectory = resolve(evidence, 'real-authorized'), real = JSON.parse(await readFile(resolve(realDirectory, 'roundtrip-audit.json'), 'utf8'));
assert.equal(real.result, 'passed'); assert.equal(real.taskAcceptance1, 'passed'); assert.ok(real.actualSuccessfulEndpoints.length >= 1); assert.equal(real.credentialLeakCheck.result, 'passed');
const realExternal = JSON.parse(await readFile(resolve(realDirectory, 'roundtrip-attempt-1/agent-external.json'), 'utf8'));
const realExit = JSON.parse(await readFile(resolve(realDirectory, 'roundtrip-attempt-1/native-exit.json'), 'utf8'));
assert.equal(realExternal.result, 'incomplete'); assert.equal(realExit.nativeExitCode, 1); assert.equal(realExternal.results.find(item => item.endpoint === 'openai-chat').result, 'failed');
assert.deepEqual(real.actualSuccessfulEndpoints.toSorted(), realExternal.results.filter(item => item.result === 'passed').map(item => item.endpoint).toSorted());
for (const artifact of real.artifacts) assert.equal(digest(await readFile(artifact.path)), artifact.sha256, 'Real validation artifact changed: ' + artifact.path);
for (const record of real.sessions) {
  const source = await readFile(record.journal); assert.equal(digest(source), record.journalHash);
  const session = JSON.parse(source), actual = realExternal.results.find(item => item.sessionId === session.sessionId); assert.ok(actual);
  assert.equal(session.snapshot.model.model.endpointType, actual.endpoint); assert.equal(record.result, actual.result); assert.ok(session.calls.every(call => call.attempts.length === 1));
  if (actual.result === 'passed') {
    assert.equal(session.state, 'completed'); assert.ok(session.calls.length >= 2); assert.ok(session.calls.every(call => call.state === 'completed' && call.attempts.every(attempt => attempt.state === 'completed' && attempt.httpStatus === 200)));
    const read = session.tools.find(tool => tool.call.name === 'read_file' && tool.state === 'completed'); assert.ok(read);
    const proof = await readFile(resolve(actual.directory, 'source/proof.txt'), 'utf8'); assert.equal(JSON.parse(read.result).sha256, digest(proof)); assert.equal(actual.fileHash, digest(proof));
    assert.equal(session.messages.at(-1).role, 'assistant'); assert.ok(session.messages.at(-1).content.includes(proof)); assert.ok(record.toolHashMatches && record.proofEchoMatches);
  } else { assert.equal(session.state, 'unknown'); assert.equal(session.calls.length, 1); assert.equal(session.tools.length, 0); }
}
const final = JSON.parse(await readFile(resolve(evidence, finalName), 'utf8')); assert.equal(final.localResult, 'passed'); assert.equal(final.results.length, 6); assert.ok(final.results.every(result => result.exitCode === 0)); assert.equal(final.externalResult, 'incomplete'); assert.equal(final.releaseReady, false);
const regression = JSON.parse(await readFile(resolve(evidence, 'final-2-checks.json'), 'utf8')); assert.equal(regression.localResult, 'passed'); assert.equal(regression.results.length, 11); assert.ok(regression.results.every(result => result.exitCode === 0));
const changesSinceRegression = regression.artifacts.filter(item => final.artifacts.find(current => current.path === item.path)?.sha256 !== item.sha256).map(item => item.path);
assert.deepEqual(changesSinceRegression.toSorted(), ['apps/desktop/dist/node/agent-host.js', 'packages/agent-runtime/dist/tools.js'].toSorted());
for (const item of final.artifacts) assert.equal(digest(await readFile(resolve(root, item.path))), item.sha256, 'Final artifact changed: ' + item.path);
const reportPath = resolve(root, current.report), report = await readFile(reportPath, 'utf8'); let links = 0;
const linkedPaths = [];
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^https?:/.test(match[1])) continue; const target = resolve(dirname(reportPath), match[1]); linkedPaths.push(target); if (target !== resolve(evidence, 'handoff.json')) await readFile(target); links++; }
const gates = [];
for (const id of ['T045', 'T066']) {
  const task = after.tasks.find(task => task.id === id); assert.equal(task.dependencyPolicy, 'all_done'); const unmet = task.dependencies.filter(id => after.tasks.find(item => item.id === id).status !== 'done'); assert.ok(unmet.length);
  const result = await run(process.execPath, ['tooling/verify-task.mjs', id], { echo: false, timeout: 15000 }); assert.equal(result.exitCode, 2); await writeFile(resolve(evidence, id + '-gate.log'), result.output); gates.push({ id, policy: task.dependencyPolicy, unmet, exitCode: result.exitCode, releaseReady: false });
}
await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify(gates, null, 2) + '\n');
const files = []; async function walk(folder) { for (const item of await readdir(folder, { withFileTypes: true })) { if (['node_modules', 'dist', 'artifacts', '.git'].includes(item.name) || item.name.startsWith('.env') && item.name !== '.env.example') continue; const path = resolve(folder, item.name); if (item.isDirectory()) await walk(path); else files.push({ path: path.slice(root.length + 1).replaceAll('\\', '/'), sha256: digest(await readFile(path)) }); } }
await walk(root);
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T016', status: current.status, contractReady: current.contractReady,
  originalFiles: original.length, preservedOriginalFiles: original.length - changed.length, changedOriginalFiles: changed, unchangedTasks: 66, previousEvidenceChecked: previous.length,
  finalEvidence: finalName, finalLocalChecks: final.results.length, prerequisiteEvidence: 'final-2-checks.json', prerequisiteChecks: regression.results.length, changesSinceRegression,
  finalArtifactHashesChecked: final.artifacts.length, reportLinksChecked: links, realAcceptance1: real.taskAcceptance1, actualSuccessfulEndpoints: real.actualSuccessfulEndpoints,
  realExternalResult: realExternal.result, realExternalNativeExitCode: realExit.nativeExitCode, failedRealEndpoints: real.failedEndpoints, realArtifactHashesChecked: real.artifacts.length,
  gates, sources: files, releaseReady: false }, null, 2) + '\n');
// The report links this very output. Verify its existence after real generation,
// without fabricating a placeholder to satisfy a pre-generation link check.
for (const path of linkedPaths) await readFile(path);
console.log(JSON.stringify({ result: 'passed', originalFiles: original.length, changed: changed.length, unchangedTasks: 66, previousEvidence: previous.length, artifacts: final.artifacts.length }));
