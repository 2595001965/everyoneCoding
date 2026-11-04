import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProviderUsageOptions, hejuUsageLookupTarget, hejuLogEndpoint, inspectProviderLogPayload, queryHejuProviderUsage } from '../../tooling/gateway-provider-usage.mjs';

const expected = { requestId: 'fixture-request-id', modelId: 'fixture-model' };
const row = { request_id: expected.requestId, model_name: expected.modelId, type: 2, prompt_tokens: 90, completion_tokens: 43, other: '{}' };
const payload = (...data) => ({ success: true, data });

test('supplier log selection requires exact request/model/consumption identity and never infers missing cache counters', () => {
  const result = inspectProviderLogPayload(payload({ ...row, request_id: 'adjacent-id', prompt_tokens: 999 }, row), expected);
  assert.equal(result.result, 'found');
  assert.deepEqual(result.counters, [{ path: 'prompt_tokens', value: 90 }, { path: 'completion_tokens', value: 43 }]);
  assert.equal(result.settlementEligible, false); assert.equal(result.inferredCounters, false);
  assert.equal(inspectProviderLogPayload(payload({ ...row, request_id: 'other', upstream_request_id: expected.requestId }), expected).result, 'not_found');
  for (const changed of [{ ...row, model_name: 'other' }, { ...row, type: 5 }]) assert.equal(inspectProviderLogPayload(payload(changed), expected).code, 'LOG_IDENTITY_OR_TYPE_MISMATCH');
  assert.equal(inspectProviderLogPayload(payload(row, row), expected).code, 'AMBIGUOUS_REQUEST_ID');
});

test('supplier counters preserve explicit zeros and opaque aliases without copying private log content or inventing units', () => {
  const data = { ...row, username: 'private', content: 'private', ip: 'private', quota: 17,
    usage: { prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, extra: 'private' },
    other: JSON.stringify({ cache_tokens: 0, cache_creation_tokens: 0, admin_info: 'private', authorization: 'private' }) };
  const result = inspectProviderLogPayload(payload(data), expected);
  assert.equal(result.result, 'found');
  assert.equal(result.counters.find(item => item.path === 'usage.prompt_tokens_details.cache_write_tokens').value, 0);
  assert.equal(result.counters.find(item => item.path === 'other.cache_tokens').value, 0);
  assert.equal(result.settlementEligible, false);
  assert.ok(!JSON.stringify(result).includes('private')); assert.ok(!JSON.stringify(result).includes('quota'));
  assert.equal(inspectProviderLogPayload(payload({ ...row, prompt_tokens: '90' }), expected).code, 'INVALID_COUNTER');
  assert.equal(inspectProviderLogPayload(payload({ ...row, other: '{' }), expected).code, 'INVALID_LOG_METADATA');
  assert.equal(inspectProviderLogPayload({ success: false, message: 'private' }, expected).code, 'SUPPLIER_REJECTED');
});

