import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T015');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const file of originals) { const target = resolve(evidence, 'original-sources', file.path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, file.path), target, 1); }
const previous = [];
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { if (entry.name === 'T015') continue; const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else previous.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
await walk(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'predecessor-files.json'), JSON.stringify(previous, null, 2), { flag: 'wx' });
const reports = [];
for (const name of (await readdir(resolve(root, 'docs/coding/reports'))).filter(name => /^T\d+\.md$/.test(name))) {
  const body = await readFile(resolve(root, 'docs/coding/reports', name), 'utf8');
  reports.push({ name, sha256: createHash('sha256').update(body).digest('hex'), conclusion: body.split('## 验收结论')[1]?.trim(), dependencies: body.split('## 依赖与契约')[1]?.split('\n## ')[0]?.trim() });
}
await writeFile(resolve(evidence, 'report-audit.json'), JSON.stringify(reports, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ copied: originals.length, previous: previous.length, reports: reports.length }));
