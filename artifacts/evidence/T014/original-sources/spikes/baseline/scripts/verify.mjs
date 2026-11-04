import { spawn } from 'node:child_process';
import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

await mkdir('evidence', { recursive: true });
const steps = [
  ['lint', 'node_modules/eslint/bin/eslint.js', ['src', 'vite.config.ts']],
  ['typecheck-web', 'node_modules/typescript/bin/tsc', ['-p', 'tsconfig.json', '--noEmit']],
  ['typecheck-node', 'node_modules/typescript/bin/tsc', ['-p', 'tsconfig.node.json', '--noEmit']],
  ['compile-node', 'node_modules/typescript/bin/tsc', ['-p', 'tsconfig.node.json']],
  ['build-web', 'node_modules/vite/bin/vite.js', ['build']],
  ['backend', null, ['--test', 'test/backend.test.mjs', 'test/compiler.test.mjs']],
  ['web-runtime', 'scripts/web-smoke.mjs', []],
  ['desktop', 'scripts/desktop-smoke.mjs', []],
  ['postgres', 'scripts/postgres.mjs', []]
];
const results = [];
for (const [name, script, args] of steps) {
  const argv = script ? [script, ...args] : args;
  const result = await new Promise(resolveResult => {
    const child = spawn(process.execPath, argv, { cwd: process.cwd(), shell: false, windowsHide: true });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', error => { output += String(error); });
    child.on('close', code => resolveResult({ name, command: [process.execPath, ...argv], exitCode: code, result: code === 0 ? 'passed' : 'failed', output }));
  });
  await writeFile(`evidence/${name}.log`, result.output);
  if (name === 'postgres' && result.exitCode === 0) result.result = JSON.parse(await readFile('evidence/postgres.json', 'utf8')).result;
  if (name === 'web-runtime' && result.exitCode === 0) result.result = JSON.parse(await readFile('evidence/web.json', 'utf8')).result;
  const { output, ...summary } = result;
  results.push(summary);
  console.log(name + ': ' + result.result);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = [];
async function hashTree(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const file = path + '/' + entry.name;
    if (entry.isDirectory()) await hashTree(file);
    else artifacts.push({ path: file, sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
  }
}
try { await hashTree('dist'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
await writeFile('evidence/verification.json', JSON.stringify({ recordedAt: new Date().toISOString(), platform: process.platform, arch: process.arch, node: process.version, cwd: resolve('.'), results, artifacts }, null, 2) + '\n');
