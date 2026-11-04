// T041 handoff: retain the ten checks that actually passed, rerun the failed consumer.
// The original aggregate exit 1 remains archived. This is not a fresh aggregate exit 0.
import { readFile, writeFile, readdir, mkdir, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T041');
const previous = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
const stages = ['lint', 'typecheck', 'test', 'build', 'git-smoke', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'];
assert.equal(previous.task, 'T041'); assert.equal(previous.localResult, 'failed');
assert.deepEqual(previous.results.map(r => r.name), stages);
for (const check of previous.results.slice(0, -1)) { assert.equal(check.exitCode, 0); assert.equal(check.result, 'passed'); }
assert.equal(previous.results.at(-1).result, 'failed');
const archive = resolve(evidence, 'attempt-6-aggregate'); await mkdir(archive, { recursive: true });
for (const file of ['verification.json', 'engineering-smoke.log', 'aggregate.log']) await copyFile(resolve(evidence, file), resolve(archive, file));
await copyFile(resolve(evidence, 'engineering-regression/smoke.json'), resolve(archive, 'engineering-smoke.json'));
async function artifacts() {
  const records = []; async function tree(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const file = resolve(folder, entry.name); if (entry.isDirectory()) await tree(file);
      else records.push({ path: relative(root, file).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
    }
  }
  for (const folder of ['packages/git/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/runtime/native', 'packages/storage/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/engineering/dist', 'packages/ui/dist', 'apps/desktop/dist', 'apps/platform-api/dist', 'apps/portal/dist', 'templates/web/dist', 'templates/backend/dist']) await tree(resolve(root, folder));
  return records;
}
const before = await artifacts();
const check = await run(process.execPath, ['tests/e2e/engineering-smoke.mjs'], { echo: false, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: resolve(evidence, 'engineering-regression') }, timeout: 180000 });
await writeFile(resolve(evidence, 'engineering-followup.log'), check.output); assert.equal(check.exitCode, 0);
assert.deepEqual(await artifacts(), before);
const results = [...previous.results.slice(0, -1), { name: 'engineering-smoke', command: check.command, exitCode: check.exitCode, result: 'passed', log: 'engineering-followup.log' }];
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ ...previous, recordedAt: new Date().toISOString(), localResult: 'passed', results, artifacts: before,
  verificationMode: 'retained_passing_checks_and_rerun_failed_engineering_consumer',
  provenance: { originalAggregateExitCode: 1, originalVerification: 'attempt-6-aggregate/verification.json', retainedPassingChecks: stages.slice(0, -1), compiledArtifactsUnchangedDuringFollowup: true, freshAggregateRerun: false } }, null, 2) + '\n');
console.log('T041: all 11 checks have passed; ten retained actual passes plus engineering rerun. Original aggregate exit 1 preserved; no fresh aggregate exit 0 claimed.');
