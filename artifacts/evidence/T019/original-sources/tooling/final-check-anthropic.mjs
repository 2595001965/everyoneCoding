import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T014');
const standard = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
if (standard.localResult !== 'passed') throw new Error('Standard task verification must pass before final checks');
const checks = [];
for (const [name, args, folder] of [
  ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']],
  ['anthropic-contract', ['--test', 'tests/contracts/anthropic.test.mjs'], 'final-anthropic-contract'], ['anthropic-ui', ['tests/e2e/anthropic-smoke.mjs'], 'final-anthropic-ui']
]) {
  const target = resolve(evidence, folder ?? 'final'); await mkdir(target, { recursive: true });
  const check = await run(process.execPath, args, { echo: false, timeout: 300000, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: target, EVERYONECODE_TEST_EVIDENCE_DIR: target } });
  await writeFile(resolve(evidence, 'final-' + name + '.log'), check.output); checks.push({ name, command: check.command, exitCode: check.exitCode }); console.log(name + ': ' + check.exitCode);
  if (check.exitCode !== 0) { await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ result: 'failed', checks }, null, 2)); process.exit(check.exitCode); }
}
const artifacts = []; const hash = value => createHash('sha256').update(value).digest('hex');
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
const folders = [...new Set(standard.artifacts.map(a => a.path.slice(0, a.path.indexOf('/dist/') + 5)).filter(p => p.endsWith('/dist')))];
for (const folder of [...folders, 'packages/runtime/native']) await walk(resolve(root, folder));
const differences = [];
for (const artifact of standard.artifacts) { try { if (hash(await readFile(resolve(root, artifact.path))) !== artifact.sha256) differences.push(artifact.path); } catch (e) { if (e.code !== 'ENOENT') throw e; differences.push(artifact.path); } }
if (differences.some(p => !p.startsWith('packages/providers/dist/anthropic/') && !p.startsWith('apps/desktop/dist/'))) throw new Error('Unrelated standard artifact changed');
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', checks, artifacts, standardArtifactDifferences: differences, provenance: 'Standard full suite and all regressions retained unchanged. Only final Anthropic cache/capacity corrections are rechecked here; no fabricated full-suite rerun.' }, null, 2));
