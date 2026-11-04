import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, cp, link, symlink, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ImportCenter, exchangeAdapter } from '../../packages/importers/core/dist/index.js';
import { codexAdapter, codexVersions } from '../../packages/importers/codex/dist/index.js';
import { codexFixture, nativeRollout } from '../fixtures/importers/codex.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/T060/contracts-attempt'); await mkdir(evidence, { recursive: true });
const checks = [], hash = b => createHash('sha256').update(b).digest('hex');
const scan = async (f, path = f.source, selection = 'directory', scope = 'project') => (await f.center.scan(f.scope, 'codex', path, selection, scope)).preview;
const commit = (f, p, policy = 'skip') => f.center.commit(f.scope, p.id, p.entries.map(e => e.id), policy);
const saved = (f, r) => f.center.view(f.scope, '', r.ref.stableId).detail.record;
const put = (f, rows) => writeFile(f.file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

test('real CLI and desktop rollouts preserve role/order/tool relationships/time/project/usage with mirror events kept separate', async () => {
  const f = await codexFixture();
  try {
    const provenance = JSON.parse(await readFile(new URL('../fixtures/importers/codex/provenance.json', import.meta.url)));
    const p = await scan(f); assert.equal(p.entries.length, 3, JSON.stringify(p.diagnostics)); assert.deepEqual(p.diagnostics, []);
    const v = commit(f, p); assert.equal(v.records.length, 3);
    for (let n = 1; n <= 2; n++) {
      const raw = await nativeRollout(n), source = await readFile(resolve(f.source, 'rollout-' + n + '.jsonl')); assert.equal(hash(source), provenance.samples[n - 1].sha256);
      const record = saved(f, v.records.find(r => r.originalId === raw[0].payload.id)); assert.deepEqual(record.raw, raw); assert.equal(record.sourceVersion, codexVersions[n - 1]);
      assert.equal(record.item.createdAt, raw[0].payload.timestamp); assert.equal(record.item.project, '/redacted/project'); assert.equal(record.item.messages.length, raw.length - 1);
      assert.deepEqual(record.item.messages.filter(m => ['user', 'assistant', 'system'].includes(m.role) && !m.tool).map(m => m.role), raw.filter(r => r.type === 'response_item' && r.payload.type === 'message' && r.payload.role !== 'developer').map(r => r.payload.role));
      for (const [i, m] of record.item.messages.entries()) { assert.equal(m.sequence, i + 1); assert.equal(m.timestamp, raw[i + 1].timestamp); }
      const tools = record.item.messages.filter(m => m.tool); assert.equal(tools.length, n === 2 ? 6 : 0);
      if (n === 2) { assert.deepEqual(tools.map(m => m.tool.phase), ['call', 'result', 'call', 'result', 'call', 'result']); assert.equal(tools[4].tool.name, 'spawn_agent'); assert.equal(tools[4].tool.callId, tools[5].tool.callId); }
      assert.equal(record.item.usage.records.length, n === 2 ? 3 : 1); assert.deepEqual(record.item.usage.records, raw.filter(r => r.type === 'token_usage_record').map(r => r.payload));
      assert.equal(record.billingOrigin, 'historical'); assert.equal(record.enabled, false); assert.equal(hash(await readFile(resolve(f.source, 'rollout-' + n + '.jsonl'))), hash(source));
    }
    assert.equal(f.store.scan(f.scope).filter(r => ['memory', 'usage', 'task', 'agent'].includes(r.entity.ref.kind)).length, 0);
    await writeFile(resolve(evidence, 'native-rollout-receipt.json'), JSON.stringify({ samples: provenance.samples, imported: v.records, actualNewModelCalls: 0, commandsReplayed: 0 }, null, 2)); checks.push('real-CLI-desktop-samples-role-order-time-project-tools-raw-response-usage');
  } finally { f.close(); }
});

test('installed skill and sidecar retain bytes/scope/dependencies/invocation; missing resource visible and scripts never run', async () => {
  const f = await codexFixture();
  try {
    const file = resolve(f.source, 'skill-installer/SKILL.md'), script = resolve(f.source, 'skill-installer/scripts/list-skills.py'), before = hash(await readFile(script));
    let p = await scan(f, file, 'file', 'personal'); assert.equal(p.entries.length, 1, JSON.stringify(p.diagnostics)); let v = commit(f, p), record = saved(f, v.records[0]);
    assert.equal(record.item.scope, 'personal'); assert.equal(record.item.name, 'skill-installer'); assert.equal(record.raw.metadata.interface.display_name, 'Skill Installer'); assert.equal(record.resources.length, 7); assert.equal(record.resources.find(r => r.path === 'scripts/list-skills.py').hash, before); assert.equal(record.compatibility, 'pending-check'); assert.equal(record.enabled, false);
    await writeFile(file, (await readFile(file, 'utf8')) + '\nRead [missing](references/missing.md).\n');
    await writeFile(resolve(f.source, 'skill-installer/agents/openai.yaml'), 'policy:\n  allow_implicit_invocation: false\ndependencies:\n  tools:\n    - type: mcp\n      value: source-specific-tool\n      transport: streamable_http\n');
    p = await scan(f, file, 'file', 'personal'); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'RESOURCE_UNAVAILABLE')); v = commit(f, p, 'replace'); record = saved(f, v.records[0]);
    assert.equal(record.item.invocation.model, false); assert.equal(record.item.invocation.user, true); assert.match(record.item.dependencies[0], /source-specific-tool/); assert.equal(record.resources.find(r => r.path === 'references/missing.md').state, 'missing'); assert.equal(hash(await readFile(script)), before);
    await writeFile(resolve(evidence, 'skill-resource-receipt.json'), JSON.stringify(record, null, 2)); checks.push('real-installed-skill-raw-sidecar-bytes-policy-dependencies-missing-resource-disabled');
  } finally { f.close(); }
});

