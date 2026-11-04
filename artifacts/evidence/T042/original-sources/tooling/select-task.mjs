import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';

const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const eligible = index.tasks.filter(task => task.status === 'todo' && task.dependencies.every(id => {
  const dependency = index.tasks.find(item => item.id === id);
  return dependency?.status === 'done' || (task.dependencyPolicy !== 'all_done' && dependency?.status === 'implemented' && dependency.contractReady === true);
}));
const task = process.argv[2];
if (!eligible.some(item => item.id === task)) throw new Error('Selected task does not satisfy dependency policy');
const evidence = resolve(root, 'artifacts/evidence', task);
await mkdir(evidence, { recursive: true });
// Immutable kickoff snapshots: subsequent runs must not replace the starting point.
async function once(name, value) { await writeFile(resolve(evidence, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); }
const original = [];
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'artifacts', '.git', 'evidence'].includes(entry.name) || entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) original.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  }
}
await walk(root);
await once('original-files.json', original);
await once('original-tasks.json', index);
await once('selection.json', { recordedAt: new Date().toISOString(), selected: task, eligible: eligible.map(item => ({ id: item.id, dependencies: item.dependencies, dependencyPolicy: item.dependencyPolicy })),
  prerequisites: index.tasks.filter(item => eligible.find(candidate => candidate.id === task).dependencies.includes(item.id)).map(item => ({ id: item.id, status: item.status, contractReady: item.contractReady, report: item.report })),
  note: 'Eligibility is based on dependency edges; actual prerequisite code and evidence still require inspection.' });
console.log(JSON.stringify({ selected: task, eligible: eligible.map(item => item.id), originalFiles: original.length }));
