import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T021');
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed'); assert.equal(verification.results.length, 9); assert.ok(verification.results.every(result => result.result === 'passed' && result.exitCode === 0));
const results = [];
for (const stage of ['lint', 'typecheck']) {
  const result = await run(process.execPath, ['tooling/workspace.mjs', stage], { echo: false });
  await writeFile(resolve(evidence, 'final-' + stage + '.log'), result.output);
  results.push({ name: stage, result: result.exitCode === 0 ? 'passed' : 'failed', command: result.command, exitCode: result.exitCode, log: 'final-' + stage + '.log' });
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const sourceHashes = [];
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'artifacts', '.git'].includes(entry.name) || entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile() && !path.endsWith('tasks.json') && !path.includes(resolve(root, 'docs/coding/reports'))) sourceHashes.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  }
}
if (!process.exitCode) {
  // Typecheck emits shared declarations; they must still match the compiled artifacts exercised by the aggregate.
  for (const artifact of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, artifact.path))).digest('hex'), artifact.sha256);
  await walk(root);
}
await writeFile(resolve(evidence, 'final-source-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', results, sourceHashes, artifactHashesChecked: process.exitCode ? 0 : verification.artifacts.length }, null, 2) + '\n');
console.log('Final design source lint/typecheck and compiled artifact consistency: ' + (process.exitCode ? 'failed' : 'passed'));
