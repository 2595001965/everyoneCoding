// Optional real-source acceptance. Only explicitly selected files; no original text in evidence.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ImportCenter } from '../packages/importers/core/dist/index.js';
import { codexAdapter } from '../packages/importers/codex/dist/index.js';
const args = process.argv.slice(2), sources = []; let out;
for (let i = 0; i < args.length; i += 2) { if (args[i] === '--session' && args[i + 1]) sources.push(resolve(args[i + 1])); else if (args[i] === '--out' && args[i + 1]) out = resolve(args[i + 1]); else throw new Error('Use --session <selected-rollout> (repeatable) --out <evidence-directory>'); }
if (!sources.length || !out) throw new Error('Explicit selected sources and evidence directory required');
await mkdir(out, { recursive: true }); const directory = await mkdtemp(join(tmpdir(), 'T060-source-read-')), store = new LocalStore(join(directory, 'local.sqlite'));
const identity = store.createIdentity('Isolated source check'), project = store.createProject(identity.ref.stableId, 'Codex source acceptance'), scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, center = new ImportCenter(store, [codexAdapter]), checks = [], hash = b => createHash('sha256').update(b).digest('hex');
try {
  for (const source of sources) {
    const bytes = await readFile(source), file = { path: basename(source), bytes }, probe = codexAdapter.probeVersion(file); assert.equal(probe.supported, true);
    const [candidate] = await codexAdapter.list(file), item = codexAdapter.convert(candidate), raw = candidate.raw;
    const p = (await center.scan(scope, 'codex', source, 'file')).preview; assert.equal(p.entries.length, 1, JSON.stringify(p.diagnostics)); assert.deepEqual(p.diagnostics, []); assert.equal(p.entries[0].originalId, raw[0].payload.id);
    assert.equal(item.messages.length, raw.length - 1); assert.deepEqual(item.messages.map(m => m.sequence), raw.slice(1).map((_, i) => i + 1));
    const tools = item.messages.filter(m => m.tool); assert.deepEqual(tools.map(m => m.tool.callId), raw.filter(r => /^(?:function_call|custom_tool_call)(?:_output)?$/.test(r.payload?.type)).map(r => r.payload.call_id));
    const unchanged = hash(bytes) === hash(await readFile(source)); assert.equal(unchanged, true); assert.equal(center.view(scope).records.length, 0);
    checks.push({ sourceBasename: basename(source), sourceSHA256: hash(bytes), writer: probe.version, sourceUnchanged: unchanged, productionPreview: 'passed', normalization: 'passed', records: raw.length, normalizedMessages: item.messages.length, tools: tools.length, historicalUsageRecords: item.usage?.records.length ?? null, persistedOriginalPrivateContent: false });
  }
} finally { store.close(); }
await writeFile(resolve(out, 'actual-source-read.json'), JSON.stringify({ at: new Date().toISOString(), result: 'passed', actualNewModelCalls: 0, checks }, null, 2)); console.log(JSON.stringify(checks));
