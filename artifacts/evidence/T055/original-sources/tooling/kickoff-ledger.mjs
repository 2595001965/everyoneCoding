import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T054');
await mkdir(evidence, { recursive: true });
const files = [];
async function scan(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', 'artifacts', 'spikes'].includes(e.name)) continue;
    const path = resolve(dir, e.name);
    if (e.isDirectory()) await scan(path);
    else { const name = relative(root, path).replaceAll('\\', '/'); const bytes = await readFile(path); files.push({ path: name, sha256: createHash('sha256').update(bytes).digest('hex') }); const dest = resolve(evidence, 'original-sources', name); await mkdir(resolve(dest, '..'), { recursive: true }); await copyFile(path, dest); }
  }
}
await scan(root);
await writeFile(resolve(evidence, 'original-files.json'), JSON.stringify(files, null, 2));
const data = JSON.parse(await readFile('docs/coding/tasks.json', 'utf8'));
const candidates = data.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = data.tasks.find(x => x.id === id); return d.status === 'done' || t.dependencyPolicy !== 'all_done' && d.status === 'implemented' && d.contractReady; }));
await writeFile(resolve(evidence, 'selection.json'), JSON.stringify({ task: 'T054', candidates: candidates.map(t => t.id), dependencies: ['T007', 'T052', 'T053'].map(id => data.tasks.find(t => t.id === id)), reason: 'Reuse verified native PostgreSQL accounts, immutable catalog prices and exact pricing; OAuth, Flutter and macOS environment unavailable. No other task started.', externalResult: 'incomplete', releaseReady: false }, null, 2));
const reports = [];
for (const name of await readdir('docs/coding/reports')) if (/^T\d+\.md$/.test(name)) { const body = await readFile(resolve('docs/coding/reports', name), 'utf8'); reports.push({ name, findings: body.split('\n').filter(line => /最终状态|contractReady|继承|not_run|未通过|externalResult/.test(line)) }); }
await writeFile(resolve(evidence, 'report-audit.json'), JSON.stringify(reports, null, 2));
const task = data.tasks.find(t => t.id === 'T054'); task.status = 'in_progress';
await writeFile('docs/coding/tasks.json', JSON.stringify(data, null, 2) + '\n');
console.log({ files: files.length, reports: reports.length, candidates: candidates.map(t => t.id) });
