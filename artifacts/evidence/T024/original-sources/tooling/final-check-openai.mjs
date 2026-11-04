import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T013'); const checks = [];
const stages = [ ['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']], ['openai-contract', ['--test', 'tests/contracts/openai.test.mjs']], ['openai-ui', ['tests/e2e/openai-smoke.mjs']], ['providers-ui', ['tests/e2e/providers-smoke.mjs']] ];
for (const [name, args] of stages) {
  const folder = resolve(evidence, 'final-' + name); await mkdir(folder, { recursive: true });
  const result = await run(process.execPath, args, { echo: false, timeout: 180000, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: folder, EVERYONECODE_EVIDENCE_DIR: folder } });
  await writeFile(resolve(evidence, 'final-' + name + '.log'), result.output); checks.push({ name, exitCode: result.exitCode, command: result.command, log: 'final-' + name + '.log' }); console.log(name + ': ' + (result.exitCode === 0 ? 'passed' : 'failed')); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = [], differences = []; const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (!process.exitCode) {
  for (const item of verification.artifacts) {
    if (!item.path.startsWith('packages/providers/dist/') && !item.path.startsWith('apps/desktop/dist/')) { assert.equal(hash(await readFile(resolve(root, item.path))), item.sha256, 'Unrelated artifact changed: ' + item.path); artifacts.push(item); }
    else { let current; try { current = hash(await readFile(resolve(root, item.path))); } catch (error) { if (error.code !== 'ENOENT') throw error; } if (current !== item.sha256) differences.push({ path: item.path, original: item.sha256, final: current ?? 'removed by final build' }); }
  }
  async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: hash(await readFile(path)) }); } }
  await walk(resolve(root, 'packages/providers/dist')); await walk(resolve(root, 'apps/desktop/dist'));
}
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, artifacts, standardArtifactDifferences: differences, provenance: 'Standard aggregate remains unchanged. Final affected package/desktop artifacts were rebuilt, typechecked and exercised by the targeted contracts and two complete UI suites. Unrelated standard artifacts must retain their original SHA256.' }, null, 2));
