import { writeFile } from 'node:fs/promises';
import { importerFixture, session } from '../../../tests/fixtures/importers.mjs';
const f = await importerFixture();
try {
  await f.save([session({ messages: [{ sequence: 0, role: 'user', text: 'same source version A' }] }), session({ messages: [{ sequence: 0, role: 'user', text: 'same source version B' }] })]);
  const p = (await f.center.scan(f.scope, 'exchange-v1', f.file, 'file')).preview;
  let result; try { result = { observed: 'accepted', value: f.center.commit(f.scope, p.id, p.entries.map(e => e.id), 'replace') }; } catch (e) { result = { observed: 'whole-batch-rejected', error: String(e), activeRecords: f.center.view(f.scope).records.length }; }
  await writeFile('artifacts/evidence/T058/same-batch-conflict-before-fix.json', JSON.stringify({ at: new Date().toISOString(), result, preview: p }, null, 2)); console.log(JSON.stringify(result));
} finally { f.close(); }
