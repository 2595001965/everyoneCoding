import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readHejuConsumption } from '../../../../../apps/platform-api/dist/modules/gateway/heju-usage.js';
import { calculateQuote } from '../../../../../packages/pricing/dist/index.js';
const dir = dirname(fileURLToPath(import.meta.url)), root = resolve(dir, '../../../../..');
const read = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const paths = {
  channel: 'artifacts/evidence/T055/external/2026-10-20T00-16-02.323Z/channel-0.json',
  transport: 'artifacts/evidence/T055/external/2026-10-20T00-16-02.323Z/transport.json',
  lookup: 'artifacts/evidence/T055/provider-usage/2026-10-20T01-23-13.967Z/provider-usage.json',
};
const call = (await read(paths.channel)).calls[0], transport = (await read(paths.transport)).records[0], lookup = await read(paths.lookup);
assert.equal(lookup.inspectionVersion, 2); assert.equal(lookup.result, 'found');
assert.equal(lookup.requestId, transport.requestHeaders['x-oneapi-request-id']);
const counters = Object.fromEntries(lookup.counters.map(item => [item.path, item.value]));
assert.equal(counters.prompt_tokens, 90); assert.equal(counters.completion_tokens, 43); assert.equal(counters['other.cache_tokens'], 0);
for (const path of ['other.cache_write_tokens', 'other.cache_creation_tokens', 'other.cache_creation_tokens_5m', 'other.cache_creation_tokens_1h']) assert.equal(lookup.fieldCoverage.find(item => item.path === path).state, 'absent');
// An offline join of independently captured evidence. This is NOT a live
// receipt or a change to the original response-typed UsageRecord/hold.
const joined = { ...call.gatewayCall.usage, upstreamRequestId: lookup.requestId, upstreamReference: { schemaVersion: 1, kind: 'http-request', id: lookup.requestId } };
const payload = { success: true, data: [{ request_id: lookup.requestId, model_name: lookup.modelId, type: 2, created_at: lookup.createdAtUnixSeconds,
  prompt_tokens: counters.prompt_tokens, completion_tokens: counters.completion_tokens, other: { cache_tokens: counters['other.cache_tokens'] } }] };
const supplierUsage = readHejuConsumption(payload, joined, lookup.recordedAt);
const quote = calculateQuote({ ...joined, supplierUsage }, { kind: 'server', price: call.receipt.price, capturedAt: joined.timestamp, evidence: 'Offline diagnostic using the original fixed price, actual log fields and the reviewed New API serialization contract; not a live settlement' });
assert.equal(quote.total.status, 'calculated'); assert.equal(quote.total.amount, '0.0000305');
assert.equal(call.settlement.status, 'reconciling'); assert.equal(call.receipt.usage, null); assert.equal(call.receipt.quote, null);
const unchanged = await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/real-evidence-hashes.json');
for (const item of unchanged) assert.equal(await sha(item.path), item.sha256);
const out = { recordedAt: new Date().toISOString(), task: 'T055', scope: 'offline-real-evidence-join-not-live-settlement',
  inputs: await Promise.all(Object.values(paths).map(async path => ({ path, sha256: await sha(path) }))),
  actualSupplierCounters: counters, originalStreamRaw: joined.rawUsage,
  originalSupplierReference: call.gatewayCall.usage.upstreamReference,
  joinedActualHttpHeader: { kind: 'http-request', id: lookup.requestId },
  supplierUsage, convention: 'Absent positive-only write fields interpreted per reviewed New API serializer; not claimed to be an explicitly returned upstream zero',
  diagnosticQuote: { priceId: quote.source.price.id, amount: quote.total.amount, currency: quote.total.currency, lines: quote.lines },
  originalSettlement: call.settlement, originalReceiptUnchanged: true,
  supplierRequests: 0, modelInvocations: 0, ledgerWrites: 0, acceptancePassed: false, releaseReady: false };
await writeFile(resolve(dir, 'derived-billing-audit.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({scope:out.scope, actualInput:90, actualOutput:43, exactDiagnosticAmount:quote.total.amount, originalSettlement:call.settlement.status, ledgerWrites:0, acceptancePassed:false}));
