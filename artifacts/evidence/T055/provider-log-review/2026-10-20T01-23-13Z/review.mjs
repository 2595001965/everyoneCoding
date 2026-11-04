import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(dir, '../../../../..');
const read = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const path = 'artifacts/evidence/T055/provider-usage/2026-10-20T01-23-13.967Z/provider-usage.json';
const result = await read(path);
assert.equal(result.inspectionVersion, 2);
assert.equal(result.httpStatus, 200);
assert.equal(result.code, 'EXACT_LOG_FOUND');
assert.equal(result.requestId, '202610200016521575885968268d9d67URiKBit');
assert.equal(result.modelId, 'gpt-6-luna');
assert.equal(result.createdAtUnixSeconds, 1792455419);
assert.deepEqual(result.counters, [
  { path: 'prompt_tokens', value: 90 },
  { path: 'completion_tokens', value: 43 },
  { path: 'other.cache_tokens', value: 0 },
]);
assert.deepEqual(result.invalidCounterPaths, []);
assert.deepEqual(result.provenance, []);
assert.deepEqual(result.invalidProvenancePaths, []);
assert.equal(result.fieldCoverage.length, 16);
const writePaths = ['other.cache_write_tokens', 'other.cache_creation_tokens', 'other.cache_creation_tokens_5m', 'other.cache_creation_tokens_1h'];
for (const item of writePaths) assert.equal(result.fieldCoverage.find(field => field.path === item)?.state, 'absent', item);
assert.equal(result.settlementEligible, false);
assert.equal(result.inferredCounters, false);
assert.deepEqual(result.preflight, { phase: 'supplier-log-query', credentialPrompts: 1, supplierLogRequests: 1, modelInvocations: 0, ledgerWrites: 0 });

const prior = await read(resolve(dir, 'original/previous-handoff.json'));
for (const source of prior.sourceHashes.filter(item => item.path !== 'docs/coding/reports/T055.md')) assert.equal(await sha(source.path), source.sha256, source.path);
assert.equal(await sha(resolve(dir, 'original/T055.md')), prior.sourceHashes.find(item => item.path === 'docs/coding/reports/T055.md').sha256);
assert.equal(await sha(prior.realLookup.path), prior.realLookup.sha256);
const tasks = await read('docs/coding/tasks.json');
const task = tasks.tasks.find(item => item.id === 'T055');
assert.equal(task.status, 'implemented');
assert.equal(task.contractReady, true);
for (const id of ['T045', 'T066']) assert.equal(tasks.tasks.find(item => item.id === id).dependencyPolicy, 'all_done');
const full = await read(prior.verification.priorUnchangedProduction.fullRun);
for (const artifact of full.artifacts) assert.equal(await sha(artifact.path), artifact.sha256, artifact.path);
assert.equal(full.artifacts.length, 131);
for (const source of await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/real-evidence-hashes.json')) assert.equal(await sha(source.path), source.sha256, source.path);
const guarded = await read('artifacts/evidence/T055/responses-overload/2026-10-19T23-42-23Z/handoff.json');
for (const source of [...guarded.protectedFiles, ...guarded.realAcceptance.files]) assert.equal(await sha(source.path), source.sha256, source.path);

const audit = {
  recordedAt: new Date().toISOString(), task: 'T055', status: task.status, contractReady: task.contractReady,
  classification: 'New real version-2 lookup received and inspected; previous blocked audit restarts',
  lookup: { path, sha256: await sha(path), inspectionVersion: 2, result: result.result, observedCounters: result.counters, fieldCoverage: result.fieldCoverage, provenance: result.provenance, preflight: result.preflight },
  actualWriteFieldsAbsent: true, writeQuantityZeroProven: false,
  interpretation: 'The real supplier log explicitly reports cache_tokens=0 and omits inspected write/creation fields. Omission semantics and source remain unconfirmed; absent is not zero. No UsageRecord or ledger reconciliation produced.',
  support: {
    ticketUrl: 'https://www.hejuapi.com/console/my-tickets/bb46c053-8a28-4032-93b9-06457093cfb6',
    observedUpdatedAtShanghai: '2026-10-20 08:41', status: '待回复',
    newTechnicalReplyObserved: false,
    draft: 'support-followup.md', draftSha256: await sha(resolve(dir, 'support-followup.md')),
    authorization: 'User chose 我自行联系合聚; agent must not send the new follow-up',
    contactOwner: 'user',
    screenshot: 'ticket-before-followup.jpg',
    screenshotSha256: await sha(resolve(dir, 'ticket-before-followup.jpg')),
    sent: false,
  },
  verification: { ...prior.verification, artifactsMatched: 131, newTestsRun: false },
  sourceHashes: await Promise.all(prior.sourceHashes.map(async item => ({ path: item.path, sha256: await sha(item.path) }))),
  tasksIndexUnchanged: true, other66TasksUnchanged: true, originalRealEvidenceHashesPreserved: true,
  pricingAndOriginalUsageAndLedgerUnchanged: true, modelInvocationsThisReview: 0, supplierRequestsThisReview: 0, ledgerWritesThisReview: 0,
  userRealLogRequestsObservedThisReview: 1, realChannelsPassed: 1,
  nextAction: 'Await the supplier omission/source contract from the user who chose to contact Heju personally; draft is ready, no agent message authorized, no repeated log query or paid model probe for unchanged data',
  pendingAcceptance: 'A second real channel must still complete the stream, tool-result roundtrip and exact settlement; all inherited external failures remain',
  goalAchieved: false, releaseReady: false,
};
await writeFile(resolve(dir, 'handoff.json'), JSON.stringify(audit, null, 2) + '\n');
console.log(JSON.stringify({ task: 'T055', actualVersion2Lookup: 'found', actualWriteFieldsAbsent: true, writeQuantityZeroProven: false, artifactsMatched: 131, productionAndTaskIndexUnchanged: true, supportFollowupSent: false }));
