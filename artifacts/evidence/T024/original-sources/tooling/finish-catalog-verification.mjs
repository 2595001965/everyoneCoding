import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T052'), results = [];
const steps = [ ['final-lint', ['tooling/workspace.mjs', 'lint']], ['final-catalog-compile', ['node_modules/typescript/bin/tsc', '-p', 'packages/remote-catalog/tsconfig.json']],
  ['final-catalog-tests', ['--test', '--test-concurrency=1', 'tests/integration/catalog.test.mjs', 'tests/runtime/agent-catalog.test.mjs']], ['final-catalog-smoke', ['tests/e2e/catalog-smoke.mjs']] ];
for (const [name, command] of steps) {
  const env = { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, 'final-contracts'), EVERYONECODE_EVIDENCE_DIR: resolve(evidence, 'final-ui') };
  await mkdir(env.EVERYONECODE_TEST_EVIDENCE_DIR, { recursive: true });
  const result = await run(process.execPath, command, { echo: false, env, timeout: 600000 }); await writeFile(resolve(evidence, name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + results.at(-1).result);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = [], hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
if (!process.exitCode) for (const folder of ['packages/contracts/dist', 'packages/providers/dist', 'packages/remote-catalog/dist', 'packages/storage/dist', 'packages/agent-runtime/dist', 'apps/platform-api/dist', 'apps/desktop/dist', 'apps/portal/dist']) await walk(resolve(root, folder));
const standard = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
const standardArtifactChanges = standard.artifacts.filter(old => artifacts.some(item => item.path === old.path && item.sha256 !== old.sha256)).map(item => item.path);
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), localResult: process.exitCode ? 'failed' : 'passed', results, artifacts, standardArtifactChanges, releaseReady: false }, null, 2) + '\n');
