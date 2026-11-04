import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, pnpmCommand, start, stop } from '../../tooling/process.mjs';
import { createServer } from '../../apps/platform-api/dist/server.js';

const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T001')); await mkdir(evidence, { recursive: true });
const [pm, ...prefix] = pnpmCommand(); const results = [];
async function check(target, envExtra, ready, expectFailure = false) {
  const env = { ...process.env, ...envExtra }; delete env.ELECTRON_RUN_AS_NODE;
  const command = [...prefix, 'run', 'dev:' + target];
  const child = start(pm, command, { env });
  let output = ''; let exited = false; let exitCode;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  child.once('error', () => { exited = true; exitCode = 1; });
  child.once('exit', code => { exited = true; exitCode = code; });
  // A cold 60+ package compile precedes startup; readiness still requires the
  // real desktop or HTTP services, never merely successful compilation.
  const deadline = Date.now() + 900000;
  try {
    while (Date.now() < deadline && !exited) {
      if (!expectFailure && await ready(output)) break;
      await new Promise(accept => setTimeout(accept, 150));
    }
    if (expectFailure) assert.ok(exited && exitCode !== 0, 'occupied port must produce a nonzero exit');
    else { assert.ok(!exited, 'development command exited before readiness'); assert.ok(await ready(output), 'development readiness timed out'); }
    results.push({ name: expectFailure ? 'dev-platform-occupied-port' : 'dev:' + target, command: [pm, ...command], result: 'passed', exitCode: expectFailure ? exitCode : null, stoppedAfterReadiness: !expectFailure });
  } finally { await stop(child); await writeFile(resolve(evidence, (expectFailure ? 'dev-platform-failure' : 'dev-' + target) + '.log'), output); }
}
const heldApi = createServer();
try {
  await check('desktop', { EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(root, 'artifacts/runtime/T001-dev-electron') }, output => output.includes('EveryoneCode desktop ready'));
  const apiAddress = await heldApi.listen({ host: '127.0.0.1', port: 0 });
  const occupiedPort = new URL(apiAddress).port;
  await check('platform', { PLATFORM_PORT: occupiedPort, PORTAL_PORT: '5188' }, async () => false, true);
  await heldApi.close();
  await check('platform', { PLATFORM_PORT: occupiedPort, PORTAL_PORT: '5188' }, async output => {
    if (!output.includes('Platform API listening')) return false;
    try {
      assert.equal((await fetch(apiAddress + '/health/live', { signal: AbortSignal.timeout(1000) })).status, 200);
      const html = await (await fetch('http://127.0.0.1:5188', { signal: AbortSignal.timeout(1000) })).text();
      return html.includes('EveryoneCode 平台');
    } catch { return false; }
  });
} catch (error) { results.push({ name: 'dev-smoke', result: 'failed', reason: String(error) }); process.exitCode = 1; console.error(error); }
finally { await heldApi.close(); }
await writeFile(resolve(evidence, 'dev-commands.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', results }, null, 2) + '\n');
console.log('Development entrypoints: ' + (process.exitCode ? 'failed' : 'passed'));
