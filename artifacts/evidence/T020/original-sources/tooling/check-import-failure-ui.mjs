import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T025'); const results = [];
for (const stage of ['lint', 'typecheck', 'build', 'source-import-smoke']) {
  const command = stage === 'source-import-smoke' ? ['tests/e2e/source-import-smoke.mjs'] : ['tooling/workspace.mjs', stage];
  const result = await run(process.execPath, command, { echo: false, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: evidence }, timeout: 180000 }); const log = 'failure-path-' + stage + '.log'; await writeFile(resolve(evidence, log), result.output); results.push({ name: stage, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log }); console.log(stage + ': ' + results.at(-1).result); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
await writeFile(resolve(evidence, 'failure-path-verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', results }, null, 2));
