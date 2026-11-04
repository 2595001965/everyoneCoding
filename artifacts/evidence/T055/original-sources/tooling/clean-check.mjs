import { mkdir, readdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { root, run, pnpmCommand } from './process.mjs';

const destination = resolve(tmpdir(), 'everyonecode-T001-clean-' + Date.now());
if (!destination.startsWith(resolve(tmpdir()) + '\\') && !destination.startsWith(resolve(tmpdir()) + '/')) throw new Error('Invalid isolated copy target');
await mkdir(destination, { recursive: true });
const manifest = [];
async function copy(path) {
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries) {
    if (['node_modules', 'dist', 'build', '.dart_tool', 'artifacts', '.env'].includes(entry.name)) continue;
    if (entry.name.startsWith('.env.') && entry.name !== '.env.example') continue;
    const source = resolve(path, entry.name);
    if (entry.isDirectory()) await copy(source);
    else await file(source);
  }
}
async function file(source) {
  const path = relative(root, source); const target = resolve(destination, path);
  await mkdir(dirname(target), { recursive: true }); await copyFile(source, target);
  manifest.push({ path: path.replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(target)).digest('hex') });
}
for (const folder of ['apps', 'packages', 'templates', 'tooling', 'tests', 'docs', '.github']) await copy(resolve(root, folder));
for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'eslint.config.mjs', '.npmrc', '.env.example', '.gitignore', 'README.md']) await file(resolve(root, name));
const evidence = resolve(root, 'artifacts/evidence/T001'); await mkdir(evidence, { recursive: true });
const [pm, ...prefix] = pnpmCommand(); const results = [];
const env = { ...process.env, NODE_USE_ENV_PROXY: '1' }; delete env.ELECTRON_RUN_AS_NODE;
for (const [name, command, args] of [['install', pm, [...prefix, 'install', '--frozen-lockfile', '--reporter=append-only']], ['verify', process.execPath, ['tooling/verify-task.mjs', 'T001']]]) {
  const result = await run(command, args, { cwd: destination, env, timeout: 300000 });
  await writeFile(resolve(evidence, 'clean-' + name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' });
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
await writeFile(resolve(evidence, 'clean-check.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', method: 'source-only isolated copy; no node_modules or build products; original directory is not a Git repository', destination, copiedFiles: manifest, results }, null, 2) + '\n');
console.log(`Clean source copy: ${process.exitCode ? 'failed' : 'passed'}; evidence artifacts/evidence/T001/clean-check.json`);
