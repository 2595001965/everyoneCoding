import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { doctor } from './doctor.mjs';
const evidence = resolve(root, 'artifacts/evidence/T023');
const resumeFile = process.argv[2] ?? 'attempt-6-aggregate/verification.json';
assert.ok(['attempt-6-aggregate/verification.json', 'attempt-8-consumer/follow-up-failure.json'].includes(resumeFile));
const previous = JSON.parse(await readFile(resolve(evidence, resumeFile)));
assert.deepEqual(previous.results.slice(0, 4).map(stage => [stage.name, stage.result, stage.exitCode]), ['lint', 'typecheck', 'test', 'build'].map(name => [name, 'passed', 0]));
const stages = ['codegen-web-smoke', 'designer-smoke', 'design-smoke', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'];
const expected = ['lint', 'typecheck', 'test', 'build', ...stages];
const results = previous.results.filter(stage => stage.result === 'passed');
assert.deepEqual(results.map(stage => stage.name), expected.slice(0, results.length));
assert.ok(results.every(stage => stage.exitCode === 0));
const supplemental = previous.supplemental ?? [];
async function check(name, command, folder = '') {
  const output = folder ? resolve(evidence, folder) : evidence; await mkdir(output, { recursive: true });
  const env = { ...process.env, EVERYONECODE_EVIDENCE_DIR: output, EVERYONECODE_TEST_EVIDENCE_DIR: evidence, EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, 'storage-regression') };
  const result = await run(process.execPath, command, { env, echo: false, timeout: 300000 });
  await writeFile(resolve(evidence, name + '.log'), result.output);
  const record = { name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: name + '.log' };
  console.log(name + ': ' + record.result); if (record.result !== 'passed') throw new Error('Follow-up verification failed: ' + name); return record;
}
try {
  supplemental.push(await check('final-lint', ['tooling/workspace.mjs', 'lint']));
  if (results.length === 4) {
    supplemental.push(await check('final-typecheck', ['tooling/workspace.mjs', 'typecheck']));
    supplemental.push(await check('final-codegen-contracts', ['--test', 'tests/runtime/codegen-web.test.mjs']));
  } else { assert.ok(supplemental.some(stage => stage.name === 'final-typecheck' && stage.result === 'passed')); assert.ok(supplemental.some(stage => stage.name === 'final-codegen-contracts' && stage.result === 'passed')); }
  for (const stage of expected.slice(results.length)) results.push(await check(stage, ['tests/e2e/' + stage + '.mjs'], stage === 'codegen-web-smoke' ? '' : stage.replace('-smoke', '-regression')));
  const environment = await doctor({ outputDir: evidence }); assert.notEqual(environment.result, 'failed');
  const artifacts = [];
  async function hashTree(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await hashTree(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
  for (const folder of ['packages/codegen-web/dist', 'templates/react-web', 'packages/projects/dist', 'packages/runtime/dist', 'packages/runtime/native', 'packages/design-schema/dist', 'packages/design-engine/dist', 'packages/storage/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/engineering/dist', 'packages/ui/dist', 'apps/desktop/dist', 'apps/platform-api/dist', 'apps/portal/dist', 'templates/web/dist', 'templates/backend/dist']) await hashTree(resolve(root, folder));
  const final = { recordedAt: new Date().toISOString(), task: 'T023', node: process.version, platform: process.platform, arch: process.arch, localResult: 'passed', externalResult: environment.checks.some(check => check.result !== 'passed') ? 'incomplete' : 'passed', releaseReady: false,
    provenance: 'Passed stages are retained from ' + resumeFile + '. Web UI locators and exact preload key consumers were corrected; failed or unexecuted stages were rerun. Current static checks and Web contracts passed. The original aggregate command exited 1 and is preserved.', results, supplemental, inheritedExternalChecks: environment.checks.filter(check => check.result !== 'passed'), artifacts };
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(final, null, 2) + '\n'); console.log('T023 final evidence: 13 checks passed; external incomplete; releaseReady=false');
} catch (error) { await writeFile(resolve(evidence, 'follow-up-failure.json'), JSON.stringify({ recordedAt: new Date().toISOString(), error: String(error), results, supplemental }, null, 2)); console.error(error); process.exitCode = 1; }
