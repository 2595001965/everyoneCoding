// Codes come from local protocol checks. Never include upstream text, JSON
// parser messages, arbitrary headers or credentials in client diagnostics.
const errorCodes = new Set(['server_error','rate_limit_exceeded','insufficient_quota','invalid_api_key','invalid_request_error','authentication_error','permission_error','not_found_error','request_too_large','overloaded_error','api_error',
  'bad_response_status_code','bad_response','bad_response_body','empty_response','read_response_body_failed','do_request_failed','invalid_request','model_not_found','channel:response_time_exceeded','channel:no_available_key']);
const errorTypes = new Set(['server_error','rate_limit_error','invalid_request_error','authentication_error','permission_error','not_found_error','overloaded_error','api_error','upstream_error','new_api_error','openai_error']);
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function safeUpstreamError(value: unknown, secrets: readonly string[] = []) {
  const error = object(value);
  const known = (value: unknown, allowed: Set<string>) => typeof value !== 'string' ? 'absent' : allowed.has(value) && !secrets.some(secret => secret && value.includes(secret)) ? value : 'other';
  const code = known(error.code, errorCodes), type = known(error.type, errorTypes);
  // New API's documented bad-status error uses param for the upstream HTTP
  // status. Other arbitrary param/message/metadata values are never copied.
  const status = code === 'bad_response_status_code' && typeof error.param === 'string' && /^[45]\d{2}$/.test(error.param) ? Number(error.param) : undefined;
  return { code, type, ...(status !== undefined ? { httpStatus: status } : {}) };
}
const connectionCodes = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT']);
export function safeConnectionCode(error: unknown) {
  const value = object(error), cause = object(value.cause);
  return [cause.code, value.code].find((code): code is string => typeof code === 'string' && connectionCodes.has(code));
}
// Failed HTTP requests need a useful diagnostic without retaining their body.
// Read only a small JSON response, bounded in bytes and time; persist closed
// code/type tags only. This never authorizes retries or zero-cost settlement.
export async function readHTTPError(response: Response, secrets: readonly string[] = []) {
  if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json' || !response.body) { await response.body?.cancel(); return; }
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let bytes = 0;
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, 1000);
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength; if (bytes > 8192) return;
      chunks.push(value);
    }
    const parsed = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))));
    if (!parsed.error || typeof parsed.error !== 'object' || Array.isArray(parsed.error)) return;
    return safeUpstreamError(parsed.error, secrets);
  } catch { return; }
  finally { clearTimeout(timer); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export class StreamProtocolError extends Error {
  readonly eventKind?: string;
  readonly upstreamError?: ReturnType<typeof safeUpstreamError>;
  constructor(readonly code: string, eventKind?: string, upstreamError?: unknown) {
    super(code); this.name = 'StreamProtocolError';
    if (eventKind !== undefined) this.eventKind = ['error', 'response.failed', 'response.in_progress', 'response.output_item.added', 'response.output_text.delta', 'response.completed', 'response.incomplete'].includes(eventKind) ? eventKind : 'other';
    if (upstreamError !== undefined) this.upstreamError = safeUpstreamError(upstreamError);
  }
}
