import { readdir, readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from '../process.mjs';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = resolve(root, 'artifacts/runtime/T044-baseline-' + stamp);
const files = [];
async function walk(path) {
  for (const d of await readdir(resolve(root, path), { withFileTypes: true })) {
    if (['node_modules', 'dist', 'build', '.git', '.dart_tool', 'ephemeral'].includes(d.name)) continue;
    const p = path + '/' + d.name;
    if (d.isDirectory()) await walk(p); else if (d.isFile()) files.push(p);
  }
}
for (const dir of ['apps', 'packages', 'tooling', 'tests', 'docs', 'templates', '.github']) await walk(dir);
files.push('package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'README.md', '.env.example', 'tsconfig.base.json', 'eslint.config.mjs');
const hashes = [];
for (const file of files.sort()) {
  const bytes = await readFile(resolve(root, file));
  const target = resolve(backup, file); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, file), target);
  hashes.push({ path: file, sha256: createHash('sha256').update(bytes).digest('hex') });
}
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json')));
const eligible = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => {
  const d = index.tasks.find(v => v.id === id);
  return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady;
})).map(t => t.id);
await mkdir(resolve(root, 'artifacts/evidence/T044'), { recursive: true });
await writeFile(resolve(root, 'artifacts/evidence/T044/kickoff.json'), JSON.stringify({ recordedAt: stamp, backup: relative(root, backup), selected: 'T044', eligible, files: hashes }, null, 2));
console.log(JSON.stringify({ backup, files: hashes.length, eligible }));
