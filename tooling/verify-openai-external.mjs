import { mkdir, open, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { streamOpenAI } from '../packages/providers/dist/openai/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { root } from './process.mjs';
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--strict')) throw new Error('Usage: node tooling/verify-openai-external.mjs [--strict]');
const evidenceRoot = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T013/external');
const evidence = resolve(evidenceRoot, new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
await mkdir(evidence, { recursive: true }); const results = [];
for (const [endpoint, prefix] of [['openai-chat', 'EVERYONECODE_OPENAI_CHAT'], ['openai-responses', 'EVERYONECODE_OPENAI_RESPONSES']]) {
  const baseUrl = process.env[prefix + '_BASE_URL'], modelId = process.env[prefix + '_MODEL'], credential = process.env[prefix + '_KEY'];
  const declared = process.env[prefix + '_TOOLS_SUPPORTED'] === '1';
  if (!baseUrl || !modelId || !credential || !declared) { results.push({ endpoint, result: 'not_run', configured: { address: Boolean(baseUrl), model: Boolean(modelId), credential: Boolean(credential), toolsDeclared: declared }, reason: 'Requires authorized real endpoint/model/backend key and explicit tool capability declaration. A protocol fixture does not satisfy this check.' }); continue; }
  const identityId = randomUUID(), providerId = randomUUID(), modelStableId = randomUUID(); const ref = { providerId, modelId, endpointType: endpoint, configVersion: 1 }; const metadata = defaultModelSettings(); metadata.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const snapshot = { schemaVersion: 1, layer: 'session', remoteStale: false, pinnedAt: new Date().toISOString(), provider: { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'provider', stableId: providerId, version: 1 }, name: 'Authorized external verification', source: 'direct', endpointTypes: [endpoint], configVersion: 1, settings: { schemaVersion: 1, baseUrl, authentication: 'bearer', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 1024 } } }, model: { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'model', stableId: modelStableId, version: 1 }, name: modelId, model: ref, contextLimit: { status: 'unknown', reason: 'External verification' }, settings: metadata } };
  const proof = 'EveryoneCode-' + randomUUID();
  const request = { schemaVersion: 1, messages: [{ role: 'user', content: 'Call echo with value "' + proof + '". After its result arrives, reply with the executionReceipt from the actual tool result. Never invent a receipt.' }], tools: [{ name: 'echo', description: 'Returns the supplied value and a new executionReceipt created only after the call.', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } }], toolChoice: 'required' };
  const calls = []; const call = async input => { const entry = { logicalRequestId: randomUUID(), state: 'running', attempts: [], events: [] }; calls.push(entry);
    const persist = async () => { const path = resolve(evidence, 'external-' + entry.logicalRequestId + '.json'); const handle = await open(path + '.pending', 'w'); try { await handle.writeFile(JSON.stringify(entry, null, 2)); await handle.sync(); } finally { await handle.close(); } await rename(path + '.pending', path); };
    await persist(); const outcome = await streamOpenAI(snapshot, input, credential, { logicalRequestId: entry.logicalRequestId, signal: new AbortController().signal, onAttempt: async attempt => { const index = entry.attempts.findIndex(item => item.id === attempt.id); if (index < 0) entry.attempts.push(attempt); else entry.attempts[index] = attempt; await persist(); }, onEvent: async event => { entry.events.push(event); await persist(); } }); entry.outcome = outcome; entry.state = outcome.state; await persist(); return outcome; };
  try {
    const first = await call(request);
    if (first.state !== 'completed' || first.tools.length !== 1 || first.tools[0].name !== 'echo') throw new Error('Incomplete tool');
    const parsed = JSON.parse(first.tools[0].arguments);
    if (parsed.value !== proof || Object.keys(parsed).length !== 1) throw new Error('Invalid tool arguments');
    const executionReceipt = 'executed-' + randomUUID();
    const toolResult = { value: parsed.value, executionReceipt };
    await writeFile(resolve(evidence, endpoint + '-tool-receipt.json'), JSON.stringify({ model: ref, callId: first.tools[0].id, result: toolResult }, null, 2));
    const second = await call({ ...request, toolChoice: 'none', responseContext: endpoint === 'openai-responses' ? first.responseContext : [], messages: [...request.messages, { role: 'assistant', content: first.text, toolCalls: first.tools }, { role: 'tool', callId: first.tools[0].id, content: JSON.stringify(toolResult) }] });
    if (second.state !== 'completed' || !second.text.includes(executionReceipt) || second.tools.length) throw new Error('Tool result was not consumed');
    results.push({ endpoint, result: 'passed', model: ref, toolReceipt: endpoint + '-tool-receipt.json', calls });
  } catch { results.push({ endpoint, result: 'failed', model: ref, reason: 'Real endpoint, complete tool call or actual execution receipt validation failed; inspect sanitized attempt IDs and outcomes. No automatic retry.', calls }); }
}
const value = { recordedAt: new Date().toISOString(), result: results.every(item => item.result === 'passed') ? 'passed' : 'incomplete', results, releaseReady: false };
await writeFile(resolve(evidence, 'openai-external.json'), JSON.stringify(value, null, 2) + '\n');
// Keep the established summary location for T014/T015 and other consumers;
// detailed call journals always belong to the new immutable run directory.
await writeFile(resolve(evidenceRoot, 'openai-external.json'), JSON.stringify({ ...value, evidence }, null, 2) + '\n');
console.log(JSON.stringify({ result: value.result, evidence, endpoints: results.map(item => ({ endpoint: item.endpoint, result: item.result })) }));
process.exitCode = results.some(item => item.result === 'failed') ? 1 : results.some(item => item.result === 'not_run') && args.includes('--strict') ? 2 : 0;
