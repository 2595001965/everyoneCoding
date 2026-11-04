import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T024');
const files = JSON.parse(await readFile(resolve(evidence, 'predecessor-evidence-hashes.json'), 'utf8')); let checked = 0; const changed = [];
for (let offset = 0; offset < files.length; offset += 12) {
  const results = await Promise.allSettled(files.slice(offset, offset + 12).map(async file => { const hash = createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex'); if (hash !== file.sha256) changed.push({ path: file.path, before: file.sha256, after: hash }); }));
  for (const result of results) { if (result.status === 'rejected') throw result.reason; checked++; }
}
await writeFile(resolve(evidence, 'predecessor-audit.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: changed.length ? 'concurrent_changes' : 'passed', checked, unchanged: checked - changed.length, changed }, null, 2)); console.log(JSON.stringify({ checked, unchanged: checked - changed.length, changed }));
