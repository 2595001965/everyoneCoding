import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T017'); const results = [];
for (const stage of ['lint', 'typecheck']) {
  const result = await run(process.execPath, ['tooling/workspace.mjs', stage], { echo: false });
  await writeFile(resolve(evidence, 'final-' + stage + '.log'), result.output); results.push({ name: stage, command: result.command, exitCode: result.exitCode });
  if (result.exitCode !== 0) process.exitCode = 1;
}
const sourceHashes = [];
async function walk(path) { for (const entry of await readdir(resolve(root, path), { withFileTypes: true })) {
  if (['node_modules', 'dist'].includes(entry.name)) continue; const file = path + '/' + entry.name;
  if (entry.isDirectory()) await walk(file); else sourceHashes.push({ path: file, sha256: createHash('sha256').update(await readFile(resolve(root, file))).digest('hex') });
} }
for (const path of ['packages/documents', 'apps/desktop/src/renderer/features/documents']) await walk(path);
for (const path of ['packages/contracts/src/models.ts', 'packages/domain/src/index.ts', 'packages/storage/src/index.ts', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/storage-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'packages/ui/src/workbench.tsx', 'packages/ui/src/workbench-protocol.ts', 'packages/ui/src/style.css', 'tests/contracts/documents.test.mjs', 'tests/e2e/documents-smoke.mjs']) sourceHashes.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
for (const artifact of verification.artifacts) if (createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex') !== artifact.sha256) throw new Error('Final type compilation differs from the verified artifact: ' + artifact.path);
await writeFile(resolve(evidence, 'final-source-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', results, sourceHashes, artifactHashesChecked: verification.artifacts.length }, null, 2) + '\n');
console.log('Final document source and compiled artifacts checked.');
