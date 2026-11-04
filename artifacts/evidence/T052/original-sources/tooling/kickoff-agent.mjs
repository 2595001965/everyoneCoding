import { readFile, writeFile, readdir, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T016');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const item of original) {
  const source = resolve(root, item.path), target = resolve(evidence, 'original-sources', item.path);
  if (createHash('sha256').update(await readFile(source)).digest('hex') !== item.sha256) throw new Error('Starting source changed: ' + item.path);
  await mkdir(dirname(target), { recursive: true }); await copyFile(source, target);
}
const previous = [];
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) {
  const path = resolve(folder, entry.name); if (path === evidence) continue;
  if (entry.isDirectory()) await walk(path); else previous.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
} }
await walk(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'previous-evidence.json'), JSON.stringify(previous, null, 2) + '\n', { flag: 'wx' });
const reports = [];
for (const name of (await readdir(resolve(root, 'docs/coding/reports'))).filter(name => /^T\d+\.md$/.test(name))) {
  const source = await readFile(resolve(root, 'docs/coding/reports', name), 'utf8');
  reports.push({ name, sha256: createHash('sha256').update(source).digest('hex'), status: source.split(/\r?\n/).filter(line => /最终状态|contractReady|完整继承|not_run|未通过|验收结论/.test(line)) });
}
await writeFile(resolve(evidence, 'report-audit.json'), JSON.stringify(reports, null, 2) + '\n');
console.log(JSON.stringify({ originalFiles: original.length, previousEvidence: previous.length, reports: reports.length }));
