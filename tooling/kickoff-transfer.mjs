import { readdir, readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), stamp = new Date().toISOString().replaceAll(':', '-');
const backup = resolve(process.env.TEMP, 'EveryoneCode-T043', stamp), evidence = resolve(root, 'artifacts/evidence/T043');
await mkdir(evidence, { recursive: true }); const files = [];
async function walk(path, copy) { for (const entry of await readdir(resolve(root, path), { withFileTypes: true })) {
  if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'runtime'].includes(entry.name) || entry.isSymbolicLink()) continue;
  const name = path ? path + '/' + entry.name : entry.name;
  if (entry.isDirectory()) await walk(name, copy);
  else { const bytes = await readFile(resolve(root, name)); files.push({ path: name, hash: createHash('sha256').update(bytes).digest('hex') });
    if (copy) { const target = resolve(backup, name); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, name), target); } }
} }
for (const path of ['apps', 'packages', 'tooling', 'tests', 'docs', 'templates']) await walk(path, true);
for (const path of ['package.json', 'pnpm-lock.yaml']) { const bytes = await readFile(path); files.push({ path, hash: createHash('sha256').update(bytes).digest('hex') }); await copyFile(path, resolve(backup, path)); }
const index = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8'));
const frontier = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = index.tasks.find(x => x.id === id); return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady; })).map(t => t.id);
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ at: new Date().toISOString(), backup, frontier, selected: 'T043', tasks: index, files }, null, 2));
console.log(JSON.stringify({ backup, files: files.length, frontier }));
