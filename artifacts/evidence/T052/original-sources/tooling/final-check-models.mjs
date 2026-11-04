import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T012'); await mkdir(evidence, { recursive: true });
const checks = [];
for (const [name, command] of [['final-lint', ['tooling/workspace.mjs', 'lint']], ['final-typecheck', ['tooling/workspace.mjs', 'typecheck']], ['final-providers-tests', ['--test', '--test-concurrency=1', 'tests/contracts/providers.test.mjs', 'tests/runtime/provider-diagnostics.test.mjs', 'tests/runtime/provider-secret-fault.test.mjs']]]) {
  const result = await run(process.execPath, command, { echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: evidence }, timeout: 180000 }); await writeFile(resolve(evidence, name + '.log'), result.output);
  checks.push({ name, command: result.command, exitCode: result.exitCode }); console.log(name + ': ' + result.exitCode); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = [];
async function hashTree(directory) { for (const entry of await readdir(directory, { withFileTypes: true })) { const path = resolve(directory, entry.name); if (entry.isDirectory()) await hashTree(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
if (!process.exitCode) for (const directory of ['packages/contracts/dist', 'packages/domain/dist', 'packages/providers/dist', 'packages/secrets/dist', 'packages/storage/dist', 'packages/ui/dist', 'apps/desktop/dist']) await hashTree(resolve(root, directory));
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, artifacts, note: 'Final static checks and changed provider/fault tests run after aggregate build; broad test provenance remains in verification.json.' }, null, 2));
