import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { root } from './process.mjs';
import { sourceFingerprint, fingerprint } from './structure-evidence.mjs';
const evidence = resolve(root, 'artifacts/evidence/T034');
await mkdir(evidence, { recursive: true });
const backup = resolve('C:/Users/hdl/AppData/Local/Temp/opencode/EveryoneCode-T034', new Date().toISOString().replace(/[:.]/g, '-'));
const files = [...await sourceFingerprint(), ...await fingerprint(['docs'])];
for (const f of files) { const target = resolve(backup, f.path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, f.path), target); }
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8')), by = new Map(index.tasks.map(t => [t.id, t]));
const executable = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = by.get(id); return ['T045', 'T066'].includes(t.id) ? d.status === 'done' : d.status === 'done' || d.status === 'implemented' && d.contractReady; })).map(t => t.id);
const reports = [];
for (const t of index.tasks.filter(t => t.report)) { const body = await readFile(resolve(root, t.report), 'utf8'); reports.push({ id: t.id, report: t.report, status: t.status, contractReady: t.contractReady, headings: body.split('\n').filter(l => /^#|最终状态|当前状态|验收结论/.test(l)), outstanding: body.split('\n').filter(l => /not_run|未通过|未执行|缺少|未具备/.test(l)).map(l => l.slice(0, 1600)) }); }
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, files, executable, selected: 'T034', index, reports }, null, 2));
const predecessors = await fingerprint(['artifacts/evidence'], ['T034']);
await writeFile(resolve(evidence, 'predecessors.json'), JSON.stringify(predecessors, null, 2));
console.log(JSON.stringify({ backup, sourceAndDocFiles: files.length, executable, reports: reports.length, predecessorFiles: predecessors.length }));
