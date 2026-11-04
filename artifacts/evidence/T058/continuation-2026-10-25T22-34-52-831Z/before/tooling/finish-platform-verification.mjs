import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { root, run } from './process.mjs';
const require = createRequire(import.meta.url);
const evidence = resolve(root, 'artifacts/evidence/T007'); await mkdir(evidence, { recursive: true });
const results = [];
for (const [name, args] of [
  ['final-lint', ['tooling/workspace.mjs', 'lint']],
  ['final-api-compile', [require.resolve('typescript/bin/tsc'), '-p', 'apps/platform-api/tsconfig.json']],
  ['final-platform-contracts', ['--test', 'tests/integration/platform-accounts.test.mjs', 'tests/integration/engineering.test.mjs', 'tests/integration/contracts.test.mjs', 'tests/contracts/core.test.mjs']],
  ['final-platform-ui', ['tests/e2e/platform-accounts-smoke.mjs']]
]) {
  const result = await run(process.execPath, args, { echo: false, timeout: 180000, env: { ...process.env,
    EVERYONECODE_EVIDENCE_DIR: resolve(evidence, name), EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, name) } });
  await writeFile(resolve(evidence, name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' });
  console.log(name + ': ' + results.at(-1).result);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const releaseGates = [];
for (const task of ['T045', 'T066']) {
  const result = await run(process.execPath, ['tooling/verify-task.mjs', task], { echo: false });
  releaseGates.push({ task, exitCode: result.exitCode, result: 'not_passed', reason: result.output.trim() });
  if (result.exitCode !== 2) process.exitCode = 1;
}
const aggregate = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
const artifacts = []; const changedSinceAggregate = [];
for (const item of aggregate.artifacts) {
  const sha256 = createHash('sha256').update(await readFile(resolve(root, item.path))).digest('hex');
  artifacts.push({ path: item.path, sha256 }); if (sha256 !== item.sha256) changedSinceAggregate.push(item.path);
}
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), localResult: process.exitCode ? 'failed' : 'passed',
  results, releaseGates, artifacts, changedSinceAggregate, aggregateSource: 'verification.json',
  provenance: 'Aggregate 7 steps/22 tests passed before final runtime migration-version gate; these four steps retest the affected final API and portal with CLI assertions. Unchanged aggregate consumer UI results retain their original source.',
  inheritedExternalChecks: aggregate.inheritedExternalChecks, verifiedDatabaseScope: 'Native PostgreSQL 18.6: account migration, uniqueness, transactions, sessions, isolation, rate limits and audit only; ledger/deployment/production restore not verified', releaseReady: false }, null, 2) + '\n');
