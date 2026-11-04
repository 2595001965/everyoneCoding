import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';
const require = createRequire(import.meta.url), tsc = require.resolve('typescript/bin/tsc'), dir = resolve(root, 'artifacts/evidence/T020', process.argv[2] ?? 'core-final'); await mkdir(dir, { recursive: true });
const checks = [];
const steps = [['context-compile', [tsc, '-p', 'packages/context/tsconfig.json']], ['agent-compile', [tsc, '-p', 'packages/agent-runtime/tsconfig.json']], ['tests', ['--test', '--test-concurrency=1', 'tests/contracts/context.test.mjs', 'tests/runtime/context-agent.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/memory-extraction.test.mjs']]];
for (const [name, args] of steps) {
  const r = await run(process.execPath, args, { echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: dir }, timeout: 600000 }); await writeFile(resolve(dir, name + '.log'), r.output); checks.push({ name, exitCode: r.exitCode, result: r.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + checks.at(-1).result); if (r.exitCode !== 0) { process.exitCode = 1; break; }
}
await writeFile(resolve(dir, 'checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), checks }, null, 2));