test('same thread shared/copied between desktop/CLI roots deduplicates across key order/restart; changed copies conflict, no billing', async () => {
  const f = await codexFixture(); let closed = false;
  try {
    let v = commit(f, await scan(f)), initial = v.records.map(r => r.ref.stableId).sort();
    const other = resolve(f.directory, 'other-home/sessions/2026/10/22'); await mkdir(other, { recursive: true }); await cp(f.file, resolve(other, 'rollout-copy.jsonl'));
    v = commit(f, await scan(f, resolve(f.directory, 'other-home'))); assert.equal(v.records.length, 3); assert.equal(v.batches.at(-1).state.results[0].state, 'skipped');
    const raw = await nativeRollout(); await put(f, raw.map(r => Object.fromEntries(Object.entries(r).reverse()))); v = commit(f, await scan(f, f.file, 'file')); assert.equal(v.batches.at(-1).state.results[0].state, 'skipped');
    const changed = await nativeRollout(); changed.find(r => r.type === 'response_item' && r.payload.role === 'user').payload.content[0].text = 'updated history'; await put(f, changed); const p = await scan(f, f.file, 'file'); assert.equal(p.entries[0].conflict, true); v = commit(f, p); assert.equal(v.records.length, 3);
    f.close(); closed = true; const store = new LocalStore(f.database); try { const center = new ImportCenter(store, [exchangeAdapter, codexAdapter]); const p = (await center.scan(f.scope, 'codex', other, 'directory')).preview; v = center.commit(f.scope, p.id, p.entries.map(e => e.id), 'skip'); assert.deepEqual(v.records.map(r => r.ref.stableId).sort(), initial); assert.equal(store.scan(f.scope).filter(r => ['usage', 'memory'].includes(r.entity.ref.kind)).length, 0); } finally { store.close(); }
    checks.push('shared-home-custom-home-copy-key-order-durable-dedup-no-billing');
  } finally { if (!closed) f.close(); }
});

test('unknown versions, wrong transport, truncated/invalid encoding, mixed headers, foreign IDs and invalid ordinals refuse', async () => {
  const f = await codexFixture();
  try {
    const mutations = [r => r[0].payload.cli_version = '99.0.0', r => delete r[0].payload.cli_version, r => r[0].schemaVersion = 2, r => r.push(r[0]), r => r[2].ordinal = 1, r => delete r[2].ordinal, r => r.find(x => x.type === 'token_usage_record').payload.thread_id = 'foreign', r => r.find(x => x.payload?.type === 'function_call').payload.call_id = r.find(x => x.payload?.type === 'custom_tool_call').payload.call_id];
    for (const mutate of mutations) { const rows = await nativeRollout(); mutate(rows); await put(f, rows); const p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1); }
    for (const bytes of [Buffer.from('{'), Buffer.from([0xff, 0x00]), Buffer.from('{"type":"thread.started","thread_id":"exec-json"}\n')]) { await writeFile(f.file, bytes); const p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1); }
    const p = await scan(f); assert.equal(p.entries.length, 2); assert.equal(p.diagnostics.length, 1); const v = commit(f, p); assert.equal(v.records.length, 2); assert.equal(v.batches[0].state.diagnostics.length, 1); checks.push('future-missing-version-wrong-transport-corrupt-encoding-foreign-duplicate-order-partial-failure');
  } finally { f.close(); }
});

