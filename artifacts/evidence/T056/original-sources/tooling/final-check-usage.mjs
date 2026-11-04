import { mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T015'); await mkdir(evidence, { recursive: true }); const checks = [];
const standard = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const item of standard.artifacts) { try { if (hash(await readFile(resolve(root, item.path))) === item.sha256) { const target = resolve(evidence, 'standard-built-artifacts', item.path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, item.path), target); } } catch (error) { if (error.code !== 'ENOENT') throw error; } }
// The standard run exercised all 127 backend tests. A final visible-throughput
// correction affects only usage metrics and its UI; rerun their actual consumers.
for (const [name, args] of [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']], ['usage-contract', ['--test', 'tests/contracts/usage.test.mjs']], ['usage-ui', ['tests/e2e/usage-smoke.mjs']]]) {
  const result = await run(process.execPath, args, { echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, 'final-usage-contract'), EVERYONECODE_EVIDENCE_DIR: resolve(evidence, 'final-usage-ui') }, timeout: 180000 });
  await writeFile(resolve(evidence, 'final-' + name + '.log'), result.output); checks.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' }); console.log(name + ': ' + (result.exitCode === 0 ? 'passed' : 'failed')); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = []; async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
for (const folder of ['packages/usage/dist', 'packages/providers/dist', 'packages/contracts/dist', 'apps/desktop/dist']) await walk(resolve(root, folder));
const standardArtifactDifferences = [];
for (const item of standard.artifacts) { let current; try { current = hash(await readFile(resolve(root, item.path))); } catch (error) { if (error.code !== 'ENOENT') throw error; } if (current !== item.sha256) standardArtifactDifferences.push({ path: item.path, standard: item.sha256, current: current ?? null }); }
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, artifacts, standardArtifactDifferences, note: 'Full 127-test standard result is retained separately; final rebuild and relevant checks cover visible-rate correction and non-echoing file errors. Changed intermediate artifacts are explicitly listed.' }, null, 2));
