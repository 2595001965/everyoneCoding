import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T024');
const files = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const file of files) { const target = resolve(evidence, 'original-sources', file.path); await mkdir(resolve(target, '..'), { recursive: true }); await cp(resolve(root, file.path), target, { errorOnExist: true, force: false }); }
const hashes = [];
async function walk(folder) { for (const item of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, item.name); if (item.isDirectory()) { if (path !== evidence) await walk(path); } else if (item.isFile()) hashes.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
await walk(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'predecessor-evidence-hashes.json'), JSON.stringify(hashes, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ files: files.length, priorEvidence: hashes.length }));
