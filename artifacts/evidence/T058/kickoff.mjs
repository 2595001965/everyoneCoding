import { readdir, readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
const root = process.cwd(), out = resolve(root, 'artifacts/evidence/T058');
const backup = resolve(tmpdir(), 'EveryoneCode-T058', new Date().toISOString().replaceAll(':', '-'));
const hash = b => createHash('sha256').update(b).digest('hex');
const files = [], evidence = [];
async function walk(path, target, save = false) {
  for (const d of await readdir(path, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build'].includes(d.name) || d.isSymbolicLink()) continue;
    const full = resolve(path, d.name), name = relative(root, full).replaceAll('\\', '/');
    if (d.isDirectory()) await walk(full, target, save);
    else if (d.isFile()) { target.push({ path: name, sha256: hash(await readFile(full)) }); if (save) { const to = resolve(backup, name); await mkdir(dirname(to), { recursive: true }); await copyFile(full, to); } }
  }
}
await mkdir(out, { recursive: true });
for (const p of ['apps', 'packages', 'docs', 'tooling', 'tests']) await walk(resolve(root, p), files, true);
for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'README.md']) { const bytes = await readFile(name); files.push({ path: name, sha256: hash(bytes) }); await writeFile(resolve(backup, name), bytes); }
for (const d of await readdir(resolve(root, 'artifacts/evidence'), { withFileTypes: true })) if (d.isDirectory() && d.name !== 'T058') await walk(resolve(root, 'artifacts/evidence', d.name), evidence);
const data = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8'));
const ready = t => t.dependencies.every(id => { const d = data.tasks.find(t => t.id === id); return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady; });
const reports = [];
for (const d of await readdir('docs/coding/reports')) if (/^T\d+\.md$/.test(d)) { const body = await readFile(resolve('docs/coding/reports', d), 'utf8'); reports.push({ path: d, sha256: hash(body), lines: body.split('\n').length, conclusions: body.split('\n').filter(s => /最终状态|当前状态|最终结论|验收结论|contractReady|not_run|未通过|未完成项/.test(s)) }); }
await writeFile(resolve(out, 'kickoff.json'), JSON.stringify({ at: new Date().toISOString(), task: 'T058', backup, gitMetadata: false, tasks: data, frontier: data.tasks.filter(t => t.status === 'todo' && ready(t)).map(t => t.id), files, reports }, null, 2));
await writeFile(resolve(out, 'predecessors.json'), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ backup, files: files.length, evidence: evidence.length, reports: reports.length, frontier: data.tasks.filter(t => t.status === 'todo' && ready(t)).map(t => t.id) }));
