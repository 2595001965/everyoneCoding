import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T053');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const file of originals) { const target = resolve(evidence, 'original-sources', file.path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, file.path), target, 1); }
const previous = [];
async function walk(path) { for (const entry of await readdir(path, { withFileTypes: true })) { if (entry.name === 'T053') continue; const target = resolve(path, entry.name); if (entry.isDirectory()) await walk(target); else if (entry.isFile()) previous.push({ path: relative(root, target).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(target)).digest('hex') }); } }
await walk(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'predecessor-files.json'), JSON.stringify(previous, null, 2) + '\n', { flag: 'wx' });
const reports = [];
for (const file of await readdir(resolve(root, 'docs/coding/reports'))) if (/^T\d+\.md$/.test(file)) { const body = await readFile(resolve(root, 'docs/coding/reports', file), 'utf8'); reports.push({ file, lines: body.split(/\r?\n/).filter(line => /状态|contractReady|继承|未通过|未完成|not_run|externalResult|releaseReady|真实.*失败/.test(line)), sha256: createHash('sha256').update(body).digest('hex') }); }
await writeFile(resolve(evidence, 'report-audit.json'), JSON.stringify(reports, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ copied: originals.length, previous: previous.length, reports: reports.length }));
