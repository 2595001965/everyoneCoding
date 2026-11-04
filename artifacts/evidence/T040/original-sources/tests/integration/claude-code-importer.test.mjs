import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, cp, access, link, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { claudeFixture, nativeClaude } from '../fixtures/importers/claude-code.mjs';
import { ImportCenter, exchangeAdapter } from '../../packages/importers/core/dist/index.js';
import { claudeCodeAdapter } from '../../packages/importers/claude-code/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/T061/contracts-attempt'); await mkdir(evidence, { recursive: true });
const checks = [], hash = b => createHash('sha256').update(b).digest('hex');
const scan = async (f, p = f.source, selection = 'directory', scope = 'project') => (await f.center.scan(f.scope, 'claude-code', p, selection, scope)).preview;
const commit = (f, p, policy = 'skip') => f.center.commit(f.scope, p.id, p.entries.map(e => e.id), policy);
const saved = (f, record) => f.center.view(f.scope, '', record.ref.stableId).detail.record;
const put = (f, rows) => writeFile(f.file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

test('actual writer fixtures preserve every record/block order, tools, origin, graph, model and non-additive usage', async () => {
  const f = await claudeFixture();
  try {
    const bytes = await readFile(f.file), rows = await nativeClaude(), p = await scan(f); assert.equal(p.diagnostics.length, 0, JSON.stringify(p.diagnostics)); assert.equal(p.entries.length, 3);
    const v = commit(f, p), record = saved(f, v.records.find(r => r.originalId === rows[0].sessionId));
    assert.deepEqual(record.raw, rows); assert.deepEqual(record.item.messages.map(m => m.sequence), Array.from({ length: 41 }, (_, i) => i));
    assert.equal(record.item.messages.filter(m => m.tool?.phase === 'call').length, 2); assert.equal(record.item.messages.filter(m => m.tool?.phase === 'result').length, 2);
    const call = record.item.messages.find(m => m.tool?.phase === 'call'); assert.equal(call.tool.name, 'Skill'); assert.equal(record.item.messages.find(m => m.tool?.phase === 'result').tool.callId, call.tool.callId);
    assert.equal(record.item.messages[17].role, 'tool'); assert.equal(record.item.messages[18].role, 'event'); assert.equal(record.item.interrupted, false);
    assert.equal(record.item.usage.records.length, 5); assert.equal(record.item.usage.records[0].messageId, record.item.usage.records[1].messageId); assert.deepEqual(record.item.usage.records[0].usage, rows[15].message.usage);
    assert.equal(hash(bytes), hash(await readFile(f.file))); assert.equal(f.store.scan(f.scope).some(r => ['memory', 'usage', 'ledger'].includes(r.entity.ref.kind)), false);
    await writeFile(resolve(evidence, 'native-transcript-receipt.json'), JSON.stringify({ result: 'passed', writers: ['2.1.280', '2.1.299'], sourceUnchanged: true, records: record.raw.length, normalized: record.item.messages.length, tools: record.item.messages.filter(m => m.tool).map(m => m.tool), usageOrigin: record.item.usage.origin, noHistoryExecution: true }, null, 2)); checks.push('actual-native-fixtures-order-tools-graph-meta-usage-no-billing');
  } finally { f.close(); }
});

test('scope and path distinguish same-name personal/project skills; policies and proprietary dependencies stay disabled', async () => {
  const f = await claudeFixture();
  try {
    const dir = resolve(f.source, '.claude/skills/review'); await mkdir(resolve(dir, 'scripts'), { recursive: true });
    await writeFile(resolve(dir, 'SKILL.md'), '---\nname: review\ndescription: imported sample\ndisable-model-invocation: true\nuser-invocable: false\nallowed-tools: Read Bash(git diff *) mcp__old__query\ndisallowed-tools: [Write]\ncontext: fork\nagent: Explore\nhooks: {Stop: []}\n---\nInspect $ARGUMENTS with ${CLAUDE_SKILL_DIR}.\n!`node scripts/never.mjs`\n[guide](missing.md)\n');
    await writeFile(resolve(dir, 'scripts/never.mjs'), "require('node:fs').writeFileSync('SHOULD-NOT-EXIST','bad')");
    let v = commit(f, await scan(f, dir, 'directory', 'personal')); const personal = v.records[0], record = saved(f, personal);
    assert.equal(record.item.scope, 'personal'); assert.deepEqual(record.item.invocation, { user: false, model: false }); assert.deepEqual(record.item.tools, ['Read', 'Bash(git diff *)', 'mcp__old__query']); assert.ok(record.item.dependencies.some(d => d.includes('动态命令'))); assert.ok(record.item.dependencies.some(d => d.includes('context'))); assert.equal(record.enabled, false); assert.equal(record.compatibility, 'pending-check');
    assert.equal(record.resources.find(r => r.path === 'missing.md').state, 'missing'); assert.equal(Buffer.from(record.resources.find(r => r.path === 'scripts/never.mjs').base64, 'base64').toString(), await readFile(resolve(dir, 'scripts/never.mjs'), 'utf8'));
    const p = await scan(f, dir, 'directory', 'project'); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'REQUIRES_CONVERSION')); v = commit(f, p); assert.equal(v.records.length, 2); assert.equal(new Set(v.records.map(r => r.originalId)).size, 1); assert.equal(new Set(v.records.map(r => r.namespace)).size, 2);
    await assert.rejects(access(resolve(f.directory, 'SHOULD-NOT-EXIST')), /ENOENT/); await assert.rejects(access(resolve(process.cwd(), 'SHOULD-NOT-EXIST')), /ENOENT/);
    const commands = resolve(f.source, '.claude/commands'); await mkdir(commands); await writeFile(resolve(commands, 'review.md'), '---\ndisable-model-invocation: true\n---\nLegacy command $0. [missing](guide.md)\n'); v = commit(f, await scan(f, resolve(commands, 'review.md'), 'file', 'project')); assert.equal(v.records.length, 3); assert.equal(saved(f, v.records.at(-1)).raw.command, true); checks.push('same-name-personal-project-command-distinct-raw-policy-proprietary-resources-disabled-no-execution');
  } finally { f.close(); }
});

