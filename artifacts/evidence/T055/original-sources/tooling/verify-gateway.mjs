import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { doctor } from './doctor.mjs';

const args = process.argv.slice(2).filter(a => a !== '--');
if (args[0] !== 'T055' || args.slice(1).some(a => a !== '--strict-external')) {
  throw new Error('Usage: pnpm verify:task -- T055 [--strict-external]');
}
const evidence = resolve(root, 'artifacts/evidence/T055');
await mkdir(evidence, { recursive: true });

// Each run gets its own directory so a rerun cannot erase failed or successful evidence.
const attempt = resolve(evidence, 'runs', new Date().toISOString().replaceAll(':', '-'));
await mkdir(attempt, { recursive: true });

const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']],
  ['typecheck', ['tooling/workspace.mjs', 'typecheck']],
  ['build', ['tooling/workspace.mjs', 'build']],
  ['gateway-prerequisite-tests', [
    '--test', '--test-concurrency=1',
    'tests/integration/billing/gateway.test.mjs',
    'tests/integration/platform-accounts.test.mjs',
    'tests/integration/catalog.test.mjs',
    'tests/integration/pricing.test.mjs',
    'tests/contracts/pricing.test.mjs',
    'tests/contracts/core.test.mjs'
  ]],
  ['gateway-ui', ['tests/e2e/gateway-smoke.mjs']]
];

const results = [];
for (const [name, command] of stages) {
  const result = await run(process.execPath, command, {
    echo: false,
    timeout: 600000,
    env: {
      ...process.env,
      EVERYONECODE_EVIDENCE_DIR: resolve(attempt, name),
      EVERYONECODE_TEST_EVIDENCE_DIR: resolve(attempt, 'contracts')
    }
  });
  await writeFile(resolve(attempt, name + '.log'), result.output);
  results.push({
    name,
    command: result.command,
    exitCode: result.exitCode,
    result: result.exitCode === 0 ? 'passed' : 'failed'
  });
  console.log(`${name}: ${results.at(-1).result}`);
  if (result.exitCode !== 0) {
    process.exitCode = 1;
    break;
  }
}

const environment = await doctor({ outputDir: attempt });
const inherited = [];
for (const id of ['T013', 'T014', 'T052', 'T053', 'T054']) {
  const body = await readFile(resolve(root, 'docs/coding/reports', id + '.md'), 'utf8');
  inherited.push({
    report: id,
    result: 'incomplete',
    detail: body.split('\n').filter(line =>
      /完整继承|externalResult=incomplete/.test(line))
  });
}

const artifacts = [];
async function hash(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, e.name);
    if (e.isDirectory()) await hash(path);
    else artifacts.push({
      path: relative(root, path).replaceAll('\\', '/'),
      sha256: createHash('sha256').update(await readFile(path)).digest('hex')
    });
  }
}
if (!process.exitCode) {
  for (const folder of [
    'packages/contracts/dist',
    'packages/providers/dist',
    'packages/usage/dist',
    'packages/storage/dist',
    'apps/platform-api/dist',
    'apps/portal/dist'
  ]) {
    await hash(resolve(root, folder));
  }
}

const result = {
  recordedAt: new Date().toISOString(),
  task: 'T055',
  node: process.version,
  localResult: results.length === stages.length && results.every(r => r.exitCode === 0) ? 'passed' : 'failed',
  externalResult: 'incomplete',
  releaseReady: false,
  results,
  inheritedExternalChecks: [
    ...environment.checks.filter(c => c.result !== 'passed'),
    ...inherited
  ],
  artifacts,
  runDirectory: relative(root, attempt).replaceAll('\\', '/')
};

await writeFile(resolve(attempt, 'verification.json'),
  JSON.stringify(result, null, 2) + '\n');
await writeFile(resolve(evidence, 'verification.json'),
  JSON.stringify(result, null, 2) + '\n');

if (!process.exitCode && args.includes('--strict-external')) {
  process.exitCode = 2;
}

console.log(`T055 localResult=${result.localResult}; externalResult=incomplete; releaseReady=false`);