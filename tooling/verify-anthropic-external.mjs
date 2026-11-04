import { mkdir, open, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { streamAnthropic } from '../packages/providers/dist/anthropic/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { root } from './process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T014'); await mkdir(evidence, { recursive: true }); const results = [];
if (process.argv.slice(2).some(arg => arg !== '--strict')) throw new Error('Usage: verify-anthropic-external.mjs [--strict]');
const runEvidence = resolve(evidence, 'calls', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID());
await mkdir(runEvidence, { recursive: true });
const prefix = 'EVERYONECODE_ANTHROPIC'; const baseUrl = process.env[prefix + '_BASE_URL'], modelId = process.env[prefix + '_MODEL'], credential = process.env[prefix + '_KEY']; const declared = process.env[prefix + '_TOOLS_SUPPORTED'] === '1';
if (!baseUrl || !modelId || !credential || !declared) results.push({ endpoint: 'anthropic-messages', result: 'not_run', configured: { address: Boolean(baseUrl), model: Boolean(modelId), credential: Boolean(credential), toolsDeclared: declared }, reason: 'Requires an authorized real Messages endpoint/model/backend credential and explicit streaming/tool support. Protocol fixtures do not satisfy this check.' });
else {
  const identityId = randomUUID(), providerId = randomUUID(); const metadata = defaultModelSettings(); metadata.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const snapshot = { schemaVersion: 1, layer: 'session', remoteStale: false, pinnedAt: new Date().toISOString(), provider: { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'provider', stableId: providerId, version: 1 }, name: 'Authorized real Anthropic verification', source: 'direct', endpointTypes: ['anthropic-messages'], configVersion: 1, settings: { schemaVersion: 1, baseUrl, authentication: process.env[prefix + '_AUTHENTICATION'] ?? 'api-key', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 1024, anthropicVersion: process.env[prefix + '_VERSION'] ?? '2023-06-01' } } }, model: { schemaVersion: 1, ref: { identityId, projectId: null, kind: 'model', stableId: randomUUID(), version: 1 }, name: modelId, model: { providerId, modelId, endpointType: 'anthropic-messages', configVersion: 1 }, contextLimit: { status: 'unknown', reason: 'External verification' }, settings: metadata } };
  const proof = 'EveryoneCode-' + randomUUID();
  const request = { schemaVersion: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'Call echo with value "' + proof + '". After receiving the tool_result, reply only with its executionReceipt field. Do not invent its result.' }] }], tools: [{ name: 'echo', description: 'Returns the supplied value and a newly generated executionReceipt', input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } }], toolChoice: { type: 'tool', name: 'echo' } };
  const calls = []; const call = async input => { const entry = { logicalRequestId: randomUUID(), state: 'running', attempts: [], events: [] }; calls.push(entry);
    const persist = async () => { const path = resolve(runEvidence, 'external-anthropic-' + entry.logicalRequestId + '.json'); const handle = await open(path + '.pending', 'w'); try { await handle.writeFile(JSON.stringify(entry, null, 2)); await handle.sync(); } finally { await handle.close(); } await rename(path + '.pending', path); };
    await persist(); const outcome = await streamAnthropic(snapshot, input, credential, { logicalRequestId: entry.logicalRequestId, signal: new AbortController().signal, onAttempt: async attempt => { const index = entry.attempts.findIndex(item => item.id === attempt.id); if (index < 0) entry.attempts.push(attempt); else entry.attempts[index] = attempt; await persist(); }, onEvent: async event => { entry.events.push(event); await persist(); } }); entry.outcome = outcome; entry.state = outcome.state; await persist(); return outcome; };
  try {
    const validateUsage = outcome => {
      const usage = outcome.usage;
      if (usage.status !== 'actual' || usage.ordinaryInput === undefined || usage.output === undefined || usage.cacheRead === undefined || usage.cacheWrite === undefined || usage.totalInput !== usage.ordinaryInput + usage.cacheRead + usage.cacheWrite) throw new Error('Required real raw usage/cache fields missing or inconsistent');
    };
    const first = await call(request); if (first.state !== 'completed' || first.tools.length !== 1 || first.tools[0].name !== 'echo' || first.tools[0].input.value !== proof || Object.keys(first.tools[0].input).length !== 1) throw new Error('Actual complete tool call did not match request');
    validateUsage(first);
    const toolResult = { value: first.tools[0].input.value, executionReceipt: 'executed-' + randomUUID() };
    const toolReceipt = 'tool-receipt.json';
    await writeFile(resolve(runEvidence, toolReceipt), JSON.stringify({ logicalRequestId: calls[0].logicalRequestId, toolUseId: first.tools[0].id, result: toolResult, createdAfterFirstCall: true }, null, 2));
    const second = await call({ ...request, toolChoice: { type: 'none' }, messages: [...request.messages, { role: 'assistant', content: first.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: first.tools[0].id, content: JSON.stringify(toolResult) }] }] }); if (second.state !== 'completed' || second.text.trim() !== toolResult.executionReceipt || second.tools.length) throw new Error('Actual tool result roundtrip did not complete');
    validateUsage(second);
    results.push({ endpoint: 'anthropic-messages', result: 'passed', calls, toolReceipt, note: 'A fresh receipt created after the first call proves consumption of tool_result. Records real cache fields separately, including provider-reported zero; no cache hit claimed without positive cache_read_input_tokens.' });
  } catch { results.push({ endpoint: 'anthropic-messages', result: 'failed', reason: 'Actual endpoint/tool roundtrip/usage validation failed. Inspect sanitized attempt IDs/outcomes; do not retry unknown remote results automatically.', calls }); }
}
const value = { recordedAt: new Date().toISOString(), evidence: runEvidence, result: results.every(r => r.result === 'passed') ? 'passed' : 'incomplete', results, releaseReady: false };
await writeFile(resolve(runEvidence, 'verification.json'), JSON.stringify(value, null, 2));
await writeFile(resolve(evidence, 'anthropic-external.json'), JSON.stringify(value, null, 2)); console.log(JSON.stringify({ result: value.result, endpoints: results.map(r => ({ endpoint: r.endpoint, result: r.result })) }));
process.exitCode = results.some(r => r.result === 'failed') ? 1 : results.some(r => r.result === 'not_run') && process.argv.includes('--strict') ? 2 : 0;