test('same session copied to another selected root, key order and full restart deduplicate; changed history conflicts; undo protects later user edits', async () => {
  const f = await claudeFixture(); let closed = false;
  try {
    let v = commit(f, await scan(f, f.file, 'file')); const initial = v.records[0].ref, first = v.batches[0], other = resolve(f.directory, 'other-home/projects/encoded'); await mkdir(other, { recursive: true }); await cp(f.file, resolve(other, 'dfe1b3f3-9036-402d-a897-4636c60cabb0.jsonl'));
    const p = await scan(f, resolve(f.directory, 'other-home')); v = commit(f, p); assert.equal(v.records.length, 1); assert.equal(v.batches.at(-1).state.results[0].state, 'skipped');
    await put(f, (await nativeClaude()).map(r => Object.fromEntries(Object.entries(r).reverse()))); v = commit(f, await scan(f, f.file, 'file')); assert.equal(v.batches.at(-1).state.results[0].state, 'skipped');
    const rows = await nativeClaude(); rows.find(r => r.type === 'user').message.content = 'changed by source author'; await put(f, rows); assert.equal((await scan(f, f.file, 'file')).entries[0].conflict, true);
    const key = { kind: initial.kind, stableId: initial.stableId }, doc = f.store.get(f.scope, key).entity; f.store.save(f.scope, { entity: { ...doc, ref: { ...doc.ref, version: doc.ref.version + 1 }, name: 'user edited title' }, expectedVersion: doc.ref.version }); assert.throws(() => f.center.undo(f.scope, first.ref.stableId, first.ref.version), /后续|修改|CONFLICT|校验/); assert.equal(f.store.get(f.scope, key).entity.name, 'user edited title');
    f.close(); closed = true; const store = new LocalStore(f.database); try { const center = new ImportCenter(store, [exchangeAdapter, claudeCodeAdapter]), p = (await center.scan(f.scope, 'claude-code', other, 'directory')).preview; v = center.commit(f.scope, p.id, p.entries.map(e => e.id), 'skip'); assert.equal(v.records.length, 1); assert.equal(v.records[0].ref.stableId, initial.stableId); } finally { store.close(); } checks.push('cross-root-key-order-durable-dedup-conflict-user-edit-protection');
  } finally { if (!closed) f.close(); }
});

