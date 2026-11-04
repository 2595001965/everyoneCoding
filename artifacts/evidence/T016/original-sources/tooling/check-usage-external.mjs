import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T015'); const results = [];
for (const name of ['openai', 'anthropic']) {
  const result = await run(process.execPath, ['tooling/verify-' + name + '-external.mjs', '--strict'], { echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence }, timeout: 1200000 });
  await writeFile(resolve(evidence, name + '-external-strict-corrected.log'), result.output);
  const endpoint = JSON.parse(await readFile(resolve(evidence, name + '-external.json'), 'utf8')); results.push({ name, command: result.command, exitCode: result.exitCode, result: endpoint.result, endpoints: endpoint.results });
  // The current environment has no external credentials; a not_run result must
  // reject strict acceptance. Never encode it as a successful model check.
  if (endpoint.results.some(item => item.result === 'not_run')) assert.equal(result.exitCode, 2);
}
await writeFile(resolve(evidence, 'external-strict-results.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: results.every(item => item.result === 'passed') ? 'passed' : 'incomplete', results, releaseReady: false }, null, 2)); console.log(JSON.stringify(results.map(result => ({ name: result.name, exitCode: result.exitCode, result: result.result }))));
