import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const dir = resolve(root, 'artifacts/evidence/T020'); await mkdir(dir, { recursive: true });
const reports = [];
for (const file of (await readdir(resolve(root, 'docs/coding/reports'))).filter(n => /^T\d+\.md$/.test(n))) {
  const source = await readFile(resolve(root, 'docs/coding/reports', file), 'utf8');
  reports.push({ file, sha256: createHash('sha256').update(source).digest('hex'), title: source.split(/\r?\n/)[0],
    conclusions: source.split(/\r?\n/).filter(l => /最终状态|contractReady|继承尚未|完整继承|externalResult|releaseReady|^T\d+.*done|^T\d+.*implemented/.test(l)) });
}
const prd = await readFile(resolve(root, 'docs/软件需求文档.md'), 'utf8');
await writeFile(resolve(dir, 'report-audit.json'), JSON.stringify({ recordedAt: new Date().toISOString(), prdHash: createHash('sha256').update(prd).digest('hex'), reports }, null, 2));
console.log(reports.map(r => ({ file: r.file, conclusion: r.conclusions.find(l => /最终状态/.test(l)) ?? r.conclusions.at(-1) })));
