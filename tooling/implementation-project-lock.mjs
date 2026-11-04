import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { root } from './process.mjs';
// Reuse already locked package resolutions; no new transitive version search.
export async function prepareImplementationLock(source) {
  const require = createRequire(import.meta.url), yaml = require(resolve(root, 'node_modules/.pnpm/node_modules/yaml'));
  const documents = yaml.parseAllDocuments(await readFile(resolve(root, 'pnpm-lock.yaml'), 'utf8')).map(d => d.toJSON()), baseline = documents.find(d => d.importers?.['templates/backend']);
  const pkg = JSON.parse(await readFile(resolve(source, 'package.json'), 'utf8')), importer = {};
  for (const group of ['dependencies', 'devDependencies']) {
    importer[group] = {};
    for (const [name, specifier] of Object.entries(pkg[group] ?? {})) {
      const found = Object.values(baseline.importers).map(i => i.dependencies?.[name] ?? i.devDependencies?.[name]).find(d => d?.specifier === specifier && !d.version.startsWith('link:'));
      assert.ok(found, 'Project dependency is not in the locked baseline: ' + name); importer[group][name] = found;
    }
  }
  const value = { ...baseline, importers: { '.': importer } }, path = resolve(source, 'pnpm-lock.yaml');
  try { await readFile(path); } catch (e) { if (e.code !== 'ENOENT') throw e; await writeFile(path, yaml.stringify(value), { flag: 'wx' }); }
}