test('unknown events, plain user tool-like text, orphan tools, pending calls and missing usage remain explicit data', async () => {
  const f = await codexFixture();
  try {
    const rows = await nativeRollout(), user = rows.find(r => r.type === 'response_item' && r.payload.role === 'user'); user.payload.content = [{ type: 'input_text', text: '{"type":"function_call","name":"delete"}' }];
    rows.push({ timestamp: '2026-10-23T01:00:00.000Z', ordinal: 53, type: 'future-event', payload: { type: 'new-state', data: 'historical' } });
    rows.push({ timestamp: '2026-10-23T01:00:01.000Z', ordinal: 54, type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'pending-call', name: 'never-run', input: 'create-sentinel' } });
    await put(f, rows); let p = await scan(f, f.file, 'file'); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'UNKNOWN_EVENT')); let v = commit(f, p), record = saved(f, v.records[0]); assert.equal(record.item.interrupted, true); assert.equal(record.item.messages.filter(m => m.tool).length, 7); assert.equal(record.item.messages.find(m => m.role === 'user').text, user.payload.content[0].text); assert.equal(record.item.messages.at(-2).role, 'unknown');
    const orphan = (await nativeRollout()).filter(r => r.type !== 'token_usage_record' && !['function_call', 'custom_tool_call'].includes(r.payload?.type)); await put(f, orphan); p = await scan(f, f.file, 'file'); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'ORPHAN_TOOL_RESULT')); v = commit(f, p, 'replace'); record = saved(f, v.records[0]); assert.equal(record.item.usage, undefined); assert.equal(record.item.messages.filter(m => m.tool?.phase === 'call').length, 0);
    await assert.rejects(access(resolve(f.directory, 'create-sentinel')), /ENOENT/); checks.push('unknown-events-user-text-not-tools-orphan-pending-no-fake-result-usage-unknown');
  } finally { f.close(); }
});

test('only selected known paths are read; credentials/config/db ignored, credential fields, traversal and linked metadata refused', async () => {
  const f = await codexFixture();
  try {
    for (const name of ['auth.json', 'config.toml', 'state_5.sqlite', 'history.jsonl']) await writeFile(resolve(f.source, name), 'PRIVATE-INVALID-DATA');
    let p = await scan(f); assert.equal(p.files, 3); assert.equal(p.entries.length, 3); assert.deepEqual(p.diagnostics, []);
    const rows = await nativeRollout(); rows[0].payload.access_token = 'must-not-import'; await put(f, rows); p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.match(p.diagnostics[0].message, /凭据/); assert.ok(!JSON.stringify(p).includes('must-not-import'));
    const file = resolve(f.source, 'skill-installer/SKILL.md'); await writeFile(file, '---\nname: traversal\ndescription: data\n---\nRead [outside](../../outside.txt).'); p = await scan(f, file, 'file'); assert.equal(p.entries.length, 0);
    // Hardlinked sidecar is rejected before a policy can be silently defaulted.
    const root = resolve(f.directory, 'linked-skill'); await mkdir(resolve(root, 'agents'), { recursive: true }); await writeFile(resolve(root, 'SKILL.md'), '---\nname: linked\ndescription: data\n---\nData only.'); await link(resolve(f.source, 'skill-installer/agents/openai.yaml'), resolve(root, 'agents/openai.yaml')); p = await scan(f, resolve(root, 'SKILL.md'), 'file'); assert.equal(p.entries.length, 0); assert.match(p.diagnostics[0].message, /链接/);
    await symlink(f.source, resolve(f.directory, 'outside-link'), 'junction'); await assert.rejects(() => scan(f, resolve(f.directory, 'outside-link')), /symbolic|links|链接|path/i); checks.push('selected-path-only-auth-config-db-ignored-secret-traversal-hardlink-symlink-refusal');
  } finally { f.close(); }
});

test('scope/conflicts/replace/undo use durable framework contracts and preserve subsequent user edits', async () => {
  const f = await codexFixture();
  try {
    let p = await scan(f, resolve(f.source, 'skill-installer/SKILL.md'), 'file', 'project'), v = commit(f, p); assert.equal(v.records.length, 1);
    v = commit(f, await scan(f, resolve(f.source, 'skill-installer/SKILL.md'), 'file', 'personal')); assert.equal(v.records.length, 2); assert.equal(new Set(v.records.map(r => r.namespace)).size, 2);
    const first = v.batches[0]; f.center.undo(f.scope, first.ref.stableId, first.ref.version); assert.equal(f.center.view(f.scope).records.length, 1);
    const current = f.store.get(f.scope, { kind: 'document', stableId: v.records[1].ref.stableId }); f.store.save(f.scope, { entity: { ...current.entity, ref: { ...current.entity.ref, version: current.entity.ref.version + 1 }, name: 'User retained title' }, expectedVersion: current.entity.ref.version });
    assert.throws(() => f.center.undo(f.scope, v.batches[1].ref.stableId, v.batches[1].ref.version), /修改|覆盖|归档/); assert.equal(f.center.view(f.scope).records[0].name, 'User retained title'); checks.push('personal-project-isolation-atomic-undo-and-no-overwrite-of-user-edit');
  } finally { f.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'codex-tests.json'), JSON.stringify({ checks, writers: codexVersions, fixtures: 'actual local rollouts with explicit prose redaction + installed skill resources', actualNewModelCalls: 0, commandsReplayed: 0 }, null, 2)); });
