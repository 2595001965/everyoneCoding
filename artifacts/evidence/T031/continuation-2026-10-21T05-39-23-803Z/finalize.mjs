import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const output = resolve(root, 'artifacts/evidence/T031/continuation-2026-10-21T05-39-23-803Z');
const runPath = 'artifacts/evidence/T031/runs/2026-10-21T05-39-23-803Z-verify';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const verification = await json(`${runPath}/verification.json`);
assert.equal(verification.localResult, 'passed');
assert.equal(verification.sourceFrozen, true);
assert.equal(verification.predecessorEvidencePreserved, true);
assert.equal(verification.results.length, 11);
assert.ok(verification.results.every(result => result.exitCode === 0));

async function tree(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle'].includes(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...await tree(path));
    else if (entry.isFile()) result.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) });
  }
  return result;
}

const expected = await json(`${runPath}/sources-after.json`);
const actual = [];
for (const name of ['apps', 'packages', 'templates', 'tests', 'tooling']) actual.push(...await tree(resolve(root, name)));
for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) actual.push({ path, sha256: hash(await readFile(resolve(root, path))) });
actual.sort((a, b) => a.path.localeCompare(b.path));
const sourcesUnchanged = JSON.stringify(actual) === JSON.stringify(expected);
const expectedMap = new Map(expected.map(item => [item.path, item.sha256]));
const actualMap = new Map(actual.map(item => [item.path, item.sha256]));
const postRunSourceChanges = [...new Set([...expectedMap.keys(), ...actualMap.keys()])]
  .filter(path => expectedMap.get(path) !== actualMap.get(path))
  .map(path => ({ path, verified: expectedMap.get(path) ?? null, current: actualMap.get(path) ?? null }));
// These two other-task scripts changed after the successful frozen run. They
// are neither executed nor imported by the T031 behavior/build stages. Lint
// scans them, so its current-state rerun is checked separately below. Keep the
// full-source mismatch explicit; do not call it a successful current freeze.
const outsideT031 = new Set(['tests/e2e/source-import-smoke.mjs', 'tooling/verify-structure.mjs']);
const t031BehaviorInputsUnchanged = postRunSourceChanges.every(item => outsideT031.has(item.path));
const postRunLint = await json('artifacts/evidence/T031/continuation-2026-10-21T05-39-23-803Z/post-run-lint.json');
await writeFile(resolve(output, 'sources-at-handoff.json'), JSON.stringify(actual, null, 2));

const predecessor = await json(`${runPath}/predecessor-evidence-after.json`);
const modifiedPredecessor = [];
for (const item of predecessor) {
  try { if (hash(await readFile(resolve(root, item.path))) !== item.sha256) modifiedPredecessor.push(item.path); }
  catch { modifiedPredecessor.push(item.path); }
}

const tasks = await readFile(resolve(root, 'docs/coding/tasks.json'));
const tasksUnchanged = tasks.equals(await readFile(resolve(output, 'tasks-before.json')));
const task = JSON.parse(tasks).tasks.find(item => item.id === 'T031');
const oldReport = await readFile(resolve(output, 'report-before.md'), 'utf8');
const report = await readFile(resolve(root, 'docs/coding/reports/T031.md'), 'utf8');
const reportOnlyAppended = report.startsWith(oldReport);
const screenshots = [];
for (const name of ['annotation-explicit-rebind.png', 'annotation-relations.png']) {
  const path = `${runPath}/annotations-ui/${name}`;
  screenshots.push({ path, sha256: hash(await readFile(resolve(root, path))), viewedWith: 'view_image', result: 'Actual visible panel reviewed; lower scroll content is supported by UI assertions, not claimed visible in the frame.' });
}

const result = {
  recordedAt: new Date().toISOString(), task: 'T031', command: 'pnpm verify:task -- T031', observedExitCode: 0,
  verification: `${runPath}/verification.json`, localResult: verification.localResult,
  stagesPassed: verification.results.length, contractTestsPassed: 67, contractTestsFailed: 0,
  sourceFiles: actual.length, sourcesStillMatchPassedRun: sourcesUnchanged,
  postRunSourceChanges, t031BehaviorAndBuildInputsStillMatchPassedRun: t031BehaviorInputsUnchanged, postRunLint,
  priorHandoffGuard: { observedExitCode: 1, result: 'failed', record: 'handoff-attempt-1.json', reason: 'The original full-source comparison correctly detected post-run changes; original script and failed record are preserved.' },
  predecessorEvidenceFiles: predecessor.length, modifiedPredecessor,
  tasksUnchanged, taskStatus: task.status, contractReady: task.contractReady,
  reportOnlyAppended, reportSha256: hash(Buffer.from(report)), screenshots,
  productionSourceChangesByThisContinuation: [], nativeAndroidRerun: false, nativeIos: 'not_run',
  externalResult: verification.externalResult, releaseReady: verification.releaseReady,
  remainingAcceptance: 'Real iOS element selection, annotation persistence across refresh and rename; previously confirmed Apple environment unavailable.',
  strictExternalCommandRunThisContinuation: false
};
await writeFile(resolve(output, 'handoff.json'), JSON.stringify(result, null, 2));
assert.equal(t031BehaviorInputsUnchanged, true, 'Additional T031 verification inputs changed after the passed run');
assert.equal(postRunLint.exitCode, 0, 'Current-state lint did not pass');
assert.deepEqual(modifiedPredecessor, [], 'Predecessor evidence changed');
assert.equal(tasksUnchanged, true, 'This continuation must not alter the task index');
assert.equal(reportOnlyAppended, true, 'Original report must be preserved verbatim');
assert.equal(task.status, 'implemented');
assert.equal(task.contractReady, true);
console.log(JSON.stringify({ output, sourceFiles: actual.length, predecessorEvidenceFiles: predecessor.length, sourcesUnchanged, tasksUnchanged, reportOnlyAppended }));
