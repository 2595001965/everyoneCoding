import { readdir, readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T063'); await mkdir(evidence, { recursive: true });
const backup = resolve(tmpdir(), 'everyonecode-T063-' + Date.now()), files = [];
async function walk(path) {
  for (const e of await readdir(resolve(root, path), { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build'].includes(e.name)) continue;
    const p = join(path, e.name);
    if (e.isDirectory()) await walk(p);
    else if (e.isFile()) { const bytes = await readFile(resolve(root, p)), dest = resolve(backup, p); await mkdir(dirname(dest), { recursive: true }); await copyFile(resolve(root, p), dest); files.push({ path: p.replaceAll('\\', '/'), sha256: createHash('sha256').update(bytes).digest('hex') }); }
  }
}
for (const path of ['apps', 'packages', 'tests', 'tooling', 'docs']) await walk(path);
for (const p of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) { await copyFile(resolve(root, p), resolve(backup, p)); files.push({ path: p, sha256: createHash('sha256').update(await readFile(resolve(root, p))).digest('hex') }); }
const reports = [];
for (const e of await readdir(resolve(root, 'docs/coding/reports'))) {
  const bytes = await readFile(resolve(root, 'docs/coding/reports', e)), text = bytes.toString('utf8');
  reports.push({ path: 'docs/coding/reports/' + e, sha256: createHash('sha256').update(bytes).digest('hex'), conclusions: text.split('\n').filter(x => /最终状态|验收结论|not_run|contractReady|未完成|继承/.test(x)) });
}
const tasks = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'))), byId = new Map(tasks.tasks.map(t => [t.id, t]));
const frontier = tasks.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => byId.get(id).status === 'done' || t.dependencyPolicy !== 'all_done' && byId.get(id).status === 'implemented' && byId.get(id).contractReady)).map(t => t.id);
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ at: new Date().toISOString(), root, backup, files, frontier, selected: 'T063', gitMetadataPresent: false }, null, 2));
await writeFile(resolve(evidence, 'reports-audit.json'), JSON.stringify(reports, null, 2));
console.log(JSON.stringify({ backup, files: files.length, reports: reports.length, frontier }));

