import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidence = resolve(root, 'artifacts/evidence/T029/runs', stamp);
const backup = resolve(process.env.USERPROFILE, 'EveryoneCode-T029/source-backups', stamp);
const files = [];
async function walk(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build'].includes(entry.name)) continue;
    const full = resolve(path, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (entry.isFile()) {
      const name = relative(root, full).replaceAll('\\', '/');
      const bytes = await readFile(full); files.push({ path: name, sha256: createHash('sha256').update(bytes).digest('hex') });
      await mkdir(dirname(resolve(backup, name)), { recursive: true }); await copyFile(full, resolve(backup, name));
    }
  }
}
await mkdir(evidence, { recursive: true });
for (const folder of ['apps', 'packages', 'tests', 'tooling', 'docs/coding', 'docs/architecture']) await walk(resolve(root, folder));
const catalog = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
await writeFile(resolve(evidence, 'before.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, files, catalog }, null, 2));
await writeFile(resolve(root, 'artifacts/evidence/T029/current-run.json'), JSON.stringify({ evidence, backup }, null, 2));
console.log(JSON.stringify({ evidence, backup, files: files.length }));
