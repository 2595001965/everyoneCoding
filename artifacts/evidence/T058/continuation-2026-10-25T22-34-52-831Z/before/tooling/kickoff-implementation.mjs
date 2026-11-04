import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
const root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T038');
const files = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
const backup = resolve(tmpdir(), 'everyonecode-T038-' + Date.now()); await mkdir(backup, { recursive: true });
for (const f of files) { const to = resolve(backup, f.path); await mkdir(dirname(to), { recursive: true }); await copyFile(resolve(root, f.path), to); }
const reports = [];
for (const name of (await readdir('docs/coding/reports')).filter(n => /^T\d+\.md$/.test(n))) { const bytes = await readFile('docs/coding/reports/' + name); reports.push({ name, sha256: createHash('sha256').update(bytes).digest('hex'), conclusion: bytes.toString('utf8').split('\n').filter(l => /最终状态|contractReady|not_run|incomplete/.test(l)).slice(0, 8) }); }
await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, files: files.length, git: 'absent', reports }, null, 2), { flag: 'wx' });
const path = resolve(root, 'docs/coding/tasks.json'), index = JSON.parse(await readFile(path, 'utf8')); index.tasks.find(t => t.id === 'T038').status = 'in_progress'; await writeFile(path, JSON.stringify(index, null, 2) + '\n');
console.log(JSON.stringify({ backup, files: files.length, reports: reports.length }));
