import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
export async function fingerprint(dirs, skip = []) {
  const files = [];
  async function walk(dir) { for (const e of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.dart_tool', 'build', 'ephemeral', '.gradle', ...skip].includes(e.name)) continue;
    const path = resolve(dir, e.name); if (e.isDirectory()) await walk(path); else if (e.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  } }
  for (const dir of dirs) await walk(resolve(root, dir)); return files.sort((a, b) => a.path.localeCompare(b.path));
}
export async function sourceFingerprint() {
  const files = await fingerprint(['apps', 'packages', 'templates', 'tests', 'tooling']);
  for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'eslint.config.mjs']) files.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
if (process.argv[2] === 'kickoff') {
  const evidence = resolve(root, 'artifacts/evidence/T032'); await mkdir(evidence, { recursive: true });
  const backup = resolve('C:/Users/hdl/AppData/Local/Temp/opencode', 'EveryoneCode-T032', new Date().toISOString().replace(/[:.]/g, '-'));
  const files = [...await sourceFingerprint(), ...await fingerprint(['docs'])];
  for (const file of files) { const target = resolve(backup, file.path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, file.path), target); }
  const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8')), by = new Map(index.tasks.map(t => [t.id, t]));
  const executable = index.tasks.filter(t => t.status === 'todo' && t.dependencies.every(id => { const d = by.get(id); return ['T045','T066'].includes(t.id) ? d.status === 'done' : d.status === 'done' || d.status === 'implemented' && d.contractReady; })).map(t => t.id);
  await writeFile(resolve(evidence, 'kickoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), backup, files, executable, selected: 'T032', index, predecessorEvidence: await fingerprint(['artifacts/evidence'], ['T032']) }, null, 2));
  console.log(JSON.stringify({ backup, files: files.length, executable }));
}
