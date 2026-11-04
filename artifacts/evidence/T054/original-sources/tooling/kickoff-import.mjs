import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T025');
const originals = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8'));
for (const file of originals) { const destination = resolve(evidence, 'original-sources', file.path); await mkdir(dirname(destination), { recursive: true }); await copyFile(resolve(root, file.path), destination, 1); }
const hashes = [];
async function walk(path) { for (const entry of await readdir(path, { withFileTypes: true })) { if (entry.name === 'T025') continue; const target = resolve(path, entry.name); if (entry.isDirectory()) await walk(target); else hashes.push({ path: relative(root, target).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(target)).digest('hex') }); } }
await walk(resolve(root, 'artifacts/evidence'));
await writeFile(resolve(evidence, 'predecessor-files.json'), JSON.stringify(hashes, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ originalCopies: originals.length, predecessorFiles: hashes.length }));
