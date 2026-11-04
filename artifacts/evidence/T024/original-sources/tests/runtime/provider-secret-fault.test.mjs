import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from '../../tooling/process.mjs';
test('real Electron/Windows encrypted credentials survive committed-but-lost response; stale/foreign/corrupt/write-failure and early cancel fail safely', async () => {
  const require = createRequire(import.meta.url); const electron = require('electron'); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T012-secret-fault-'));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; const native = await run(electron, ['tests/fixtures/provider-secret-fault', directory], { env, echo: false, timeout: 45000 });
  const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/providers'); await mkdir(evidence, { recursive: true }); await writeFile(resolve(evidence, 'secret-fault-native.log'), native.output);
  assert.equal(native.exitCode, 0, native.output); const result = JSON.parse(await readFile(resolve(directory, 'result.json'), 'utf8'));
  await writeFile(resolve(evidence, 'secret-fault.json'), JSON.stringify({ ...result, directory, nativeExitCode: native.exitCode }, null, 2)); assert.equal(native.exitCode, 0, native.output); assert.equal(result.result, 'passed');
});
