import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { run, root } from '../../../../tooling/process.mjs';

const output = resolve(root, 'artifacts/evidence/current/oauth-gateway-recheck-20261027', new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
const files = [
  'apps/platform-api/src/modules/auth/providers/service.ts',
  'apps/platform-api/dist/modules/auth/providers/service.js',
  'apps/platform-api/src/accounts/service.ts',
  'apps/platform-api/dist/accounts/service.js',
  'apps/platform-api/src/modules/gateway/invoke.ts',
  'apps/platform-api/dist/modules/gateway/invoke.js',
  'tests/integration/oauth.test.mjs',
  'tests/fixtures/gateway.mjs',
  'tests/fixtures/platform-database.mjs',
  'tests/integration/billing/gateway.test.mjs'
];
const snapshot = async () => Promise.all(files.map(async path => ({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') })));
const before = await snapshot(), steps = [];
for (const [name, file] of [['oauth', 'tests/integration/oauth.test.mjs'], ['gateway', 'tests/integration/billing/gateway.test.mjs']]) {
  const startedAt = new Date().toISOString();
  const evidence = resolve(output, name); await mkdir(evidence);
  const args = ['--test', '--test-reporter=tap', '--test-concurrency=1', file];
  const result = await run(process.execPath, args, { timeout: 240000, echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence }, onOutput: text => {
    // These local protocol fixtures never print bearer/session/provider values.
    // Persist full lines before cleanup in case an assertion or test hangs.
    void writeFile(resolve(output, name + '.log'), text);
  } });
  await writeFile(resolve(output, name + '.log'), result.output);
  const counts = Object.fromEntries([...result.output.matchAll(/^# (tests|pass|fail|cancelled|skipped) (\d+)$/gm)].map(match => [match[1], Number(match[2])]));
  steps.push({ name, command: ['node', ...args], startedAt, finishedAt: new Date().toISOString(), exitCode: result.exitCode, counts, result: result.exitCode === 0 ? 'passed' : 'failed', evidence: relative(root, evidence).replaceAll('\\', '/') });
  console.log(name, result.exitCode, counts);
}
const after = await snapshot(), sourceFrozen = JSON.stringify(before) === JSON.stringify(after);
const result = { recordedAt: new Date().toISOString(), result: steps.every(step => step.result === 'passed') && sourceFrozen ? 'passed' : 'failed', before, after, sourceFrozen, steps,
  boundaries: { nativePostgreSQL: true, nativeHTTP: true, providerTransportDoubles: true, realOAuth: false, realSupplier: false, fullEngineering: false, publication: 'not_run' },
  oldFailurePreserved: 'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T15-01-20-993Z-engineering.test/receipt.json',
  priorTargetedAcceptance: 'artifacts/evidence/current/engineering-pair-final/2026-10-26T16-26-41-153Z/verification.json' };
await writeFile(resolve(output, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ result: result.result, sourceFrozen, evidence: relative(root, output) }));
process.exitCode = result.result === 'passed' ? 0 : 1;
