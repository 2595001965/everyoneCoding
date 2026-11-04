import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ImportCenter, exchangeAdapter } from '../../packages/importers/core/dist/index.js';
import { openCodeAdapter } from '../../packages/importers/opencode/dist/index.js';
import { openCodeFixture, nativeSample } from '../fixtures/importers/opencode.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/T059/contract-attempt'); await mkdir(evidence, { recursive: true });
const checks = [], hash = b => createHash('sha256').update(b).digest('hex');
const scan = async (f, path = f.source, selection = 'directory', scope = 'project') => (await f.center.scan(f.scope, 'opencode', path, selection, scope)).preview;
const commit = (f, p, policy = 'skip') => f.center.commit(f.scope, p.id, p.entries.map(e => e.id), policy);

test('actual 1.18.32 CLI export retains roles, IDs, order, tool call/result, timestamps, model and raw usage', async () => {
  const f = await openCodeFixture();
  try {
    const bytes = await readFile(f.file), native = await nativeSample(), p = await scan(f); assert.equal(p.entries.length, 2); assert.equal(p.diagnostics.length, 0);
    const view = commit(f, p); assert.equal(view.records.length, 2); const saved = f.center.view(f.scope, '', view.records.find(r => r.kind === 'session').ref.stableId).detail.record;
    assert.deepEqual(saved.raw, native); assert.equal(saved.sourceVersion, '1.18.32'); assert.equal(saved.adapterId, 'opencode'); assert.equal(saved.originalId, native.info.id);
    assert.deepEqual(saved.item.messages.map(m => [m.sequence, m.role, m.tool?.phase]), [[0, 'user', undefined], [1, 'assistant', 'call'], [2, 'tool', 'result']]);
    const part = native.messages[1].parts[0]; assert.equal(saved.item.messages[1].tool.callId, part.callID); assert.equal(saved.item.messages[1].tool.data.input.command, 'echo T059-REAL-LOCAL-TOOL'); assert.equal(saved.item.messages[2].text, part.state.output); assert.equal(saved.item.messages[2].timestamp, new Date(part.state.time.end).toISOString());
    assert.equal(saved.item.model, 'opencode/big-pickle'); assert.deepEqual(saved.item.usage.records[0].tokens, native.messages[1].info.tokens); assert.equal(saved.billingOrigin, 'historical'); assert.equal(saved.enabled, false); assert.ok(bytes.equals(await readFile(f.file)));
    assert.equal(f.store.scan(f.scope).filter(r => ['usage', 'memory', 'agent', 'task'].includes(r.entity.ref.kind)).length, 0);
    await writeFile(resolve(evidence, 'actual-export-receipt.json'), JSON.stringify({ sourceHash: hash(bytes), normalized: saved, providerCalls: 0 }, null, 2)); checks.push('actual-official-export-full-role-tool-order-model-time-raw-usage');
  } finally { f.close(); }
});

test('real CLI discovered skill metadata and bytes import disabled, missing links reported; no script execution', async () => {
  const f = await openCodeFixture();
  try {
    const file = resolve(f.source, '.opencode/skills/release-check/SKILL.md'), script = resolve(f.source, '.opencode/skills/release-check/scripts/check.mjs'), before = hash(await readFile(script));
    const p = await scan(f, file, 'file', 'personal'); assert.equal(p.entries.length, 1); assert.match(p.entries[0].diagnostics.map(d => d.message).join(' '), /文件不存在/);
    const v = commit(f, p), saved = f.center.view(f.scope, '', v.records[0].ref.stableId).detail.record; assert.equal(saved.item.scope, 'personal'); assert.equal(saved.sourceVersion, 'skill-unversioned'); assert.equal(saved.raw.frontmatter.metadata.owner, 'everyonecode-test'); assert.equal(saved.raw.frontmatter.slash, true);
    assert.match(saved.item.body, /missing guide/); assert.deepEqual(saved.resources.map(r => [r.path, r.state]), [['scripts/check.mjs', 'available'], ['references/missing.md', 'missing']]); assert.equal(saved.resources[0].hash, before); assert.equal(saved.enabled, false); assert.equal(saved.compatibility, 'pending-check'); assert.equal(hash(await readFile(script)), before);
    await assert.rejects(access(resolve(f.source, 'T059-SCRIPT-MUST-NOT-EXECUTE')), /ENOENT/);
    await writeFile(resolve(evidence, 'skill-resource-receipt.json'), JSON.stringify(saved, null, 2)); checks.push('actual-target-discovered-skill-body-metadata-resources-missing-disabled');
  } finally { f.close(); }
});

test('repeat discovery, single file/directory, JSON key order and restart create no duplicate sessions/skills/billing', async () => {
  const f = await openCodeFixture(); let closed = false;
  try {
    let v = commit(f, await scan(f)); const ids = v.records.map(r => r.ref.stableId).sort(); assert.equal(v.records.length, 2);
    v = commit(f, await scan(f, resolve(f.source, '.opencode/skills/release-check/SKILL.md'), 'file')); assert.equal(v.batches.at(-1).state.results[0].state, 'skipped'); assert.equal(v.records.length, 2);
    const sample = await nativeSample(); await writeFile(f.file, JSON.stringify(Object.fromEntries(Object.entries(sample).reverse()))); v = commit(f, await scan(f, f.file, 'file')); assert.equal(v.batches.at(-1).state.results[0].state, 'skipped');
    f.close(); closed = true; const store = new LocalStore(f.database);
    try { const center = new ImportCenter(store, [exchangeAdapter, openCodeAdapter]), p = (await center.scan(f.scope, 'opencode', f.source, 'directory')).preview; v = center.commit(f.scope, p.id, p.entries.map(e => e.id), 'skip'); assert.deepEqual(v.records.map(r => r.ref.stableId).sort(), ids); assert.ok(v.batches.at(-1).state.results.every(r => r.state === 'skipped')); assert.equal(store.scan(f.scope).filter(r => ['memory', 'usage'].includes(r.entity.ref.kind)).length, 0); } finally { store.close(); }
    checks.push('file-directory-key-order-durable-dedup-zero-new-billing-memory');
  } finally { if (!closed) f.close(); }
});

