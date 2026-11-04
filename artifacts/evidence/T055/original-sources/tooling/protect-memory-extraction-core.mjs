import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { root } from './process.mjs';
const files = [];
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
for (const folder of ['packages/contracts/dist', 'packages/domain/dist', 'packages/memory/dist', 'packages/agent-runtime/dist', 'apps/desktop/dist/node']) await walk(resolve(root, folder));
await writeFile(resolve(root, 'artifacts/evidence/T019/core-before-labels.json'), JSON.stringify(files, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ backendArtifacts: files.length }));
