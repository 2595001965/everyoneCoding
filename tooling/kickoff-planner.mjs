import { mkdir, mkdtemp, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T036'); await mkdir(evidence, { recursive: true });
const backup = await mkdtemp(resolve(process.env.LOCALAPPDATA, 'Temp/opencode/T036-'));
const files = [], reports = [], previous = [];
async function walk(path, copy, output) {
  for (const e of await readdir(path, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build'].includes(e.name) || e.isSymbolicLink()) continue;
    const p = resolve(path, e.name); if (e.isDirectory()) await walk(p, copy, output);
    else if (e.isFile()) { const bytes = await readFile(p), name = relative(root, p).replaceAll('\\', '/'); output.push({ path: name, sha256: createHash('sha256').update(bytes).digest('hex') }); if (copy) { const target = resolve(backup, name); await mkdir(dirname(target), { recursive: true }); await copyFile(p, target); } }
  }
}
for (const d of ['apps', 'packages', 'docs', 'tests', 'tooling']) await walk(resolve(root, d), true, files);
for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'README.md', 'tsconfig.base.json']) { const p = resolve(root, name); await copyFile(p, resolve(backup, name)); files.push({ path: name, sha256: createHash('sha256').update(await readFile(p)).digest('hex') }); }
for (const e of await readdir(resolve(root, 'artifacts/evidence'), { withFileTypes: true })) if (e.isDirectory() && e.name !== 'T036') await walk(resolve(root, 'artifacts/evidence', e.name), false, previous);
for (const e of await readdir(resolve(root, 'docs/coding/reports'))) if (/^T\d{3}\.md$/.test(e)) { const body = await readFile(resolve(root, 'docs/coding/reports', e), 'utf8'); reports.push({ path: 'docs/coding/reports/' + e, sha256: createHash('sha256').update(body).digest('hex'), conclusions: body.split('\n').filter(l => /最终状态|继承|not_run|必须继续|未通过/.test(l)) }); }
const data = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const eligible = data.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = data.tasks.find(x => x.id === id); return d.status === 'done' || !['T045', 'T066'].includes(t.id) && d.status === 'implemented' && d.contractReady; })).map(t => t.id);
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T036', backup, files, eligible, protectedScope: 'Selected source/docs/manifests only; excludes secrets and unrelated root files', tasks: data }, null, 2));
await writeFile(resolve(evidence, 'reports-audit.json'), JSON.stringify(reports, null, 2)); await writeFile(resolve(evidence, 'predecessors.json'), JSON.stringify(previous, null, 2));
console.log(JSON.stringify({ backup, files: files.length, reports: reports.length, priorEvidence: previous.length, eligible }));
