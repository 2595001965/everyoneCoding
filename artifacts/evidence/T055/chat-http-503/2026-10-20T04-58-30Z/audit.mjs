import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Offline evidence audit only. No credentials, HTTP, model calls or ledger writes.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const directory = dirname(fileURLToPath(import.meta.url));
const read = path => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const hash = path => createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex');
const priorPath = 'artifacts/evidence/T055/chat-upstream-error/2026-10-20T01-48-36Z/handoff.json';
const run = 'artifacts/evidence/T055/external/2026-10-20T04-58-30.657Z';
const prior = read(priorPath);
for (const path of ['docs/coding/reports/T055.md', 'docs/coding/tasks.json']) {
  const target = resolve(directory, 'original', path);
  if (!existsSync(target)) { mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(root, path), target); }
}
const sources = prior.sourceHashes.filter(item => item.path !== 'docs/coding/reports/T055.md');
for (const item of [...sources, ...prior.artifactHashes, ...prior.realRun.files]) assert.equal(hash(item.path), item.sha256, item.path);
assert.equal(hash('docs/软件需求文档.md'), '672aa39151fdd34789fec44a430f66abc9469578d5148a8578f52c34ea3e41ff');
assert.equal(hash('docs/coding/tasks.json'), '964a0161d9e32809a9dc83d24926730d567b49736e36ae93d038a6bdbc0421be');
const result = read(`${run}/gateway-external.json`);
const channel = read(`${run}/channel-0.json`);
const transport = read(`${run}/transport.json`);
assert.equal(result.preflight.gatewayInvocations, 1);
assert.equal(result.result, 'incomplete');
assert.equal(result.results.find(item => item.endpoint === 'anthropic-messages').result, 'not_run');
assert.equal(channel.calls.length, 1);
assert.equal(transport.records.length, 1);
const call = channel.calls[0], physical = transport.records[0];
assert.equal(call.logicalRequestId, '8d960ea0-eda5-4cf9-bf85-638165173eaf');
assert.equal(call.attemptId, '6ed7f33a-e271-412c-9cdc-149cc7f06f23');
assert.equal(physical.clientRequestId, '9f748c28-6bea-46d5-9b50-bf5a7eecf1f7');
assert.equal(physical.httpStatus, 503);
assert.equal(physical.requestHeaders['x-oneapi-request-id'], '202610200459401740449678268d9d6GORZHxo6');
assert.equal(call.gatewayCall.upstreamRequestId, physical.requestHeaders['x-oneapi-request-id']);
assert.equal(physical.observedBytes, 0);
assert.deepEqual(physical.frames, []);
assert.equal(call.outcome.state, 'unknown');
assert.equal(call.outcome.text, '');
assert.deepEqual(call.outcome.tools, []);
assert.equal(call.outcome.usage.status, 'unknown');
assert.deepEqual(call.reconciliation, []);
assert.equal(call.settlement.status, 'reconciling');
assert.equal(call.receipt.usage, null);
assert.equal(call.receipt.quote, null);
assert.equal(call.gatewayCall.settlement.charged, null);
assert.equal(call.billingDiagnostics.code, 'UPSTREAM_NOT_COMPLETED');
assert.equal(call.billingDiagnostics.stage, 'upstream');
assert.deepEqual(call.events.filter(item => item.kind === 'error').map(item => item.metadata), [{ category: 'http', httpStatus: 503 }]);
const messagesPath = 'artifacts/evidence/T055/external/2026-10-19T12-58-38.125Z/gateway-external.json';
const messages = read(messagesPath).results.find(item => item.endpoint === 'anthropic-messages');
assert.equal(messages.result, 'passed');
assert.equal(messages.calls.length, 2);
assert.deepEqual(messages.calls.map(item => item.settlement.charged), ['0.00055795', '0.0005337']);
const tasks = read('docs/coding/tasks.json').tasks;
assert.equal(tasks.find(item => item.id === 'T055').status, 'implemented');
assert.equal(tasks.find(item => item.id === 'T055').contractReady, true);
for (const id of ['T045', 'T066']) assert.equal(tasks.find(item => item.id === id).dependencyPolicy, 'all_done');
const audit = {
  recordedAt: new Date().toISOString(), task: 'T055', scope: 'offline-real-evidence-audit',
  status: 'implemented', contractReady: true, sourceBaseline: priorPath,
  sourceAndConfigHashesMatched: sources.length, artifactHashesMatched: prior.artifactHashes.length,
  reportExcludedFromPriorHashComparison: 'Report is appendable; current pre-edit version preserved under original/.',
  realRun: { directory: run, gatewayInvocations: 1, httpStatus: 503, requestId: physical.requestHeaders['x-oneapi-request-id'], observedAt: physical.observedAt, outcome: 'unknown', settlement: 'reconciling', consumptionLogFallbackReached: false, errorBodyRead: false, exactSupplierErrorCode: null },
  realFiles: ['gateway-external.json', 'channel-0.json', 'transport.json'].map(name => ({ path: `${run}/${name}`, sha256: hash(`${run}/${name}`) })),
  userObservation: { source: 'latest user message', consumptionRecordVisible: false, independentlyVerified: false },
  documentation: [
    { url: 'https://docs.newapi.pro/zh/docs/guide/feature-guide/user/log', finding: 'Consumption logging and error logging are separately controlled; not every failure produces an Error row. This is a general New API behavior, not a verified Heju deployment setting.' },
    { url: 'https://www.hejuapi.com/status', finding: 'The retrieved page shows statistics updated 2026-10-18 15:31:07 +08:00 and no gpt-6-luna entry. It cannot establish availability at the time of this request.' }
  ],
  newModelInvocationsByAgentThisTurn: 0, supplierLogQueriesThisTurn: 0, ledgerWritesThisTurn: 0,
  supportMessagesThisTurn: 0, credentialQuestionsThisTurn: 0, productionCodeChangedThisTurn: false,
  testsRerunThisTurn: false, realChannelsPassed: 1, secondRealChannelAccepted: false,
  otherTasksAndPrdUnchanged: true, releaseReady: false, goalAchieved: false,
  remaining: 'Second channel requires a complete live stream, actual tool-result roundtrip and exact settlement. Existing Responses failures and inherited external validation remain open.',
  nextAction: 'Do not repeat the same paid probe solely because there is no consumption record. Continue real acceptance when the configured route can return a successful stream; preserve this request and unknown fee state. No ticket submission.'
};
writeFileSync(resolve(directory, 'handoff.json'), `${JSON.stringify(audit, null, 2)}\n`);
console.log(JSON.stringify({ result: 'passed', sources: sources.length, artifacts: prior.artifactHashes.length, realHttpStatus: 503, newModelInvocations: 0, directory }));
