import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T037');
await mkdir(evidence, { recursive: true });
const files = [];
async function scan(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', 'runtime', 'original-sources'].includes(entry.name) || entry.isSymbolicLink()) continue;
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) await scan(path);
    else files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  }
}
for (const folder of ['apps', 'packages', 'templates', 'tooling', 'tests', 'docs', 'artifacts/evidence']) await scan(resolve(root, folder));
for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'README.md']) files.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') });
await writeFile(resolve(evidence, 'original-files.json'), JSON.stringify(files, null, 2));
await writeFile(resolve(evidence, 'original-tasks.json'), await readFile(resolve(root, 'docs/coding/tasks.json')));
for (const file of files.filter(f => !f.path.startsWith('artifacts/'))) { const output = resolve(evidence, 'original-sources', file.path); await mkdir(resolve(output, '..'), { recursive: true }); await writeFile(output, await readFile(resolve(root, file.path))); }
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const candidates = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = index.tasks.find(t => t.id === id); return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady; })).map(t => t.id);
await writeFile(resolve(evidence, 'selection.json'), JSON.stringify({ candidates, selected: 'T037', reason: 'All five direct prerequisites done; shared recoverable application unlocks conflict resolution, implementation and export.', dependencies: index.tasks.filter(t => ['T003', 'T004', 'T017', 'T018', 'T021'].includes(t.id)).map(t => ({ id: t.id, status: t.status, contractReady: t.contractReady, report: t.report })), git: 'not a Git repository', agents: 'none' }, null, 2));
console.log(`Preserved ${files.length} hashes and source copies; selected T037 from ${candidates.join(', ')}.`);
