import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { applyExtraction, prepareExtraction, classificationSchema, parseClassification, executeExtraction, extractionCommand } from '../../packages/memory/dist/extraction/index.js';
import { AgentRuntime } from '../../packages/agent-runtime/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { sample, serverFixture, send } from '../fixtures/agent.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve('artifacts/evidence/current/memory-extraction'); await mkdir(evidence, { recursive: true });
const results = [];
function decision(quote, category = 'long_term', extras = {}) { return { quote, start: 0, end: quote.length, category, intent: category === 'long_term' ? 'cross_project' : category === 'review' ? 'ambiguous' : 'scoped', reason: '明确协议校验样本，不代表真实模型分类', objects: [], conflicts: [], ...extras }; }
const output = (...decisions) => ({ schemaVersion: 1, decisions });
function anchor(f, content, messageIndex = 0, sessionId = createStableId()) { return { source: { ...f.scope, kind: 'agent', stableId: f.agentId, version: 1 }, sessionId, messageIndex, role: 'user', content }; }
async function fixture() {
  await mkdir('artifacts/runtime', { recursive: true }); const directory = await mkdtemp(resolve('artifacts/runtime/T019-contract-'));
  const store = new LocalStore(resolve(directory, 'local.sqlite')), identity = store.createIdentity('自动记忆验证'), project = store.createProject(identity.ref.stableId, '当前项目'), scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, agentId = createStableId();
  const model = { providerId: createStableId(), modelId: 'contract', endpointType: 'openai-responses', configVersion: 1 };
  store.save(scope, { expectedVersion: 0, entity: { schemaVersion: 1, ref: { ...scope, kind: 'agent', stableId: agentId, version: 1 }, name: '真实持久来源', model, status: 'idle' } });
  return { store, scope, agentId, center: new MemoryCenter(store), directory };
}
async function check(name, work) { await test(name, async () => { const f = await fixture(); try { await work(f); results.push({ name, result: 'passed' }); } finally { f.store.close(); } }); }
await check('anchored clear global and project rules, ambiguity and real page targets retain exact provenance and scope', f => {
  for (const [content, category] of [['以后使用中文注释', 'long_term'], ['此项目使用蓝色', 'project'], ['颜色也许用蓝色吧', 'review']]) {
    const a = anchor(f, content), applied = applyExtraction(f.center, f.scope, a, output(decision(content, category)));
    const memory = f.center.read(f.scope, applied.memoryIds[0]).memory; assert.equal(memory.body, content); assert.equal(memory.category, category === 'review' ? 'project' : category); assert.equal(memory.status, category === 'review' ? 'candidate' : 'active');
    const provenance = memory.memoryInfo.provenance[0]; assert.equal(provenance.source.stableId, f.agentId); assert.equal(provenance.extraction.sessionId, a.sessionId); assert.equal(provenance.extraction.messageIndex, 0); assert.equal(provenance.extraction.messageHash.length, 64);
  }
  assert.equal(f.center.applicable(f.scope).length, 2);
  const other = f.store.createProject(f.scope.identityId, '另一项目'), b = { ...f.scope, projectId: other.ref.stableId };
  assert.equal(f.center.applicable(b).length, 1); const shared = f.center.applicable(b)[0].memory; assert.equal(shared.memoryInfo.provenance[0].source, undefined); assert.equal(shared.memoryInfo.provenance[0].extraction, undefined);
  const page = { schemaVersion: 1, ref: { ...f.scope, kind: 'page', stableId: createStableId(), version: 1 }, name: '详情', route: '/detail', target: 'web' }; f.store.save(f.scope, { entity: page, expectedVersion: 0 });
  const content = '此详情页使用蓝色'; const applied = applyExtraction(f.center, f.scope, anchor(f, content), output(decision(content, 'page', { objects: [page.ref] })));
  const beforeDuplicate = f.store.revision(f.scope); assert.throws(() => applyExtraction(f.center, f.scope, anchor(f, content), output(decision(content, 'page', { objects: [page.ref, page.ref] }))), /重复/); assert.equal(f.store.revision(f.scope), beforeDuplicate);
  assert.equal(f.center.applicable(f.scope).length, 2); assert.equal(f.center.applicable(f.scope, [page.ref]).length, 3); assert.equal(f.center.read(f.scope, applied.memoryIds[0]).memory.objects[0].stableId, page.ref.stableId);
});
await check('malformed output, ungrounded quotes, fabricated targets, tool provenance and unsafe classifications cannot commit a partial batch', f => {
  const strict = JSON.stringify(output(decision('以后使用中文注释'))); assert.deepEqual(parseClassification(strict), parseClassification('```json\n' + strict + '\n```'));
  for (const invalid of ['结果如下\n' + strict, '```json\n' + strict, '```json\n' + strict + '\n```\n这是说明', '```json\n' + strict + '\n```\n```json\n' + strict + '\n```']) assert.throws(() => parseClassification(invalid));
  const a = anchor(f, '以后使用中文注释'), revision = f.store.revision(f.scope), globalRevision = f.store.revision({ identityId: f.scope.identityId, projectId: null });
  for (const malformed of [{ schemaVersion: 2, decisions: [] }, output({ ...decision(a.content), extra: true }), output(decision('AI补出的需求')), output(decision(a.content, 'long_term', { intent: 'scoped' })), output(decision(a.content, 'project', { intent: 'temporary' })), output(decision(a.content, 'project', { intent: 'inference' })), output(decision(a.content, 'project', { intent: 'quoted' })), output(decision(a.content, 'page')), output(decision(a.content), decision('不存在的第二项', 'project'))]) assert.throws(() => applyExtraction(f.center, f.scope, a, malformed));
  assert.throws(() => prepareExtraction(f.center, f.scope, { ...a, role: 'tool' })); assert.throws(() => prepareExtraction(f.center, f.scope, { ...a, source: { ...a.source, stableId: createStableId() } }));
  assert.throws(() => applyExtraction(f.center, f.scope, a, output(decision(a.content, 'long_term', { end: a.content.length + 1 }))), /越界/);
  assert.throws(() => applyExtraction(f.center, f.scope, a, output(decision(a.content, 'long_term', { end: 100000 }))), /越界/);
  const noCoordinates = decision(a.content); delete noCoordinates.start; delete noCoordinates.end;
  assert.throws(() => applyExtraction(f.center, f.scope, { ...a, content: a.content + '；' + a.content }, output(noCoordinates)), /重复/);
  assert.throws(() => applyExtraction(f.center, f.scope, a, output({ ...noCoordinates, start: 0 })), /成对/);
  for (const text of ['密码: never-store-this', 'API_KEY=private-value', 'Bearer abcdefghijklmnop']) assert.throws(() => prepareExtraction(f.center, f.scope, anchor(f, text)), /Credential-like/);
  assert.equal(f.store.revision(f.scope), revision); assert.equal(f.store.revision({ identityId: f.scope.identityId, projectId: null }), globalRevision);
  assert.equal(f.center.execute(f.scope, { action: 'list' }).memories.length, 0); assert.throws(() => classificationSchema.parse({ schemaVersion: 1, decisions: [], unknown: 'field' }));
  const saved = applyExtraction(f.center, f.scope, a, output(noCoordinates)); const provenance = f.center.read(f.scope, saved.memoryIds[0]).memory.memoryInfo.provenance[0]; assert.equal(provenance.extraction.start, 0); assert.equal(provenance.extraction.end, a.content.length);
});
await check('persistent receipts, exact content duplicates, undo, exclusions and policy changes prevent replay or context resurrection', f => {
  const content = '以后使用中文注释', a = anchor(f, content), request = output(decision(content)); const first = applyExtraction(f.center, f.scope, a, request);
  assert.deepEqual(applyExtraction(f.center, f.scope, a, request).memoryIds, first.memoryIds);
  assert.deepEqual(applyExtraction(f.center, f.scope, anchor(f, content), request).memoryIds, first.memoryIds); assert.equal(f.center.execute(f.scope, { action: 'list' }).memories.length, 1);
  let evolved = f.center.read(f.scope, first.memoryIds[0]).memory;
  for (let i = 0; i < 105; i++) evolved = f.center.execute(f.scope, { action: 'edit', id: evolved.ref.stableId, expectedVersion: evolved.ref.version, name: evolved.name, body: evolved.body, objects: [], reason: '长期编辑历史' }).current.memory;
  evolved = f.center.execute(f.scope, { action: 'confirm', id: evolved.ref.stableId, expectedVersion: evolved.ref.version }).current.memory;
  assert.ok(!evolved.memoryInfo.provenance.some(p => p.operation === 'automatic')); assert.equal(f.center.read(f.scope, evolved.ref.stableId).automatic, true);
  const otherProject = f.store.createProject(f.scope.identityId, '其他项目'); const crossScope = { ...f.scope, projectId: otherProject.ref.stableId };
  assert.equal(f.center.read(crossScope, evolved.ref.stableId).memory.source, undefined); assert.equal(f.center.read(crossScope, evolved.ref.stableId).automatic, true);
  let policy = f.center.policy(f.scope); f.center.execute(f.scope, { action: 'policy', expectedVersion: policy.policyVersion, policy: { ...policy.policy, autoLongTerm: false } });
  assert.equal(f.center.applicable(f.scope).length, 0); assert.equal(f.center.applicable(crossScope).length, 0); assert.equal(prepareExtraction(f.center, f.scope, a).allowed, false);
  assert.equal(applyExtraction(f.center, f.scope, anchor(f, '以后使用英文注释'), output(decision('以后使用英文注释'))).state, 'skipped');
  policy = f.center.policy(f.scope); f.center.execute(f.scope, { action: 'policy', expectedVersion: policy.policyVersion, policy: { ...policy.policy, autoLongTerm: true } });
  let m = f.center.read(f.scope, first.memoryIds[0]).memory; f.center.execute(f.scope, { action: 'delete', id: m.ref.stableId, expectedVersion: m.ref.version, reason: '撤销自动写入' });
  assert.equal(f.center.applicable(f.scope).length, 0); assert.deepEqual(applyExtraction(f.center, f.scope, a, request).memoryIds, first.memoryIds); assert.equal(f.center.read(f.scope, m.ref.stableId).state, 'deleted');
  const reopened = new LocalStore(resolve(f.directory, 'local.sqlite')); try { const center = new MemoryCenter(reopened); assert.deepEqual(applyExtraction(center, f.scope, a, request).memoryIds, first.memoryIds); assert.equal(center.applicable(f.scope).length, 0); } finally { reopened.close(); }
  m = f.center.read(f.scope, m.ref.stableId).memory; f.store.archive({ identityId: f.scope.identityId, projectId: null }, { kind: 'memory', stableId: m.ref.stableId }, m.ref.version, true); assert.deepEqual(applyExtraction(f.center, f.scope, a, request).memoryIds, first.memoryIds);
});
await check('versioned semantic conflict references keep the old rule and require explicit resolution or a narrowed scope', f => {
  const a = anchor(f, '以后使用中文注释'), first = applyExtraction(f.center, f.scope, a, output(decision(a.content))); let old = f.center.read(f.scope, first.memoryIds[0]).memory;
  const b = anchor(f, '以后使用英文注释'), second = applyExtraction(f.center, f.scope, b, output(decision(b.content, 'long_term', { conflicts: [old.ref] }))); const candidate = f.center.read(f.scope, second.memoryIds[0]).memory;
  assert.equal(candidate.status, 'candidate'); assert.equal(f.center.applicable(f.scope)[0].memory.body, a.content);
  assert.throws(() => f.center.execute(f.scope, { action: 'confirm', id: candidate.ref.stableId, expectedVersion: candidate.ref.version }), /相互矛盾/);
  const result = f.center.execute(f.scope, { action: 'resolve-conflict', id: old.ref.stableId, expectedVersion: old.ref.version, otherId: candidate.ref.stableId, otherVersion: candidate.ref.version, choice: 'overwrite', body: '', reason: '用户采用新规则' }); old = result.current.memory;
  old = f.center.execute(f.scope, { action: 'confirm', id: old.ref.stableId, expectedVersion: old.ref.version }).current.memory; assert.equal(old.body, b.content); assert.equal(f.center.read(f.scope, candidate.ref.stableId).state, 'archived');
  const limit = f.center.execute(f.scope, { action: 'limit-scope', id: old.ref.stableId, expectedVersion: old.ref.version, category: 'project', objects: [], reason: '仅当前项目需要英文注释' }).current.memory;
  assert.equal(limit.category, 'project'); assert.equal(f.center.read(f.scope, old.ref.stableId).state, 'archived');
  f.center.execute(f.scope, { action: 'confirm', id: limit.ref.stableId, expectedVersion: limit.ref.version });
  const other = f.store.createProject(f.scope.identityId, '无关项目'); assert.equal(f.center.applicable({ ...f.scope, projectId: other.ref.stableId }).length, 0);
  assert.equal(executeExtraction(f.center, { ...f.scope, projectId: other.ref.stableId }, extractionCommand(f.scope, { action: 'prepare', anchor: a })).ok, false);
});
await test('actual Agent HTTP classifier, persistent requests and SQLite writes never classify assistant/tool text, replay or repeat cancelled calls', async () => {
  let mode = 'success'; const server = await serverFixture(({ response, endpoint, body }) => {
    const system = endpoint === 'openai-responses' ? body.input.find(item => item.role === 'system')?.content : endpoint === 'openai-chat' ? body.messages[0]?.content : body.system[0]?.text;
    if (!system?.includes('EveryoneCode memory extraction v1')) { send(response, endpoint, { text: 'AI推测：以后所有项目使用红色' }); return; }
    if (mode === 'wait') { response.writeHead(200, { 'content-type': 'text/event-stream' }); return; }
    const user = endpoint === 'openai-responses' ? body.input.find(item => item.role === 'user').content : endpoint === 'openai-chat' ? body.messages[1].content : body.messages[0].content[0].text;
    const content = JSON.parse(typeof user === 'string' ? user : user[0].text).userMessage;
    send(response, endpoint, { text: mode === 'invalid' ? 'not-json' : JSON.stringify(output(decision(content))), duplicate: endpoint === 'openai-responses' });
  });
  try { for (const endpoint of ['openai-chat', 'openai-responses', 'anthropic-messages']) {
    const f = await sample(server.address, endpoint); const center = new MemoryCenter(f.local);
    f.dependencies.memory = async (scope, request) => request.action === 'prepare' ? prepareExtraction(center, scope, request.anchor) : applyExtraction(center, scope, request.anchor, request.classification);
    try {
      const id = await f.start('以后使用中文注释'); await f.runtime.settled(f.scope, id); let s = await f.runtime.read(f.scope, id);
      assert.equal(s.state, 'completed'); assert.equal(s.calls.length, 2); assert.equal(s.memoryExtractions[0].state, 'written'); assert.equal(center.applicable(f.scope).length, 1);
      assert.equal(s.calls[1].usageContext.accounting.sessionId, id); assert.equal(new Set(s.calls.map(call => call.logicalRequestId)).size, 2);
      const lastRequest = server.seen.at(-1).body; assert.ok(!JSON.stringify(lastRequest).includes('AI推测：')); assert.equal(lastRequest.tools?.length ?? 0, 0);
      const count = server.seen.length; const replay = await f.runtime.execute(f.command({ action: 'start', sessionId: id, model: f.model, message: '以后使用中文注释' }), f.scope); assert.equal(replay.ok, true); await f.runtime.settled(f.scope, id); assert.equal(server.seen.length, count);
      const m = center.applicable(f.scope)[0].memory; center.execute(f.scope, { action: 'delete', id: m.ref.stableId, expectedVersion: m.ref.version, reason: '用户撤销' });
      await f.control(id, 'extract-memory'); await f.runtime.settled(f.scope, id); assert.equal(server.seen.length, count); assert.equal(center.applicable(f.scope).length, 0);
      const reopened = new AgentRuntime(f.journal, f.dependencies); assert.equal((await reopened.read(f.scope, id)).memoryExtractions[0].state, 'written'); assert.equal(center.applicable(f.scope).length, 0);
      const memoryOnly = createStableId(), beforeOnly = server.seen.length; const only = await f.runtime.execute(f.command({ action: 'start-memory', sessionId: memoryOnly, model: f.model, message: '以后代码保持简洁' }), f.scope); assert.equal(only.ok, true); await f.runtime.settled(f.scope, memoryOnly);
      const onlySession = await f.runtime.read(f.scope, memoryOnly); assert.equal(onlySession.mode, 'memory'); assert.equal(onlySession.calls.length, 1); assert.equal(onlySession.tools.length, 0); assert.equal(onlySession.messages.length, 1); assert.equal(server.seen.length, beforeOnly + 1);
      await f.control(memoryOnly, 'append', { message: '以后函数保持简短' }); await f.runtime.settled(f.scope, memoryOnly); const appended = await f.runtime.read(f.scope, memoryOnly); assert.equal(appended.calls.length, 2); assert.equal(appended.messages.length, 2); assert.equal(appended.tools.length, 0); assert.equal(appended.memoryExtractions.length, 2);
      assert.equal((await f.runtime.execute(f.command({ action: 'start', sessionId: memoryOnly, model: f.model, message: '以后代码保持简洁' }), f.scope)).ok, false);
      const onlyMemory = center.read(f.scope, onlySession.memoryExtractions[0].memoryIds[0]).memory; center.execute(f.scope, { action: 'delete', id: onlyMemory.ref.stableId, expectedVersion: onlyMemory.ref.version, reason: '结束独立分类测试' });
      const extraMemory = center.read(f.scope, appended.memoryExtractions[1].memoryIds[0]).memory; center.execute(f.scope, { action: 'delete', id: extraMemory.ref.stableId, expectedVersion: extraMemory.ref.version, reason: '结束追加分类测试' });
      mode = 'invalid'; const invalidId = await f.start('以后使用英文注释'); await f.runtime.settled(f.scope, invalidId); s = await f.runtime.read(f.scope, invalidId); assert.equal(s.memoryExtractions[0].state, 'failed'); assert.equal(center.applicable(f.scope).length, 0);
      const invalidOnlyId = createStableId(); await f.runtime.execute(f.command({ action: 'start-memory', sessionId: invalidOnlyId, model: f.model, message: '以后使用可读变量' }), f.scope); await f.runtime.settled(f.scope, invalidOnlyId); assert.equal((await f.runtime.read(f.scope, invalidOnlyId)).state, 'failed'); assert.equal(center.applicable(f.scope).length, 0);
      mode = 'success'; const policy = center.policy(f.scope); center.execute(f.scope, { action: 'policy', expectedVersion: policy.policyVersion, policy: { ...policy.policy, autoLongTerm: false } });
      const beforeDisabled = server.seen.length, disabled = await f.start('以后使用英文注释'); await f.runtime.settled(f.scope, disabled); assert.equal(server.seen.length, beforeDisabled + 1); assert.equal((await f.runtime.read(f.scope, disabled)).memoryExtractions[0].state, 'skipped');
      results.push({ name: 'Agent classifier HTTP/SQLite lifecycle ' + endpoint, result: 'passed' });
    } finally { await f.close(); }
  } } finally { await server.close(); }
});
await test('OpenAI classifier with no configured output limit sends no invented limit and records unknown reservation', async () => {
  const server = await serverFixture(({ response, endpoint, body }) => {
    const extraction = body.input[0].content.includes('EveryoneCode memory extraction v1');
    send(response, endpoint, { text: extraction ? JSON.stringify(output(decision('以后使用中文注释'))) : '已收到用户需求' });
  }); const f = await sample(server.address, 'openai-responses');
  const center = new MemoryCenter(f.local), resolveModel = f.dependencies.resolve;
  f.dependencies.resolve = async (...args) => { const snapshot = await resolveModel(...args); snapshot.provider.settings.parameters = {}; return snapshot; };
  f.dependencies.memory = async (scope, request) => request.action === 'prepare' ? prepareExtraction(center, scope, request.anchor) : applyExtraction(center, scope, request.anchor, request.classification);
  try { const id = await f.start('以后使用中文注释'); await f.runtime.settled(f.scope, id); const session = await f.runtime.read(f.scope, id); assert.equal(session.memoryExtractions[0].state, 'written'); assert.equal(session.calls[1].usageContext.reservedOutput.status, 'unknown'); assert.equal(server.seen.at(-1).body.max_output_tokens, undefined); results.push({ name: 'OpenAI missing output limit remains unknown in actual classifier request/record', result: 'passed' }); }
  finally { await f.close(); await server.close(); }
});
await writeFile(resolve(evidence, 'memory-extraction-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results, note: 'Fixed structured protocol samples validate persistence/HTTP/safety only. Real semantic decisions are validated by the separate external run.' }, null, 2));
