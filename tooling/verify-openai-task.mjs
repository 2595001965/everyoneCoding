import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T013');
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { root, run } from './process.mjs';

const args = process.argv.slice(2).filter(arg => arg !== '--');
if (args[0] !== 'T013' || args.slice(1).some(arg => arg !== '--strict-external')) throw new Error('Usage: pnpm verify:task -- T013 [--strict-external]');
const directory = resolve(root, 'artifacts/evidence/T013/runs', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
await mkdir(directory, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const tasks = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const selected = tasks.tasks.find(task => task.id === 'T013');
const predecessors = selected.dependencies.map(id => tasks.tasks.find(task => task.id === id));
if (predecessors.some(task => task.status !== 'done' && !(task.status === 'implemented' && task.contractReady))) throw new Error('T013 dependency contract unavailable');
const reports = await Promise.all(predecessors.map(async task => ({ id: task.id, status: task.status, contractReady: task.contractReady, path: task.report, sha256: hash(await readFile(resolve(root, task.report))) })));
const frozen = [];
async function scan(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || ['node_modules', 'dist', 'build', '.git', '.dart_tool'].includes(entry.name)) continue;
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) await scan(path);
    else frozen.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) });
  }
}
for (const folder of ['apps', 'packages', 'templates', 'tests', 'tooling', 'docs']) await scan(resolve(root, folder));
for (const path of ['package.json', 'pnpm-lock.yaml', 'tsconfig.base.json']) frozen.push({ path, sha256: hash(await readFile(resolve(root, path))) });
const stages = [
  ['lint', ['tooling/workspace.mjs', 'lint']],
  ['typecheck', ['tooling/workspace.mjs', 'typecheck']],
  ['build', ['tooling/workspace.mjs', 'build']],
  ['contracts-and-consumers', ['--test', '--test-concurrency=1', 'tests/contracts/openai.test.mjs', 'tests/contracts/openai-verification.test.mjs', 'tests/contracts/providers.test.mjs', 'tests/runtime/provider-diagnostics.test.mjs', 'tests/contracts/usage.test.mjs', 'tests/contracts/core.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/runtime/agent-catalog.test.mjs', 'tests/contracts/gateway-verification.test.mjs', 'tests/contracts/gateway-provider-usage.test.mjs', 'tests/integration/billing/gateway.test.mjs']],
  ['openai-ui', ['tests/e2e/openai-smoke.mjs']],
  ['providers-ui', ['tests/e2e/providers-smoke.mjs']],
  ['agent-ui', ['tests/e2e/agent-smoke.mjs']],
  ['openai-external', ['tooling/verify-openai-external.mjs']]
];
const results = [];
for (const [name, command] of stages) {
  const output = resolve(directory, name); await mkdir(output, { recursive: true });
  const result = await run(process.execPath, command, { echo: false, timeout: 600000, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: output, EVERYONECODE_TEST_EVIDENCE_DIR: output } });
  await writeFile(resolve(directory, name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: name + '.log' });
  console.log(name + ': ' + results.at(-1).result);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const changed = [];
for (const entry of frozen) if (hash(await readFile(resolve(root, entry.path))) !== entry.sha256) changed.push(entry.path);
if (changed.length) process.exitCode = 1;
let taskExternalChecks = [{ result: 'not_run', reason: 'External stage not reached' }];
if (results.some(stage => stage.name === 'openai-external')) taskExternalChecks = JSON.parse(await readFile(resolve(directory, 'openai-external/openai-external.json'), 'utf8')).results.map(({ endpoint, result, reason, calls }) => ({ endpoint, result, reason, logicalRequestIds: calls?.map(call => call.logicalRequestId) }));
const inheritedExternalChecks = [
  { result: 'incomplete', source: ['T004', 'T012'], detail: 'Inherited reports retained with hashes. Their historical environment entries are not rerun or silently cleared here; later task evidence keeps its original scope.' },
  { result: 'not_run', source: ['T029', 'T030'], detail: 'Authenticated Apple macOS/Xcode, native iOS run/select/edit/build/sign and disconnect recovery. Android/Flutter Web cannot replace this.' },
  { result: 'incomplete', source: ['T008', 'T009', 'T010', 'T011'], detail: 'Real email delivery, Google/GitHub/WeChat registration, callbacks, cancellation and binding.' },
  { result: 'incomplete', source: ['T013', 'T014', 'T019', 'T041', 'T042'], detail: 'Historical real Chat failures, full model/cache/usage acceptance, old unknown remote results/costs, Git OS credentials/private remotes/real AI suggestions. No replay, settlement or retroactive success.' },
  { result: 'incomplete', source: ['T024', 'T026', 'T028', 'T044', 'T059', 'T060', 'T061', 'T062', 'T063', 'T064', 'T065'], detail: 'Preserve native Android/Flutter and PostgreSQL/model/import/deployment evidence already passed in owning tasks; physical ARM64/USB/plugins/signing, Windows installation/update/signing/new machine/cloud CI, remaining import compatibility/execution, production/Apple/cross-machine operations and payment inputs are not rerun here.' }
];
const artifacts = [];
async function artifactTree(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await artifactTree(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
for (const folder of ['packages/providers/dist', 'packages/agent-runtime/dist', 'apps/desktop/dist', 'apps/platform-api/dist']) await artifactTree(resolve(root, folder));
const result = { recordedAt: new Date().toISOString(), task: 'T013', node: process.version, platform: process.platform, predecessors: reports, localResult: process.exitCode ? 'failed' : 'passed', taskExternalResult: taskExternalChecks.every(check => check.result === 'passed') ? 'passed' : 'incomplete', externalResult: 'incomplete', releaseReady: false, results, frozen, changed, taskExternalChecks, inheritedExternalChecks, artifacts };
await writeFile(resolve(directory, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
await writeFile(resolve(root, 'artifacts/evidence/T013/current-verification.json'), JSON.stringify({ path: relative(root, resolve(directory, 'verification.json')).replaceAll('\\', '/'), localResult: result.localResult, taskExternalResult: result.taskExternalResult, externalResult: result.externalResult }, null, 2) + '\n');
if (!process.exitCode && args.includes('--strict-external')) process.exitCode = 2;
console.log(JSON.stringify({ directory, localResult: result.localResult, taskExternalResult: result.taskExternalResult, externalResult: 'incomplete', releaseReady: false }));
