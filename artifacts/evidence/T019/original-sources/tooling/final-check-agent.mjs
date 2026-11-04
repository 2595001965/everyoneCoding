import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { doctor } from './doctor.mjs';
const evidence = resolve(root, 'artifacts/evidence/T016'), results = [];
const prefix = process.argv[2] ? 'final-' + process.argv[2] + '-' : 'final-';
if (process.argv[2] && !/^\d+$/.test(process.argv[2])) throw new Error('Expected numeric attempt suffix');
const agentOnly = process.argv[3] === 'agent'; if (process.argv[3] && !agentOnly) throw new Error('Expected optional agent profile');
const stages = [
  ...['lint', 'typecheck', 'build'].map(name => [name, ['tooling/workspace.mjs', name]]),
  ['agent-tests', ['--test', 'tests/runtime/agent.test.mjs', 'tests/contracts/openai.test.mjs', 'tests/contracts/anthropic.test.mjs', 'tests/contracts/usage.test.mjs', 'tests/contracts/workbench.test.mjs']],
  ...(agentOnly ? ['agent'] : ['agent', 'workbench', 'runtime', 'storage', 'contracts', 'engineering']).map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']]),
  ['agent-external', ['tooling/verify-agent-external.mjs']]
];
for (const [name, command] of stages) {
  const folder = resolve(evidence, prefix + name); await mkdir(folder, { recursive: true });
  const env = { ...process.env, EVERYONECODE_EVIDENCE_DIR: folder, EVERYONECODE_STORAGE_EVIDENCE_DIR: folder, EVERYONECODE_TEST_EVIDENCE_DIR: folder };
  const result = await run(process.execPath, command, { env, echo: false, timeout: name === 'agent-ui' || name === 'runtime-ui' ? 360000 : 240000 });
  await writeFile(resolve(evidence, prefix + name + '.log'), result.output); results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: prefix + name + '.log' });
  console.log(name + ': ' + results.at(-1).result); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = [];
async function walk(folder) { for (const item of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, item.name); if (item.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
for (const folder of ['apps/desktop/dist', 'packages/agent-runtime/dist', 'packages/providers/dist', 'packages/usage/dist', 'packages/runtime/dist', 'packages/storage/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/ui/dist']) await walk(resolve(root, folder));
const environment = await doctor({ outputDir: resolve(evidence, prefix + 'environment') });
const external = results.some(result => result.name === 'agent-external') ? JSON.parse(await readFile(resolve(evidence, prefix + 'agent-external/agent-external.json'), 'utf8')).results : [{ result: 'not_run', reason: 'Final checker stopped before external step' }];
await writeFile(resolve(evidence, prefix + 'checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T016', localResult: process.exitCode ? 'failed' : 'passed', results, artifacts,
  externalResult: external.some(check => check.result !== 'passed') || environment.checks.some(check => check.result !== 'passed') ? 'incomplete' : 'passed',
  inheritedExternalChecks: [...environment.checks.filter(check => check.result !== 'passed'), ...external.filter(check => check.result !== 'passed')], releaseReady: false,
  source: agentOnly ? 'Final Agent checks after forwarding precise validated policy reasons. Unchanged prerequisite consumers are covered by final-2-checks.json; original failed checks are preserved.' : 'Final related checks after layout, recovery controls and single-Agent preparation hardening. Original standard aggregate failure is preserved in verification.json.' }, null, 2) + '\n');
