import { readdir, readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const dir = resolve(root, 'artifacts/evidence/T042'); await mkdir(dir, { recursive: true });
const files = [];
async function walk(folder, copy = false) {
  for (const e of await readdir(folder, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', 'runtime'].includes(e.name) || folder === resolve(root, 'artifacts/evidence') && e.name === 'T042') continue;
    const path = resolve(folder, e.name); if (e.isDirectory()) await walk(path, copy);
    else { const name = relative(root, path).replaceAll('\\', '/'); files.push({ path: name, sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
      if (copy) { const target = resolve(dir, 'original-sources', name); await mkdir(dirname(target), { recursive: true }); await copyFile(path, target); }
    }
  }
}
for (const name of ['apps', 'packages', 'tests', 'tooling', 'docs']) await walk(resolve(root, name), true);
await walk(resolve(root, 'artifacts/evidence'));
for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) { const path = resolve(root, name); const target = resolve(dir, 'original-sources', name); await copyFile(path, target); files.push({ path: name, sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); }
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const candidates = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = index.tasks.find(t => t.id === id); return d.status === 'done' || !['T045','T066'].includes(t.id) && d.status === 'implemented' && d.contractReady; })).map(t => t.id);
await writeFile(resolve(dir, 'baseline.json'), JSON.stringify({ at: new Date().toISOString(), files, git: 'not a Git repository', candidates, selected: 'T042', dependencies: index.tasks.filter(t => ['T037','T041'].includes(t.id)) }, null, 2));
console.log(JSON.stringify({ protected: files.length, candidates, selected: 'T042' }));
