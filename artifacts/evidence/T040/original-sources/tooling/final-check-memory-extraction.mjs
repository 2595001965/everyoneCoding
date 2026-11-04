import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
const name = process.argv[2] ?? 'final'; if (!/^[a-z0-9-]+$/.test(name)) throw new Error('Invalid evidence run name');
const evidence = resolve(root, 'artifacts/evidence/T019', name); await mkdir(evidence, { recursive: true });
const allStages = [
  ['lint', ['tooling/workspace.mjs', 'lint']],
  ['typecheck', ['tooling/workspace.mjs', 'typecheck']],
  ['build', ['tooling/workspace.mjs', 'build']],
  ['extraction-tests', ['--test', '--test-concurrency=1', 'tests/contracts/memory-extraction.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/contracts/usage.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/workbench.test.mjs']],
  ['memory-extraction-ui', ['tests/e2e/memory-extraction-smoke.mjs']],
  ['agent-ui', ['tests/e2e/agent-smoke.mjs']],
  ['memory-ui', ['tests/e2e/memory-smoke.mjs']],
  ['workbench-ui', ['tests/e2e/workbench-smoke.mjs']]
];
const stages = process.argv[3] === 'ui' ? allStages.filter(([name]) => ['lint', 'typecheck', 'build', 'memory-extraction-ui'].includes(name)) : allStages;
const checks = [];
for (const [stage, args] of stages) { const folder = resolve(evidence, stage); await mkdir(folder, { recursive: true }); const env = { ...process.env, EVERYONECODE_EVIDENCE_DIR: folder, EVERYONECODE_TEST_EVIDENCE_DIR: folder, EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, 'storage-tests') };
  const result = await run(process.execPath, args, { echo: false, env, timeout: stage.endsWith('-ui') ? 360000 : 240000 });
  await writeFile(resolve(evidence, stage + '.log'), result.output); checks.push({ name: stage, command: result.command, exitCode: result.exitCode, result: result.exitCode ? 'failed' : 'passed' });
  await writeFile(resolve(evidence, 'checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: checks.some(c => c.result === 'failed') ? 'failed' : checks.length === stages.length ? 'passed' : 'in_progress', checks }, null, 2));
  console.log(stage + ': ' + (result.exitCode ? 'failed' : 'passed')); if (result.exitCode) { process.exitCode = 1; break; }
}
if (!process.exitCode) { const external = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/T019/real-attempt-8/external.json'), 'utf8')); if (external.result !== 'passed') throw new Error('Real semantic acceptance is still incomplete'); }
