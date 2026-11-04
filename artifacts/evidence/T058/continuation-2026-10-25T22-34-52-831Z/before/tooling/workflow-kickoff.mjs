import { readdir, readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T035');
await mkdir(evidence, { recursive: true });
const backup = resolve(tmpdir(), 'EveryoneCode-T035', new Date().toISOString().replaceAll(':', '-'));
const files = [];
async function walk(folder) { for (const e of await readdir(folder, { withFileTypes: true })) { if (['node_modules', 'dist', '.git', '.dart_tool', 'build'].includes(e.name) || e.isSymbolicLink()) continue; const p = resolve(folder, e.name); if (e.isDirectory()) await walk(p); else { const path = relative(root, p).replaceAll('\\', '/'), bytes = await readFile(p); const dest = resolve(backup, path); await mkdir(dirname(dest), { recursive: true }); await copyFile(p, dest); files.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') }); } } }
for (const dir of ['apps/desktop/src', 'packages', 'docs/coding', 'docs/architecture', 'docs/engineering', 'tests', 'tooling']) await walk(resolve(root, dir));
for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) { await copyFile(resolve(root, path), resolve(backup, path)); files.push({ path, sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); }
const doc = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8')), byId = new Map(doc.tasks.map(t => [t.id, t]));
const eligible = doc.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = byId.get(id); return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady; })).map(t => ({ id: t.id, title: t.title, dependencies: t.dependencies }));
const reports = [];
for (const name of (await readdir('docs/coding/reports')).filter(n => /^T\d+\.md$/.test(n))) { const body = await readFile(resolve('docs/coding/reports', name), 'utf8'); reports.push({ name, sha256: createHash('sha256').update(body).digest('hex'), statusLines: body.split('\n').filter(l => /最终状态|contractReady：|继承|not_run|releaseReady/.test(l)) }); }
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, noGitMetadata: true, eligible, selected: 'T035', files, reports }, null, 2));
console.log(JSON.stringify({ backup, files: files.length, reports: reports.length, eligible }));