test('unknown/missing/future version and corrupt files refuse with official export recovery, valid selections survive', async () => {
  const f = await openCodeFixture();
  try {
    const source = await nativeSample(); for (const [name, version] of [['future', '99.0.0'], ['other', '1.19.3'], ['missing', undefined]]) { const v = structuredClone(source); v.info.version = version; await writeFile(resolve(f.source, name + '.opencode.json'), JSON.stringify(v)); }
    await writeFile(resolve(f.source, 'bad.opencode.json'), '{'); const p = await scan(f); assert.equal(p.entries.length, 2); assert.equal(p.diagnostics.length, 4); assert.equal(p.diagnostics.filter(d => d.code === 'UNSUPPORTED_VERSION').length, 3); assert.ok(p.diagnostics.filter(d => d.code === 'UNSUPPORTED_VERSION').every(d => d.message.includes('opencode export')));
    const v = commit(f, p); assert.equal(v.records.length, 2); assert.equal(v.batches.at(-1).state.diagnostics.length, 4); checks.push('version-refusal-official-export-guidance-partial-result-report');
  } finally { f.close(); }
});

test('unsupported events preserve raw data with diagnostics; cross-session IDs, duplicate IDs and unknown tool states refuse', async () => {
  const f = await openCodeFixture();
  try {
    const v = await nativeSample(), base = v.messages[1].parts[0]; v.futureField = { preserve: 'unknown raw data' }; v.messages[1].parts.push({ ...base, id: 'prt_future', type: 'future-event', data: 'do not run' }); await writeFile(f.file, JSON.stringify(v));
    let p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 1); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'UNKNOWN_EVENT')); let view = commit(f, p); let saved = f.center.view(f.scope, '', view.records[0].ref.stableId).detail.record; assert.equal(saved.item.messages.at(-1).role, 'unknown'); assert.equal(saved.raw.futureField.preserve, 'unknown raw data');
    for (const mutation of [x => x.messages[1].parts[0].sessionID = 'ses_foreign', x => x.messages[1].parts.push(x.messages[1].parts[0]), x => x.messages[1].parts[0].state.status = 'future-success', x => x.messages[1].info.role = 'admin']) { const bad = await nativeSample(); mutation(bad); await writeFile(f.file, JSON.stringify(bad)); p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1); }
    const pending = await nativeSample(); pending.messages[1].parts[0].state = { status: 'pending', input: { command: 'do not run' }, raw: 'historical' }; await writeFile(f.file, JSON.stringify(pending)); p = await scan(f, f.file, 'file'); view = commit(f, p, 'replace'); saved = f.center.view(f.scope, '', view.records[0].ref.stableId).detail.record; assert.equal(saved.item.interrupted, true); assert.equal(saved.item.messages.filter(m => m.tool?.phase === 'result').length, 0); checks.push('unknown-events-raw-future-status-foreign-duplicate-id-and-pending-no-fake-result');
  } finally { f.close(); }
});

test('selected known roots only; auth/config/db not read, same-named project/personal sources stay distinct; unsafe resource rejected', async () => {
  const f = await openCodeFixture();
  try {
    await writeFile(resolve(f.source, 'auth.json'), '{not-json private'); await writeFile(resolve(f.source, 'opencode.db'), 'not readable data'); await writeFile(resolve(f.source, 'opencode.json'), 'not valid config');
    let p = await scan(f); assert.equal(p.files, 2); assert.equal(p.diagnostics.length, 0); let v = commit(f, p); assert.equal(v.records.length, 2);
    p = await scan(f, resolve(f.source, '.opencode/skills/release-check/SKILL.md'), 'file', 'personal'); v = commit(f, p); assert.equal(v.records.length, 3); assert.equal(v.records.filter(r => r.kind === 'skill').length, 2);
    const file = resolve(f.source, '.opencode/skills/release-check/SKILL.md'); await writeFile(file, '---\nname: release-check\n---\nRead [outside](../../../../outside.txt).'); p = await scan(f, file, 'file'); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1);
    const source = await nativeSample(); source.api_key = 'do-not-save'; await writeFile(f.file, JSON.stringify(source)); p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.match(p.diagnostics[0].message, /凭据/);
    await writeFile(file, '---\nname: release-check\nname: duplicate\n---\nbody'); p = await scan(f, file, 'file'); assert.equal(p.entries.length, 0); assert.match(p.diagnostics[0].message, /YAML/); checks.push('known-roots-no-auth-config-db-scan-scope-conflicts-traversal-credential-and-YAML-refusal');
  } finally { f.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'opencode-tests.json'), JSON.stringify({ checks, targetCLI: '1.18.32', sample: 'real official export / actual user shell tool; no LLM', actualExternalModelCalls: 0, commandsReplayedDuringImport: 0 }, null, 2)); });
