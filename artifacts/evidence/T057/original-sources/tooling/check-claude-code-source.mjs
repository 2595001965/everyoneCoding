import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, basename, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { claudeCodeAdapter } from '../packages/importers/claude-code/dist/index.js';
import { ImportCenter } from '../packages/importers/core/dist/index.js';
import { importerFixture } from '../tests/fixtures/importers.mjs';
const files = process.argv.slice(2); if (!files.length) throw new Error('Provide explicitly selected original transcript paths');
const out = resolve('artifacts/evidence/T061/native-source-check'); await mkdir(out, { recursive: true }); const receipts = [], hash = b => createHash('sha256').update(b).digest('hex');
for (const path of files) {
  const bytes = await readFile(path), source = { path: basename(path), root: dirname(path), bytes }, probe = claudeCodeAdapter.probeVersion(source); if (!probe.supported) throw new Error('Unsupported original writer');
  const candidates = await claudeCodeAdapter.list(source), item = claudeCodeAdapter.convert(candidates[0]);
  const f = await importerFixture(); let preview;
  try { f.center = new ImportCenter(f.store, [claudeCodeAdapter]); const p = (await f.center.scan(f.scope, 'claude-code', resolve(path), 'file')).preview; preview = { entries: p.entries.length, diagnostics: p.diagnostics.map(d => ({ code: d.code, message: d.message })) }; } finally { f.close(); }
  const unchanged = hash(bytes) === hash(await readFile(path)); if (!unchanged) throw new Error('Original changed');
  receipts.push({ writer: probe.version, sourceBasename: basename(path), sourceSHA256: hash(bytes), sourceUnchanged: true, records: candidates[0].raw.length, normalized: item.messages.length, tools: item.messages.filter(m => m.tool).map(m => ({ name: m.tool.name, callId: m.tool.callId, phase: m.tool.phase })), usageSnapshots: item.usage?.records?.length, preview });
}
await writeFile(resolve(out, 'actual-source-read.json'), JSON.stringify({ at: new Date().toISOString(), receipts, savedPrivateProse: false, actualNewModelCalls: 0, commandsReplayed: 0 }, null, 2)); console.log(JSON.stringify(receipts));
