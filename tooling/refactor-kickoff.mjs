import { readdir, readFile, writeFile, mkdir, mkdtemp, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T046');
await mkdir(evidence, { recursive: true });
const backup = await mkdtemp(resolve(tmpdir(), 'EveryoneCode-T046-')), files = [];
async function walk(folder) {
  for (const e of await readdir(folder, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.dart_tool', '.git', 'artifacts', 'sites', 'spikes'].includes(e.name) || e.name === '.env') continue;
    const p = resolve(folder, e.name); if (e.isDirectory()) await walk(p);
    else if (e.isFile()) { const path = relative(root, p).replaceAll('\\', '/'), bytes = await readFile(p); files.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') }); await mkdir(dirname(resolve(backup, path)), { recursive: true }); await copyFile(p, resolve(backup, path)); }
  }
}
await walk(root);
const graph = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8')), byId = new Map(graph.tasks.map(t => [t.id, t]));
const candidates = graph.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = byId.get(id); return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady; })).map(t => t.id);
const reports = [];
for (const f of files.filter(f => /^docs\/coding\/reports\/T\d+\.md$/.test(f.path))) { const body = await readFile(f.path, 'utf8'); reports.push({ ...f, findings: body.split('\n').filter(l => /最终状态|contractReady|未通过|not_run|incomplete|待验/.test(l)) }); }
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, files, candidates, selected: 'T046', graph, reports }, null, 2));
console.log(JSON.stringify({ backup, files: files.length, candidates, reports: reports.length }));
