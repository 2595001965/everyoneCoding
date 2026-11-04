import { readFile, writeFile, readdir, mkdir, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const dir = resolve(root, 'artifacts/evidence/T020');
const original = JSON.parse(await readFile(resolve(dir, 'original-files.json'), 'utf8'));
for (const item of original) { const to = resolve(dir, 'original-sources', item.path); await mkdir(resolve(to, '..'), { recursive: true }); await copyFile(resolve(root, item.path), to); }
const files = [];
async function walk(path) { for (const entry of await readdir(path, { withFileTypes: true })) { const p = resolve(path, entry.name); if (p === dir) continue; if (entry.isDirectory()) await walk(p); else if (entry.isFile()) files.push({ path: relative(root, p).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(p)).digest('hex') }); } }
await walk(resolve(root, 'artifacts/evidence')); await writeFile(resolve(dir, 'predecessor-evidence.json'), JSON.stringify(files, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ sources: original.length, evidence: files.length }));
