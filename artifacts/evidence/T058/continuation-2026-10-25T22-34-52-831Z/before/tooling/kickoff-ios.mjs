import { mkdir, readFile, writeFile, copyFile, readdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidence = resolve(root, 'artifacts/evidence/T030/runs', stamp + '-kickoff');
const backup = resolve(process.env.USERPROFILE, 'EveryoneCode-T030/source-backups', stamp);
const files = [];
async function walk(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle'].includes(item.name)) continue;
    const path = resolve(dir, item.name);
    if (item.isDirectory()) await walk(path);
    else if (item.isFile() && (!item.name.startsWith('.env') || item.name === '.env.example')) {
      const name = relative(root, path).replaceAll('\\', '/'); const bytes = await readFile(path);
      files.push({ path: name, sha256: createHash('sha256').update(bytes).digest('hex') });
      await mkdir(dirname(resolve(backup, name)), { recursive: true }); await copyFile(path, resolve(backup, name));
    }
  }
}
await mkdir(evidence, { recursive: true });
for (const folder of ['apps', 'packages', 'templates', 'tests', 'tooling', 'docs']) await walk(resolve(root, folder));
for (const name of ['package.json', 'pnpm-lock.yaml']) { await copyFile(resolve(root, name), resolve(backup, name)); files.push({ path: name, sha256: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); }
await writeFile(resolve(evidence, 'before.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, files }, null, 2));
await writeFile(resolve(root, 'artifacts/evidence/T030/current-run.json'), JSON.stringify({ evidence, backup }, null, 2));
console.log(JSON.stringify({ evidence, backup, files: files.length }));
