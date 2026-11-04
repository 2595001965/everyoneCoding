import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T055');
const original = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const item of original) {
  const target = resolve(evidence, 'original-sources', item.path);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, item.path), target, 1);
}
const hashes = [];
async function scan(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = resolve(folder, entry.name);
    if (path === evidence) continue;
    if (entry.isDirectory()) await scan(path);
    else if (entry.isFile()) hashes.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  }
}
await scan(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'previous-evidence.json'), JSON.stringify(hashes, null, 2), { flag: 'wx' });
const reports = [];
for (const name of (await readdir(resolve(root, 'docs/coding/reports'))).filter(n => /^T\d+\.md$/.test(n))) {
  const body = await readFile(resolve(root, 'docs/coding/reports', name), 'utf8');
  reports.push({ name, sha256: createHash('sha256').update(body).digest('hex'), findings: body.split('\n').filter(line => /最终状态|contractReady|完整继承|未通过|externalResult=incomplete|not_run/.test(line)) });
}
await writeFile(resolve(evidence, 'report-audit.json'), JSON.stringify(reports, null, 2), { flag: 'wx' });
await copyFile(resolve(evidence, 'verification.json'), resolve(evidence, 'preexisting-verification.json'), 1);
console.log(JSON.stringify({ sourceCopies: original.length, priorEvidence: hashes.length, reports: reports.length }));