test('current log write counters and source tags survive inspection; coverage distinguishes absent from uninspected legacy output', () => {
  const result = inspectProviderLogPayload(payload({ ...row, other: JSON.stringify({
    cache_tokens: 0, cache_write_tokens: 7, cache_creation_tokens_5m: 5, cache_creation_tokens_1h: 2, input_tokens_total: 90,
    admin_info: { usage_billing_path: 'billing-usage-openai', local_count_tokens: false, private: 'do-not-persist' }
  }) }), expected);
  assert.equal(result.inspectionVersion, 2); assert.equal(result.settlementEligible, false);
  for (const [path, value] of [['other.cache_write_tokens', 7], ['other.cache_creation_tokens_5m', 5], ['other.cache_creation_tokens_1h', 2], ['other.input_tokens_total', 90]]) {
    assert.equal(result.counters.find(item => item.path === path).value, value);
    assert.equal(result.fieldCoverage.find(item => item.path === path).state, 'present');
  }
  assert.equal(result.fieldCoverage.find(item => item.path === 'usage.prompt_tokens_details.cache_write_tokens').state, 'absent');
  assert.deepEqual(result.provenance, [{ path: 'other.admin_info.usage_billing_path', value: 'billing-usage-openai' }, { path: 'other.admin_info.local_count_tokens', value: false }]);
  assert.ok(!JSON.stringify(result).includes('do-not-persist'));
  const absent = inspectProviderLogPayload(payload({ ...row, other: '{"cache_tokens":0}' }), expected);
  assert.equal(absent.fieldCoverage.find(item => item.path === 'other.cache_write_tokens').state, 'absent');
  assert.equal(absent.counters.some(item => item.path === 'other.cache_write_tokens'), false);
  const zero = inspectProviderLogPayload(payload({ ...row, other: '{"cache_write_tokens":0,"usage_billing_path":"do-not-persist"}' }), expected);
  assert.equal(zero.counters.find(item => item.path === 'other.cache_write_tokens').value, 0);
  assert.deepEqual(zero.invalidProvenancePaths, ['other.usage_billing_path']); assert.ok(!JSON.stringify(zero).includes('do-not-persist'));
});

test('one supplier log GET uses the fixed HTTPS endpoint, disables redirects and never sends a model request', async () => {
  let calls = 0;
  const result = await queryHejuProviderUsage('synthetic-key', expected, async (url, options) => {
    calls++; assert.equal(url, hejuLogEndpoint); assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers.authorization, 'Bearer synthetic-key'); assert.equal(options.credentials, 'omit'); assert.equal(options.body, undefined);
    return Response.json(payload(row));
  });
  assert.equal(calls, 1); assert.equal(result.result, 'found'); assert.ok(!JSON.stringify(result).includes('synthetic-key'));
  const failed = await queryHejuProviderUsage('synthetic-key', expected, async () => new Response('private-secret-error', { status: 503 }));
  assert.equal(failed.code, 'SUPPLIER_HTTP_ERROR'); assert.ok(!JSON.stringify(failed).includes('private-secret-error'));
  await assert.rejects(queryHejuProviderUsage('synthetic-key', expected, async () => { throw new Error('network'); }));
});

test('bounded supplier response and input validation reject unsafe targets and malformed data without retrying', async () => {
  const args = ['--config', 'authorized.json', '--request-id', expected.requestId, '--stdin-key'];
  assert.equal(parseProviderUsageOptions(args).stdinKey, true);
  for (const input of [[], [...args, '--stdin-key'], [...args, '--url', 'https://other.invalid'], ['--config', 'x', '--request-id', '../x']]) assert.throws(() => parseProviderUsageOptions(input));
  const valid = { endpointType: 'openai-chat', baseUrl: 'https://www.hejuapi.com/v1', authentication: 'bearer', modelId: expected.modelId, keyEnvironment: 'SYNTHETIC_KEY' };
  assert.equal(hejuUsageLookupTarget([valid]).endpoint, hejuLogEndpoint);
  for (const baseUrl of ['http://www.hejuapi.com/v1', 'https://other.invalid/v1', 'https://www.hejuapi.com/v1?secret=x', 'https://user@www.hejuapi.com/v1']) assert.throws(() => hejuUsageLookupTarget([{ ...valid, baseUrl }]));
  let cancelled = false;
  const large = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); }, cancel() { cancelled = true; } });
  await assert.rejects(queryHejuProviderUsage('synthetic', expected, async () => new Response(large)), /RESPONSE_LIMIT/);
  assert.equal(cancelled, true);
  await assert.rejects(queryHejuProviderUsage('synthetic', expected, async () => new Response('not JSON')), /INVALID_JSON_RESPONSE/);
  assert.equal(inspectProviderLogPayload(payload(...Array(1001).fill(row)), expected).code, 'INVALID_LOG_RESPONSE');
});
