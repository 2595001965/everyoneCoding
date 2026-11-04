import { readdir, readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
const destination = resolve('C:/Users/hdl/EveryoneCode-T031/source-backups', stamp);
const files = [];
async function walk(path) { for (const e of await readdir(path, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', 'build', '.dart_tool'].includes(e.name)) continue; const p = resolve(path, e.name); if (e.isDirectory()) await walk(p); else files.push(p); } }
for (const folder of ['apps', 'packages', 'tests', 'tooling', 'docs', 'templates']) await walk(resolve(root, folder));
for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json']) files.push(resolve(root, name));
const hashes = [];
for (const file of files) { const path = relative(root, file), target = resolve(destination, path); await mkdir(resolve(target, '..'), { recursive: true }); await copyFile(file, target); hashes.push({ path, sha256: createHash('sha256').update(await readFile(file)).digest('hex') }); }
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8')), byId = new Map(index.tasks.map(t => [t.id, t]));
const eligible = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = byId.get(id); return d.status === 'done' || !['T045', 'T066'].includes(t.id) && d.status === 'implemented' && d.contractReady; })).map(t => t.id);
await mkdir(resolve(root, 'artifacts/evidence/T031'), { recursive: true });
await writeFile(resolve(root, 'artifacts/evidence/T031/kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), destination, hashes, selected: 'T031', eligible, note: 'No Git metadata; per-file backups preserve current user work. T030 Apple native acceptance is inherited, not passed.' }, null, 2));
console.log(JSON.stringify({ destination, files: files.length, eligible }));
