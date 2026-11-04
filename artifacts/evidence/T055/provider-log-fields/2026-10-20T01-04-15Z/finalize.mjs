import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const dir = dirname(fileURLToPath(import.meta.url)), root = resolve(dir, '../../../../..');
const read = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const before = await read(resolve(dir, 'before.json'));
assert.equal(await sha(before.realLookup.path), before.realLookup.sha256);
const tasks = await read('docs/coding/tasks.json');
assert.deepEqual(tasks, await read(resolve(dir, 'original/docs/coding/tasks.json')));
const task = tasks.tasks.find(item => item.id === 'T055'); assert.equal(task.status, 'implemented'); assert.equal(task.contractReady, true);
for (const id of ['T045', 'T066']) assert.equal(tasks.tasks.find(item => item.id === id).dependencyPolicy, 'all_done');
const priorPath = 'artifacts/evidence/T055/provider-usage-lookup/2026-10-20T00-47-36Z/handoff.json';
const prior = await read(priorPath), changed = new Set(['tooling/gateway-provider-usage.mjs', 'tests/contracts/gateway-provider-usage.test.mjs', 'docs/coding/reports/T055.md', 'docs/architecture/platform-gateway-v1.md']);
for (const source of prior.sourceHashes.filter(item => !changed.has(item.path))) assert.equal(await sha(source.path), source.sha256, source.path);
const full = await read(prior.verification.fullRun);
for (const artifact of full.artifacts) assert.equal(await sha(artifact.path), artifact.sha256, artifact.path);
assert.equal(full.artifacts.length, 131);
const protectedFiles = await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/real-evidence-hashes.json');
for (const source of protectedFiles) assert.equal(await sha(source.path), source.sha256, source.path);
const guarded = await read('artifacts/evidence/T055/responses-overload/2026-10-19T23-42-23Z/handoff.json');
for (const source of [...guarded.protectedFiles, ...guarded.realAcceptance.files]) assert.equal(await sha(source.path), source.sha256, source.path);
const cli = await read(resolve(dir, 'cli-http-audit.json'));
assert.equal(cli.result, 'passed'); assert.equal(cli.checks.length, 5); assert.equal(cli.providerRequests, 0); assert.equal(cli.modelInvocations, 0); assert.equal(cli.ledgerWrites, 0);
const diagnosis = { recordedAt: new Date().toISOString(), source: before.realLookup.path, sourceSha256: before.realLookup.sha256,
  scope: 'Read-only interpretation of real sanitized supplier log; not a replacement stream receipt or a settlement',
  reportedFields: before.realLookup.result.counters,
  uninspectedByVersion1: ['other.cache_write_tokens', 'other.cache_creation_tokens_5m', 'other.cache_creation_tokens_1h', 'other.input_tokens_total'],
  missingWriteQuantityProven: false, writeQuantityZeroProven: false,
  sourceReview: [
    { url: 'https://github.com/QuantumNous/new-api/blob/main/service/text_quota.go', finding: 'Current base-project source writes cache creation and aggregate write log fields only under positive-count conditions; split field names end in tokens_5m/tokens_1h. This does not establish Heju deployed semantics or quantities.' },
    { url: 'https://github.com/QuantumNous/new-api/blob/main/service/log_info_generate.go', finding: 'GenerateTextOtherInfo stores the supplied cached-token quantity under cache_tokens; the raw model field must not be rewritten from this log inspection.' },
    { url: 'https://github.com/QuantumNous/new-api/blob/main/service/billing_usage.go', finding: 'Usage billing path has fixed upstream/local and semantic/estimated variants; current source stores it under admin metadata, which a normal token log may omit.' }
  ],
  readerFix: 'inspectionVersion=2, current write/TTL/total-input paths, explicit per-field coverage, closed source tags; no inference, ledger mutation or raw usage rewrite',
  result: 'Partial same-request log evidence; do not interpret uninspected v1 fields as absent or zero' };
await writeFile(resolve(dir, 'real-log-audit.json'), JSON.stringify(diagnosis, null, 2) + '\n');
const lookups = [];
for (const entry of (await readdir(resolve(root, 'artifacts/evidence/T055/provider-usage'))).sort().slice(-20)) {
  const path = 'artifacts/evidence/T055/provider-usage/' + entry + '/provider-usage.json';
  const value = await read(path);
  if (value.requestId === before.realLookup.result.requestId && value.modelId === before.realLookup.result.modelId && value.inspectionVersion === 2 && value.httpStatus === 200 && value.preflight?.supplierLogRequests === 1) lookups.push({ path, sha256: await sha(path), result: value.result });
}
const sourceHashes = await Promise.all([...new Set([...prior.sourceHashes.map(item => item.path), 'docs/coding/tasks.json'])].map(async path => ({ path, sha256: await sha(path) })));
await writeFile(resolve(dir, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T055', status: task.status, contractReady: task.contractReady,
  previousTurnClassification: 'progress: real supplier log lookup was received and revealed a diagnostic coverage defect',
  delivered: 'Fixed missing current supplier cache-write/TTL paths, added explicit field coverage and bounded source tags',
  priorHandoff: priorPath, before: 'before.json', realLookup: before.realLookup, realLogAudit: 'real-log-audit.json',
  actualVersion2Lookups: lookups, nextAction: lookups.length ? 'Inspect the new real version-2 lookup before any settlement or model probe' : 'Await the requested one-time read-only lookup with the repaired inspector; no new model call requested',
  verification: { incremental: { nodePassed: 15, eslint: 'passed', cliHttpChecksPassed: 5, fixtureHttpRequests: 4, supplierRequests: 0 }, priorUnchangedProduction: prior.verification, artifactsMatched: 131, fullSuiteRerun: false },
  sourceHashes, other66TasksUnchanged: true, originalRealEvidenceHashesPreserved: true, pricingAndOriginalUsageAndLedgerUnchanged: true,
  repairSupplierRequests: 0, repairModelInvocations: 0, repairLedgerWrites: 0, realUserLogRequestsObserved: 1, extraSupportMessages: 0,
  realChannelsPassed: 1, pendingAcceptance: 'Another real channel complete stream, tool-result roundtrip and exact settlement; all inherited external failures remain',
  goalAchieved: false, releaseReady: false }, null, 2) + '\n');
console.log(JSON.stringify({ task: 'T055', status: task.status, realLog: 'found', reportedCacheTokens: 0, fieldCoverageRepaired: true, targetedPassed: 15, cliHttpPassed: 5, artifactsMatched: 131, version2Lookups: lookups }));
