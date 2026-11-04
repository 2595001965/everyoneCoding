import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { ContextCenter, contextText } from '../../packages/context/dist/index.js';
import { AgentRuntime, agentCommand } from '../../packages/agent-runtime/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { sample, serverFixture, send } from '../fixtures/agent.mjs';
for (const endpoint of ['openai-chat', 'openai-responses', 'anthropic-messages']) await test('actual ' + endpoint + ' HTTP receives fixed sources and snapshot journal; missing snapshot/budget blocks before request', async () => {
  const server = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: '明确协议响应；不是外部模型验证' })); const f = await sample(server.address, endpoint), center = new ContextCenter(f.local, resolve(f.directory, 'contexts'));
  const runtime = new AgentRuntime(resolve(f.directory, 'context-sessions'), { ...f.dependencies, context: async (scope, id) => { const s = await center.read(scope, id); await center.validate(scope, s); return s; } });
  const instruction = '核对当前项目代码引用'; const options = { instruction, query: '', budget: 32768, reservedOutput: 4096, add: [], pin: [], exclude: [], decisions: [] };
  const run = async contextId => { const id = createStableId(), result = await runtime.execute(agentCommand(f.scope, { action: 'start', sessionId: id, model: f.model, message: instruction, ...(contextId ? { contextId } : {}) }), f.scope); if (result.ok) await runtime.settled(f.scope, id); return { result, session: await runtime.read(f.scope, id) }; };
  try {
    assert.equal((await run()).result.ok, false); assert.equal(server.seen.length, 0);
    const low = await center.prepare(f.scope, createStableId(), { ...options, budget: 256 }); assert.equal((await run(low.id)).result.ok, false); assert.equal(server.seen.length, 0);
    const s = await center.prepare(f.scope, createStableId(), options), { result, session } = await run(s.id); assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(session.state, 'completed', session.reason); assert.equal(server.seen.length, 1);
    assert.ok(JSON.stringify(server.seen[0].body).includes('scoped-source-data')); assert.equal(session.context.hash, s.hash); assert.equal(session.contextHistory.length, 1); assert.equal(contextText(session.context), contextText(s));
    const rebuilt = new AgentRuntime(resolve(f.directory, 'context-sessions'), f.dependencies); assert.deepEqual((await rebuilt.read(f.scope, session.sessionId)).context, s);
    const actualEnvelope = session.events.find(e => e.data?.estimatedInputTokens)?.data.estimatedInputTokens;
    const over = await center.prepare(f.scope, createStableId(), { ...options, budget: actualEnvelope + 1024 - 1, reservedOutput: 1024 });
    assert.equal(over.status, 'ready');
    // The fixed sources fit; the observed serialized tool envelope is one Token above this budget.
    const blocked = await run(over.id); assert.equal(blocked.session.state, 'failed'); assert.equal(blocked.session.calls.length, 0); assert.match(blocked.session.reason, /超过固定预算/); assert.equal(server.seen.length, 1);
  } finally { await runtime.close(); await f.close(); await server.close(); }
});
await test('excluded code paths cannot re-enter through automatic file read or broad search', async () => {
  let turn = 0; const server = await serverFixture(({ response, endpoint }) => send(response, endpoint, turn++ === 0 ? { calls: [{ id: 'read-excluded', name: 'read_file', args: { path: 'main.ts' } }, { id: 'search-excluded', name: 'search', args: { query: '文件' } }] } : { text: '已记录拒绝' }));
  const f = await sample(server.address), center = new ContextCenter(f.local, resolve(f.directory, 'contexts')); const symbol = { schemaVersion: 1, ref: { ...f.scope, stableId: createStableId(), version: 1, kind: 'symbol' }, name: '排除源码', source: { adapter: 'typescript', adapterVersion: '1', path: 'main.ts', revision: 'unknown', confidence: 'unavailable', reason: '手工未映射引用' } }; f.local.save(f.scope, { entity: symbol, expectedVersion: 0 });
  const message = '不得重新加入排除源码'; const s = await center.prepare(f.scope, createStableId(), { instruction: message, query: '', budget: 32768, reservedOutput: 4096, add: [], pin: [], exclude: [symbol.ref], decisions: [] });
  const runtime = new AgentRuntime(resolve(f.directory, 'context-sessions'), { ...f.dependencies, context: async () => s });
  try { const id = createStableId(); const result = await runtime.execute(agentCommand(f.scope, { action: 'start', sessionId: id, model: f.model, message, contextId: s.id }), f.scope); assert.equal(result.ok, true); await runtime.settled(f.scope, id); const session = await runtime.read(f.scope, id); assert.ok(session.tools.every(t => t.state === 'failed' && /不可绕过/.test(t.reason))); assert.ok(!JSON.stringify(server.seen).includes('文件实际内容')); } finally { await runtime.close(); await f.close(); await server.close(); }
});
await test('legacy session append pins the new snapshot; exclusion cannot be retrofitted into untracked old history', async () => {
  const server = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: '明确协议回合' })), f = await sample(server.address), center = new ContextCenter(f.local, resolve(f.directory, 'contexts'));
  const id = await f.start('旧版本会话没有自动上下文'); await f.runtime.settled(f.scope, id); assert.equal((await f.runtime.read(f.scope, id)).context, undefined); await f.runtime.close();
  const runtime = new AgentRuntime(f.journal, { ...f.dependencies, context: async (scope, id) => { const s = await center.read(scope, id); await center.validate(scope, s); return s; } });
  const message = '追加描述必须使用当前固定来源';
  const options = { instruction: message, query: '', budget: 32768, reservedOutput: 4096, add: [], pin: [], exclude: [], decisions: [] };
  const symbol = { schemaVersion: 1, ref: { ...f.scope, kind: 'symbol', stableId: createStableId(), version: 1 }, name: '旧历史可能读取过的源', source: { adapter: 'typescript', adapterVersion: '1', path: 'main.ts', revision: 'unknown', confidence: 'unavailable', reason: '明确未映射' } }; f.local.save(f.scope, { entity: symbol, expectedVersion: 0 });
  try {
    const excluded = await center.prepare(f.scope, createStableId(), { ...options, exclude: [symbol.ref] }), old = await runtime.read(f.scope, id);
    const refused = await runtime.execute(agentCommand(f.scope, { action: 'append', sessionId: id, expectedVersion: old.version, message, contextId: excluded.id }), f.scope); assert.equal(refused.ok, false); assert.match(JSON.stringify(refused.error), /旧会话没有来源清单/); assert.equal(server.seen.length, 1);
    const fresh = await center.prepare(f.scope, createStableId(), options), result = await runtime.execute(agentCommand(f.scope, { action: 'append', sessionId: id, expectedVersion: old.version, message, contextId: fresh.id }), f.scope); assert.equal(result.ok, true, JSON.stringify(result)); await runtime.settled(f.scope, id);
    const latest = await runtime.read(f.scope, id); assert.equal(latest.context.id, fresh.id); assert.equal(latest.contextHistory.length, 1); assert.equal(server.seen.length, 2); assert.ok(JSON.stringify(server.seen.at(-1).body).includes(fresh.id)); assert.equal(latest.messages[0].content, '旧版本会话没有自动上下文');
  } finally { await runtime.close(); await f.close(); await server.close(); }
});
