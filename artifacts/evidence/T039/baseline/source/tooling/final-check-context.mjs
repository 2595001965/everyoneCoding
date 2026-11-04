import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const dir = resolve(root, 'artifacts/evidence/T020', process.argv[2] ?? 'final'); await mkdir(dir, { recursive: true });
const steps = [
  ['lint', ['tooling/workspace.mjs', 'lint']],
  ['typecheck', ['tooling/workspace.mjs', 'typecheck']],
  ['build', ['tooling/workspace.mjs', 'build']],
  ['context-and-prerequisite-tests', ['--test', '--test-concurrency=1', 'tests/contracts/context.test.mjs', 'tests/runtime/context-agent.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/memory-extraction.test.mjs']],
  ['context-ui', ['tests/e2e/context-smoke.mjs']],
  ['agent-ui', ['tests/e2e/agent-smoke.mjs']],
  ['memory-extraction-ui', ['tests/e2e/memory-extraction-smoke.mjs']],
  ['workbench-ui', ['tests/e2e/workbench-smoke.mjs']],
  ['contracts-ui', ['tests/e2e/contracts-smoke.mjs']],
  ['engineering-ui', ['tests/e2e/engineering-smoke.mjs']]
];
const checks = [];
for (const [name, args] of steps.filter(([name]) => (!process.argv.includes('--core') || !name.endsWith('-ui')) && (!process.argv.includes('--affected') || !['workbench-ui', 'contracts-ui', 'engineering-ui'].includes(name)))) {
  const env = { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: dir, EVERYONECODE_EVIDENCE_DIR: resolve(dir, name), EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(dir, 'storage') };
  const r = await run(process.execPath, args, { echo: false, env, timeout: name.includes('tests') ? 600000 : name.endsWith('-ui') ? 360000 : 180000 });
  await writeFile(resolve(dir, name + '.log'), r.output); checks.push({ name, args, exitCode: r.exitCode, result: r.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + checks.at(-1).result);
  if (r.exitCode !== 0) { process.exitCode = 1; break; }
}
await writeFile(resolve(dir, 'checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), checks, result: process.exitCode ? 'failed' : 'passed', releaseReady: false }, null, 2));
if (!process.exitCode) {
  const artifacts = [];
  const walk = async folder => { for (const e of await readdir(folder, { withFileTypes: true })) { const p = resolve(folder, e.name); if (e.isDirectory()) await walk(p); else if (e.isFile()) artifacts.push({ path: relative(root, p).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(p)).digest('hex') }); } };
  for (const folder of ['packages/context/dist', 'packages/agent-runtime/dist', 'packages/memory/dist', 'packages/documents/dist', 'packages/storage/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/ui/dist', 'apps/desktop/dist', 'apps/platform-api/dist', 'apps/portal/dist', 'templates/web/dist', 'templates/backend/dist']) await walk(resolve(root, folder));
  await writeFile(resolve(dir, 'artifacts.json'), JSON.stringify({ recordedAt: new Date().toISOString(), artifacts }, null, 2));
}