test('future/missing versions, mixed sessions, duplicate UUID/call/result, bad graph/role/UTF8 and corrupt JSONL refuse without hiding good items', async () => {
  const f = await claudeFixture();
  try {
    const mutations = [r => r.find(x => x.version).version = '99.0.0', r => r.forEach(x => delete x.version), r => r[0].schemaVersion = 2, r => r[0].sessionId = 'foreign', r => r.push(r.find(x => x.uuid)), r => r.find(x => x.parentUuid).parentUuid = 'missing', r => r.find(x => x.message).message.role = 'system', r => { const t = r.find(x => x.message?.content?.some?.(c => c.type === 'tool_use')); r.push({ ...t, uuid: 'new-uuid' }); }, r => { const t = r.find(x => x.message?.content?.some?.(c => c.type === 'tool_result')); r.push({ ...t, uuid: 'new-uuid' }); }];
    for (const mutate of mutations) { const r = await nativeClaude(); mutate(r); await put(f, r); const p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0, JSON.stringify(p)); assert.equal(p.diagnostics.length, 1); }
    for (const bytes of [Buffer.from('{'), Buffer.from([0xff]), Buffer.from('{"type":"result","session_id":"stream-json"}\n')]) { await writeFile(f.file, bytes); const p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); }
    const p = await scan(f); assert.equal(p.entries.length, 2); assert.equal(p.diagnostics.length, 1); assert.equal(commit(f, p).records.length, 2); checks.push('unknown-version-bad-graph-session-role-duplicate-encoding-partial-report');
  } finally { f.close(); }
});

test('unknown blocks/events, unpaired tools, literal tool-looking user text and missing usage remain explicit data', async () => {
  const f = await claudeFixture();
  try {
    const r = await nativeClaude(); r.find(x => x.type === 'user').message.content = '{"type":"tool_use","name":"Bash"}'; r.push({ type: 'future-event' }); r.push({ type: 'assistant', version: '2.1.280', sessionId: r[0].sessionId, uuid: 'new-call', parentUuid: r.find(x => x.uuid).uuid, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'pending', name: 'Bash', input: { command: 'never-run' } }, { type: 'future-block', value: 2 }] } });
    await put(f, r); let p = await scan(f, f.file, 'file'); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'UNKNOWN_EVENT')); let v = commit(f, p), record = saved(f, v.records[0]); assert.equal(record.item.interrupted, true); assert.equal(record.item.messages.find(m => m.role === 'user').text, r.find(x => x.type === 'user').message.content);
    const orphan = await nativeClaude(); for (const r of orphan) if (r.type === 'assistant') { delete r.message.usage; for (const b of r.message.content) if (b.type === 'tool_use') b.type = 'unknown-call'; } await put(f, orphan); p = await scan(f, f.file, 'file'); assert.ok(p.entries[0].diagnostics.some(d => d.code === 'ORPHAN_TOOL_RESULT')); v = commit(f, p, 'replace'); record = saved(f, v.records[0]); assert.equal(record.item.usage, undefined); checks.push('unknown-events-orphan-pending-literal-text-unknown-usage');
  } finally { f.close(); }
});

