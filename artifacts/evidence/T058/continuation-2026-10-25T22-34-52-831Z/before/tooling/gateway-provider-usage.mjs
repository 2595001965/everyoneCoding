// Read-only supplier log inspection. A log field is evidence to review, never
// a fabricated stream counter or permission to settle an existing reservation.
export const hejuLogEndpoint = 'https://www.hejuapi.com/api/log/token';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const requestIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const counterPaths = [
  'prompt_tokens', 'completion_tokens', 'total_tokens',
  'usage.prompt_tokens', 'usage.completion_tokens', 'usage.total_tokens',
  'usage.prompt_tokens_details.cached_tokens', 'usage.prompt_tokens_details.cache_write_tokens',
  'other.cache_tokens', 'other.cache_creation_tokens',
  'other.cache_creation_5m_tokens', 'other.cache_creation_1h_tokens',
  'other.cache_write_tokens', 'other.cache_creation_tokens_5m',
  'other.cache_creation_tokens_1h', 'other.input_tokens_total'
];
const billingPaths = ['local', 'upstream', 'billing-usage-openai', 'billing-usage-openai-estimated', 'billing-usage-anthropic', 'billing-usage-anthropic-estimated', 'billing-usage-gemini', 'billing-usage-gemini-estimated'];
const provenancePaths = ['other.usage_billing_path', 'other.admin_info.usage_billing_path', 'other.local_count_tokens', 'other.admin_info.local_count_tokens'];
const atPath = (source, path) => path.split('.').reduce((value, key) => object(value) ? value[key] : undefined, source);

export function parseProviderUsageOptions(args) {
  const options = { stdinKey: false }, seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!['--config', '--request-id', '--stdin-key'].includes(arg) || seen.has(arg)) throw new Error('INVALID_OPTIONS');
    seen.add(arg);
    if (arg === '--stdin-key') options.stdinKey = true;
    else {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error('INVALID_OPTIONS');
      options[arg === '--config' ? 'config' : 'requestId'] = value;
    }
  }
  if (!options.config || !requestIdPattern.test(options.requestId ?? '')) throw new Error('INVALID_OPTIONS');
  return options;
}

export function hejuUsageLookupTarget(config) {
  const channel = config.find(item => item.endpointType === 'openai-chat');
  if (!channel || channel.authentication !== 'bearer') throw new Error('INVALID_LOOKUP_CHANNEL');
  const url = new URL(channel.baseUrl);
  if (url.origin !== 'https://www.hejuapi.com' || !['/v1', '/v1/'].includes(url.pathname) || url.username || url.password || url.search || url.hash) throw new Error('INVALID_LOOKUP_CHANNEL');
  return { endpoint: hejuLogEndpoint, modelId: channel.modelId, keyEnvironment: channel.keyEnvironment };
}

export function inspectProviderLogPayload(payload, expected) {
  if (!requestIdPattern.test(expected.requestId) || typeof expected.modelId !== 'string' || !expected.modelId) throw new Error('INVALID_LOOKUP_IDENTITY');
  const base = { schemaVersion: 1, inspectionVersion: 2, scope: 'read-only-provider-log', requestId: expected.requestId, modelId: expected.modelId, settlementEligible: false, inferredCounters: false };
  if (!object(payload) || payload.success !== true) return { ...base, result: 'rejected', code: 'SUPPLIER_REJECTED' };
  if (!Array.isArray(payload.data) || payload.data.length > 1000) return { ...base, result: 'rejected', code: 'INVALID_LOG_RESPONSE' };
  const matches = payload.data.filter(row => object(row) && row.request_id === expected.requestId);
  if (!matches.length) return { ...base, result: 'not_found', code: 'NOT_IN_RETURNED_LOG_WINDOW' };
  if (matches.length !== 1) return { ...base, result: 'rejected', code: 'AMBIGUOUS_REQUEST_ID' };
  const row = matches[0];
  if (row.model_name !== expected.modelId || row.type !== 2) return { ...base, result: 'rejected', code: 'LOG_IDENTITY_OR_TYPE_MISMATCH' };
  let other = row.other;
  if (typeof other === 'string') {
    if (Buffer.byteLength(other) > 65536) return { ...base, result: 'rejected', code: 'INVALID_LOG_METADATA' };
    try { other = JSON.parse(other); } catch { return { ...base, result: 'rejected', code: 'INVALID_LOG_METADATA' }; }
  }
  if (other != null && !object(other)) return { ...base, result: 'rejected', code: 'INVALID_LOG_METADATA' };
  const source = { ...row, other }, counters = [], invalidCounterPaths = [], fieldCoverage = [];
  for (const path of counterPaths) {
    const value = atPath(source, path);
    fieldCoverage.push({ path, state: value === undefined ? 'absent' : count(value) ? 'present' : 'invalid' });
    if (value === undefined) continue;
    if (count(value)) counters.push({ path, value });
    else invalidCounterPaths.push(path);
  }
  const provenance = [], invalidProvenancePaths = [];
  for (const path of provenancePaths) {
    const value = atPath(source, path);
    if (value === undefined) continue;
    if (path.endsWith('local_count_tokens') ? typeof value === 'boolean' : billingPaths.includes(value)) provenance.push({ path, value });
    else invalidProvenancePaths.push(path);
  }
  return { ...base, result: invalidCounterPaths.length ? 'rejected' : 'found', code: invalidCounterPaths.length ? 'INVALID_COUNTER' : 'EXACT_LOG_FOUND',
    ...(count(row.created_at) ? { createdAtUnixSeconds: row.created_at } : {}), counters, invalidCounterPaths, fieldCoverage, provenance, invalidProvenancePaths,
    interpretation: 'Verbatim numeric log fields only. Missing counters stay absent. Alias semantics and upstream provenance require review before any ledger reconciliation.' };
}

export async function queryHejuProviderUsage(secret, expected, fetcher = fetch) {
  if (typeof secret !== 'string' || !secret || /[\r\n]/.test(secret)) throw new Error('INVALID_CREDENTIAL');
  if (!requestIdPattern.test(expected.requestId) || typeof expected.modelId !== 'string' || !expected.modelId) throw new Error('INVALID_LOOKUP_IDENTITY');
  const response = await fetcher(hejuLogEndpoint, { method: 'GET', headers: { authorization: 'Bearer ' + secret, accept: 'application/json' },
    redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
  if (!response.ok) { await response.body?.cancel(); return { result: 'rejected', code: 'SUPPLIER_HTTP_ERROR', httpStatus: response.status, settlementEligible: false, inferredCounters: false }; }
  if (!response.body) throw new Error('EMPTY_RESPONSE');
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('RESPONSE_LIMIT'); }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally { reader.releaseLock(); }
  let payload;
  try { payload = JSON.parse(body); } catch { throw new Error('INVALID_JSON_RESPONSE'); }
  return { ...inspectProviderLogPayload(payload, expected), httpStatus: response.status };
}
