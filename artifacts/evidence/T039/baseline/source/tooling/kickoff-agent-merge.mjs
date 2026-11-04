import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), task = 'T051', evidence = resolve(root, 'artifacts/evidence', task);
const backup = resolve('C:/Users/hdl/AppData/Local/Temp/opencode', task + '-' + Date.now());
await mkdir(evidence, { recursive: true }); await mkdir(backup, { recursive: true });
const files = [], reports = [];
async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) { if (e.isSymbolicLink() || ['node_modules', 'dist', '.git', '.dart_tool', 'build'].includes(e.name)) continue; const p = resolve(dir, e.name); if (e.isDirectory()) await walk(p); else if (e.isFile()) files.push(p); } }
for (const d of ['apps/desktop/src', 'packages', 'docs/coding', 'docs/architecture', 'tests', 'tooling']) await walk(resolve(root, d));
for (const p of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'apps/desktop/package.json']) files.push(resolve(root, p));
const originals = [];
for (const p of [...new Set(files)]) { const path = relative(root, p).replaceAll('\\', '/'), bytes = await readFile(p); const entry = { path, sha256: createHash('sha256').update(bytes).digest('hex') }; originals.push(entry); await mkdir(resolve(backup, path, '..'), { recursive: true }); await copyFile(p, resolve(backup, path)); if (/docs\/coding\/reports\/T\d+\.md$/.test(path)) reports.push({ ...entry, conclusions: bytes.toString('utf8').split('\n').filter(l => /最终状态|最终结论|继承|not_run|尚未/.test(l)) }); }
const index = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8'));
const eligible = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const p = index.tasks.find(p => p.id === id); return ['T045', 'T066'].includes(t.id) ? p.status === 'done' : p.status === 'done' || p.status === 'implemented' && p.contractReady; })).map(t => t.id);
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ task, recordedAt: new Date().toISOString(), backup, eligible, originals, tasks: index }, null, 2));
await writeFile(resolve(evidence, 'reports-audit.json'), JSON.stringify(reports, null, 2));
console.log(JSON.stringify({ backup, files: originals.length, reports: reports.length, eligible }));