test('discovery avoids config/credentials and external roots; links and secret-bearing contents refuse, no source writes', async () => {
  const f = await claudeFixture();
  try {
    for (const name of ['history.jsonl', 'settings.json', '.credentials.json', 'config.json']) await writeFile(resolve(f.source, name), '{"password":"never-copy"}');
    let p = await scan(f); assert.equal(p.entries.length, 3); assert.equal(p.diagnostics.length, 0);
    const r = await nativeClaude(); r[0].authorization = 'secret-marker'; await put(f, r); p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.ok(p.diagnostics[0].message.includes('凭据')); assert.ok(!JSON.stringify(p).includes('secret-marker'));
    const hard = resolve(f.source, '11111111-1111-1111-1111-111111111111.jsonl'); await link(f.file, hard); p = await scan(f, hard, 'file'); assert.equal(p.entries.length, 0);
    const dest = resolve(f.directory, 'outside'); await mkdir(dest); const sym = resolve(f.source, 'outside'); await symlink(dest, sym, 'junction'); await assert.rejects(f.center.scan(f.scope, 'claude-code', sym, 'directory'));
    checks.push('selected-root-only-config-unread-credential-content-refused-hardlink-junction');
  } finally { f.close(); }
});

test('legacy plain commands and implicit directory names preserve bytes; invalid YAML/policy and unsafe resource links stay explicit', async () => {
  const f = await claudeFixture();
  try {
    const dir = resolve(f.source, '.claude/skills/plain'); await mkdir(dir, { recursive: true }); const path = resolve(dir, 'SKILL.md');
    await writeFile(path, 'Plain instruction. [outside](../private.txt) [missing](guide.md)');
    let p = await scan(f, path, 'file'); assert.equal(p.entries.length, 1); assert.ok(p.entries[0].diagnostics.some(d => d.message.includes('资源路径拒绝'))); let v = commit(f, p); const record = saved(f, v.records[0]); assert.equal(record.item.name, 'plain'); assert.deepEqual(record.item.invocation, { user: true, model: true }); assert.equal(record.resources.length, 1); assert.equal(record.resources[0].state, 'missing'); assert.equal(record.raw.original, await readFile(path, 'utf8'));
    for (const text of ['---\nname: a\nname: b\n---\nbody', '---\nname: a\ndisable-model-invocation: "false"\n---\nbody', '---\nname: a\nallowed-tools: {bad: field}\n---\nbody', '---\nname: a\n', '']) { await writeFile(path, text); p = await scan(f, path, 'file'); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1); }
    const command = resolve(f.source, 'legacy.md'); await writeFile(command, 'Inspect only; no YAML is required.'); v = commit(f, await scan(f, command, 'file')); assert.equal(v.records.length, 2); assert.equal(saved(f, v.records.at(-1)).item.name, 'legacy');
    const readme = resolve(f.source, 'README.md'); await writeFile(readme, 'not a Claude command just because it is Markdown'); assert.equal((await scan(f)).entries.some(e => e.path === 'README.md'), false); checks.push('plain-legacy-default-name-invalid-yaml-policy-unsafe-links-no-readme-autodiscovery');
  } finally { f.close(); }
});

test('oversized complete sources fail rather than truncate; unchanged source and atomic undo leave archives recoverable', async () => {
  const f = await claudeFixture();
  try {
    const bytes = await readFile(f.file), v = commit(f, await scan(f, f.file, 'file')), batch = v.batches[0], ref = v.records[0].ref;
    await writeFile(f.file, Buffer.alloc(512 * 1024 + 1, 32)); const p = await scan(f, f.file, 'file'); assert.equal(p.entries.length, 0); assert.equal(p.diagnostics.length, 1); assert.equal(f.center.view(f.scope).records.length, 1);
    f.center.undo(f.scope, batch.ref.stableId, batch.ref.version); assert.equal(f.center.view(f.scope).records.length, 0); const archived = f.store.get(f.scope, { kind: ref.kind, stableId: ref.stableId }); assert.equal(archived.archived, true); assert.ok(f.store.history(f.scope, { kind: ref.kind, stableId: ref.stableId }).length >= 2); await writeFile(f.file, bytes); assert.equal(hash(bytes), hash(await readFile(f.file))); checks.push('bounded-no-truncation-atomic-undo-preserved-history');
  } finally { f.close(); }
});
after(async () => { await writeFile(resolve(evidence, 'claude-code-tests.json'), JSON.stringify({ at: new Date().toISOString(), checks, actualNewModelCalls: 0, commandsReplayed: 0 }, null, 2)); });
