import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const dir = dirname(fileURLToPath(import.meta.url)), root = resolve(dir, '../../../../..');
const read = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const priorPath = 'artifacts/evidence/T055/provider-usage-lookup/2026-10-20T00-47-36Z/handoff.json';
const prior = await read(priorPath);
for (const source of prior.sourceHashes.filter(source => source.path !== 'docs/coding/reports/T055.md')) assert.equal(await sha(source.path), source.sha256, source.path);
const full = await read(prior.verification.fullRun);
for (const artifact of full.artifacts) assert.equal(await sha(artifact.path), artifact.sha256, artifact.path);
assert.equal(full.artifacts.length, 131); assert.equal(full.localResult, 'passed'); assert.equal(full.taskExternalResult, 'not_run');
const tasks = await read('docs/coding/tasks.json');
assert.deepEqual(tasks, await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/original/docs/coding/tasks.json'));
const own = tasks.tasks.find(task => task.id === 'T055'); assert.equal(own.status, 'implemented'); assert.equal(own.contractReady, true);
const realHashes = await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/real-evidence-hashes.json');
for (const source of realHashes) assert.equal(await sha(source.path), source.sha256, source.path);
const audit = await read(resolve(dir, 'cli-http-audit.json'));
assert.equal(audit.result, 'passed'); assert.equal(audit.checks.length, 5); assert.ok(audit.checks.every(check => check.result === 'passed'));
assert.equal(audit.fixtureHttpRequests, 4); assert.equal(audit.providerRequests, 0); assert.equal(audit.modelInvocations, 0); assert.equal(audit.ledgerWrites, 0);
const report = 'docs/coding/reports/T055.md';
await writeFile(resolve(dir, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T055', status: own.status, contractReady: own.contractReady,
  previousTurn: 'progress: implemented and verified read-only supplier log lookup',
  thisTurn: 'progress: actual loopback HTTP/real CLI isolation audit completed; original implementation and evidence revalidated',
  priorHandoff: priorPath, priorHandoffSha256: await sha(priorPath), report, reportSha256: await sha(report),
  currentProductionAndLookupSourceHashesMatchPreviousHandoff: true, fullArtifactsMatched: 131, all67TaskRecordsUnchanged: true,
  realChatHashesPreserved: realHashes, fullLocalVerification: prior.verification,
  additionalCliHttpAudit: 'cli-http-audit.json', additionalCliHttpAuditSha256: await sha(resolve(dir, 'cli-http-audit.json')),
  syntheticFixtureRequests: 4, actualSupplierLogRequests: 0, modelInvocations: 0, ledgerWrites: 0, extraSupportMessages: 0,
  credentialPresenceRechecked: { name: 'EVERYONECODE_HEJU_VERIFY_KEY', Process: false, User: false, Machine: false, valuesReadOrPersisted: false },
  supplierTicketLatestObservation: 'Only an invitation to a discussion group was added; no usage counters or interface contract. No join or message sent.',
  inputRequested: 'Run inspect-gateway-provider-usage.mjs locally with --stdin-key for the exact old request ID and return only directory; request is pending',
  nextRequiredEvidence: 'Authenticated actual same-request supplier log response; verify cache field meaning and provenance without inferring any quantity',
  realChannelsPassed: 1, missingAcceptance: 'Second actual channel full tool-result roundtrip and exact settlement; inherited external checks retained',
  goalAchieved: false, releaseReady: false }, null, 2) + '\n');
console.log(JSON.stringify({ task: 'T055', status: own.status, sourceHashes: 'matched', fullArtifactsMatched: 131, extraCliHttpChecksPassed: 5, supplierRequests: 0, modelInvocations: 0, ledgerWrites: 0, input: 'pending' }));
