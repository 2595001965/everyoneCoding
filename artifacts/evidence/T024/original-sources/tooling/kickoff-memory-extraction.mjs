import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T019');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const file of original) { const target = resolve(evidence, 'original-sources', file.path); await mkdir(resolve(target, '..'), { recursive: true }); await copyFile(resolve(root, file.path), target); }
const hashes = [];
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) { if (entry.name !== 'T019') await walk(path); } else hashes.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
await walk(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'predecessor-evidence-hashes.json'), JSON.stringify(hashes, null, 2), { flag: 'wx' });
const reports = [];
for (const file of await readdir(resolve(root, 'docs/coding/reports'))) if (/^T\d{3}\.md$/.test(file)) { const body = await readFile(resolve(root, 'docs/coding/reports', file), 'utf8'); reports.push({ file, sha256: createHash('sha256').update(body).digest('hex'), findings: body.split('\n').filter(line => /最终状态|contractReady|继承|未通过|not_run|事故/.test(line)) }); }
await writeFile(resolve(evidence, 'report-audit.json'), JSON.stringify(reports, null, 2), { flag: 'wx' });
const taskPath = resolve(root, 'docs/coding/tasks.json'), index = JSON.parse(await readFile(taskPath, 'utf8')); index.tasks.find(t => t.id === 'T019').status = 'in_progress';
await writeFile(taskPath, JSON.stringify(index, null, 2) + '\n');
console.log(JSON.stringify({ originalCopies: original.length, protectedEvidence: hashes.length, auditedReports: reports.length }));
