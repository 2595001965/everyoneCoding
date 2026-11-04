import { createHash } from 'node:crypto';
import { supplierLogUsageSchema, type UsageRecord } from '@everyonecode/contracts';

export const hejuLogURL = 'https://www.hejuapi.com/api/log/token';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const writeFields = ['cache_write_tokens', 'cache_creation_tokens', 'cache_creation_tokens_5m', 'cache_creation_tokens_1h'] as const;

// Contract source: New API service/text_quota.go, positive-only SetPublic for
// cache write/creation/TTL; log_info_generate.go always writes cache_tokens.
// These are supplier-recorded billing counters, not reconstructed stream fields.
export function readHejuConsumption(payload: unknown, usage: UsageRecord, observedAt = new Date().toISOString()) {
  if (!usage.upstreamRequestId || usage.upstreamReference?.kind !== 'http-request' || usage.model.endpointType !== 'openai-chat' || usage.usageInfo?.origin !== 'live' || usage.usageInfo.state !== 'completed') throw new Error('LOG_IDENTITY_REQUIRED');
  if (!object(payload) || payload.success !== true || !Array.isArray(payload.data) || payload.data.length > 1000) throw new Error('INVALID_LOG_RESPONSE');
  const rows = payload.data.filter(row => object(row) && row.request_id === usage.upstreamRequestId);
  if (rows.length !== 1) throw new Error(rows.length ? 'AMBIGUOUS_REQUEST_ID' : 'LOG_NOT_AVAILABLE');
  const row = rows[0] as Record<string, unknown>;
  if (row.model_name !== usage.model.modelId || row.type !== 2 || !count(row.created_at)) throw new Error('LOG_IDENTITY_MISMATCH');
  if (row.created_at * 1000 < Date.parse(usage.timestamp) - 30000 || row.created_at * 1000 > Date.parse(observedAt) + 30000) throw new Error('LOG_TIME_MISMATCH');
  let other: unknown = row.other;
  if (typeof other === 'string') { if (Buffer.byteLength(other) > 65536) throw new Error('LOG_METADATA_LIMIT'); other = JSON.parse(other); }
  if (!object(other)) throw new Error('INVALID_LOG_METADATA');
  if (other.admin_info !== undefined && !object(other.admin_info)) throw new Error('INVALID_LOG_PROVENANCE');
  for (const meta of [other, other.admin_info]) if (object(meta)) {
    if (meta.local_count_tokens === true || typeof meta.usage_billing_path === 'string' && (meta.usage_billing_path === 'local' || meta.usage_billing_path.endsWith('-estimated'))) throw new Error('ESTIMATED_LOG_USAGE');
    if (meta.local_count_tokens !== undefined && typeof meta.local_count_tokens !== 'boolean') throw new Error('INVALID_LOG_PROVENANCE');
    if (meta.usage_billing_path !== undefined && !['upstream', 'billing-usage-openai', 'billing-usage-anthropic', 'billing-usage-gemini'].includes(String(meta.usage_billing_path))) throw new Error('INVALID_LOG_PROVENANCE');
  }
  if (!count(row.prompt_tokens) || !count(row.completion_tokens) || !count(other.cache_tokens)) throw new Error('MISSING_LOG_COUNTER');
  if (usage.usageInfo.totalInput.status !== 'actual' || usage.usageInfo.totalOutput.status !== 'actual' || row.prompt_tokens !== usage.usageInfo.totalInput.value || row.completion_tokens !== usage.usageInfo.totalOutput.value) throw new Error('STREAM_LOG_COUNTER_CONFLICT');
  for (const field of writeFields) if (other[field] !== undefined && !count(other[field])) throw new Error('INVALID_CACHE_WRITE');
  const splitPresent = other.cache_creation_tokens_5m !== undefined || other.cache_creation_tokens_1h !== undefined;
  const split = Number(other.cache_creation_tokens_5m ?? 0) + Number(other.cache_creation_tokens_1h ?? 0);
  const write = other.cache_write_tokens ?? other.cache_creation_tokens ?? split;
  if (!count(write) || splitPresent && split !== write || other.cache_creation_tokens !== undefined && other.cache_creation_tokens !== write) throw new Error('CACHE_WRITE_CONFLICT');
  if (other.cache_tokens + write > row.prompt_tokens) throw new Error('CACHE_COUNTER_CONFLICT');
  const safe = { schemaVersion: 1, source: 'heju-newapi-consumption-log', serialization: 'positive-cache-write-fields-v1',
    requestId: usage.upstreamRequestId, modelId: usage.model.modelId, observedAt, createdAtUnixSeconds: row.created_at,
    inputTokens: row.prompt_tokens, outputTokens: row.completion_tokens, cacheReadTokens: other.cache_tokens, cacheWriteTokens: write,
    omittedWriteFields: writeFields.filter(field => other[field] === undefined) };
  return supplierLogUsageSchema.parse({ ...safe, evidenceHash: createHash('sha256').update(JSON.stringify(safe)).digest('hex') });
}

export async function fetchHejuConsumption(secret: string, usage: UsageRecord, fetcher: typeof fetch = fetch) {
  if (!/^[\x21-\x7e]{1,4096}$/.test(secret)) throw new Error('INVALID_CREDENTIAL');
  const response = await fetcher(hejuLogURL, { method: 'GET', headers: { authorization: 'Bearer ' + secret, accept: 'application/json' },
    redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('LOG_HTTP_FAILURE'); }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '', bytes = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('LOG_RESPONSE_LIMIT'); } body += decoder.decode(value, { stream: true }); } body += decoder.decode(); }
  finally { reader.releaseLock(); }
  return readHejuConsumption(JSON.parse(body), usage);
}
