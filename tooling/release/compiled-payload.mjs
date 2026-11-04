import { readFile, readdir, lstat } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

export async function verifyStagedCompilation(stage, compilationArtifacts, packages) {
  if (!Array.isArray(compilationArtifacts) || !compilationArtifacts.length) throw Error('Current compilation artifact manifest is required');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex'), expected = new Map(), app = resolve(stage, 'resources/app');
  const groups = [{ source: 'apps/desktop/dist/', target: 'resources/app/dist/' }, ...[...packages].filter(([name]) => name.startsWith('@everyonecode/')).map(([name, info]) => ({ source: info.source + '/dist/', target: 'resources/app/node_modules/' + name + '/dist/' }))];
  for (const group of groups) {
    const files = compilationArtifacts.filter(file => file.path.startsWith(group.source));
    if (!files.length) throw Error('Production package has no current compilation binding: ' + group.source);
    for (const file of files) { const path = group.target + file.path.slice(group.source.length); if (expected.has(path)) throw Error('Duplicate staged compilation target'); expected.set(path, { source: file.path, path, sha256: file.sha256 }); }
  }
  const actual = [];
  async function walk(directory) {
    const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Staged compilation directory is missing or redirected');
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name); if (entry.isSymbolicLink()) throw Error('Staged compilation symlink rejected');
      if (entry.isDirectory()) await walk(path);
      else { const key = relative(stage, path).replaceAll('\\', '/'), binding = expected.get(key); if (!binding || hash(await readFile(path)) !== binding.sha256) throw Error('Staged compilation is unbound or changed: ' + key); actual.push(binding); }
    }
  }
  await walk(resolve(app, 'dist'));
  for (const [name] of packages) if (name.startsWith('@everyonecode/')) await walk(resolve(app, 'node_modules', name, 'dist'));
  if (actual.length !== expected.size) throw Error('A compiled artifact is missing from the staged application');
  return actual.sort((a, b) => a.path.localeCompare(b.path));
}

export async function verifyStagedRuntimeSources(sourceRoot, stage, bindings) {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const checked = [];
  for (const binding of bindings) {
    const source = resolve(sourceRoot, binding.source), target = resolve(stage, binding.path);
    for (const [base, path] of [[sourceRoot, source], [stage, target]]) { const rel = relative(base, path); if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw Error('Runtime resource binding escapes its source or stage'); }
    if (!/^[a-f0-9]{64}$/.test(binding.sha256)) throw Error('Runtime source binding hash is invalid');
    for (const path of [source, target]) { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) throw Error('Runtime resource source is missing or redirected'); }
    const sourceHash = hash(await readFile(source)), stagedHash = hash(await readFile(target));
    if (sourceHash !== binding.sha256 || stagedHash !== binding.sha256) throw Error('Runtime resource source or staged bytes changed: ' + binding.source);
    checked.push({ ...binding, sourceHash, stagedHash });
  }
  return checked;
}
