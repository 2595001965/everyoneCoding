import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readHejuConsumption, fetchHejuConsumption, hejuLogURL } from '../../apps/platform-api/dist/modules/gateway/heju-usage.js';
import { normalizeUsage } from '../../packages/usage/dist/index.js';
import { calculateQuote } from '../../packages/pricing/dist/index.js';
import { entitySchemas } from '../../packages/contracts/dist/index.js';
import { usage, source, ref, rate } from '../fixtures/pricing.mjs';

function fixture(raw = { prompt_tokens: 90, completion_tokens: 43, total_tokens: 133 }) {
  const model = { ...ref(), endpointType: 'openai-chat', modelId: 'explicit-protocol-fixture' };
  const record = usage(model, raw), now = new Date().toISOString(), id = 'synthetic-' + randomUUID();
  record.timestamp = now; record.upstreamRequestId = id; record.upstreamReference = { schemaVersion: 1, kind: 'http-request', id };
  record.usageInfo = { ...record.usageInfo, origin: 'live', state: 'completed', totalInput: { status: 'actual', value: raw.prompt_tokens, source: 'fixture' }, totalOutput: { status: 'actual', value: raw.completion_tokens, source: 'fixture' } };
  const row = { request_id: id, model_name: model.modelId, type: 2, created_at: Math.floor(Date.now() / 1000), prompt_tokens: raw.prompt_tokens, completion_tokens: raw.completion_tokens, other: { cache_tokens: 0 }, content: 'private body', username: 'private user' };
  return { model, record, row, payload: { success: true, data: [row] }, now };
}

test('supplier log convention is scoped, traceable and separate from original raw usage', () => {
  const f = fixture(), before = JSON.stringify(f.record), log = readHejuConsumption(f.payload, f.record, f.now);
  assert.equal(log.cacheReadTokens, 0); assert.equal(log.cacheWriteTokens, 0); assert.equal(log.omittedWriteFields.length, 4);
  assert.equal(log.source, 'heju-newapi-consumption-log'); assert.ok(!JSON.stringify(log).includes('private'));
  assert.equal(JSON.stringify(f.record), before);
  assert.equal(normalizeUsage('openai-chat', f.record.rawUsage).normalized.input.status, 'unknown');
  assert.equal(normalizeUsage('openai-chat', f.record.rawUsage, log).normalized.input.value, 90);
  const rules = { currency: 'USD', input: rate('0.1'), output: rate('0.5'), cacheRead: rate('0.01'), cacheWrite: rate('0.125') };
  const price = source(f.model, rules); price.price.effectiveFrom = f.now;
  const enriched = entitySchemas.usage.parse({ ...f.record, supplierUsage: log });
  assert.equal(calculateQuote(enriched, price).total.amount, '0.0000305');
  assert.equal(calculateQuote(f.record, price).total.status, 'unknown');
  assert.deepEqual(enriched.rawUsage, f.record.rawUsage);
  assert.throws(() => entitySchemas.usage.parse({ ...enriched, supplierUsage: { ...log, requestId: 'wrong' } }));
  assert.throws(() => normalizeUsage('openai-chat', { ...f.record.rawUsage, prompt_tokens_details: { cached_tokens: 1 } }, log));
});

test('exact identity, real totals, explicit read counter and non-estimated provenance are required', () => {
  for (const mutate of [f => f.payload.data.push({ ...f.row }), f => f.row.model_name = 'wrong', f => f.row.type = 5,
    f => f.row.created_at -= 120, f => f.row.prompt_tokens++, f => delete f.row.other.cache_tokens,
    f => f.row.other.cache_tokens = null, f => f.row.other.cache_write_tokens = null,
    f => f.row.other.local_count_tokens = true, f => f.row.other.admin_info = { usage_billing_path: 'billing-usage-openai-estimated' },
    f => f.row.other.admin_info = { usage_billing_path: 'new-unknown-path' }, f => f.row.other.cache_write_tokens = 91]) {
    const f = fixture(); mutate(f); assert.throws(() => readHejuConsumption(f.payload, f.record));
  }
});

test('positive cache write aggregate and TTL aliases reconcile without adding duplicate counts', () => {
  const f = fixture(); f.row.other = { cache_tokens: 10, cache_write_tokens: 7, cache_creation_tokens: 7, cache_creation_tokens_5m: 5, cache_creation_tokens_1h: 2 };
  const log = readHejuConsumption(f.payload, f.record); assert.equal(log.cacheWriteTokens, 7);
  assert.equal(normalizeUsage('openai-chat', f.record.rawUsage, log).normalized.input.value, 73);
  f.row.other.cache_creation_tokens_1h = 3; assert.throws(() => readHejuConsumption(f.payload, f.record));
});

test('fixed authenticated GET has bounded body, no redirects/retries, no model call', async () => {
  const f = fixture(), requests = [];
  const fetcher = async (url, init) => { requests.push({ url, init }); return new Response(JSON.stringify(f.payload)); };
  const log = await fetchHejuConsumption('synthetic-secret', f.record, fetcher);
  assert.equal(log.inputTokens, 90); assert.equal(requests.length, 1); assert.equal(requests[0].url, hejuLogURL);
  assert.equal(requests[0].init.method, 'GET'); assert.equal(requests[0].init.redirect, 'error');
  let failures = 0;
  await assert.rejects(fetchHejuConsumption('synthetic-secret', f.record, async () => { failures++; return new Response('private error', { status: 503 }); }));
  assert.equal(failures, 1);
  await assert.rejects(fetchHejuConsumption('synthetic-secret', f.record, async () => new Response(' '.repeat(2 * 1024 * 1024 + 1))));
});
