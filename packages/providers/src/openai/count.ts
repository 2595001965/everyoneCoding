import '../system-trust.js';
import { createHash } from 'node:crypto';
import { resolvedSchema } from '../protocol.js';
import { inputSchema } from './protocol.js';
import { buildRequest } from './index.js';

export type InputTokenCount = { status: 'actual'; inputTokens: number; inputHash: string; requestHash: string; requestId?: string; source: 'provider-responses-input-tokens' } | { status: 'unsupported'; httpStatus: 404 | 405 | 501; inputHash: string; requestHash: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function contains(value: unknown, secret: string): boolean {
  if (typeof value === 'string') return value.includes(secret);
  if (Array.isArray(value)) return value.some(item => contains(item, secret));
  return Boolean(value && typeof value === 'object' && Object.entries(value).some(([key, item]) => key.includes(secret) || contains(item, secret)));
}

// A preflight count uses the same pinned provider/model, input, tools and
// reasoning settings as generation. It neither creates a response nor retries.
// Explicitly unsupported routes are distinct from all transport/auth failures.
export async function countOpenAIInput(snapshot: unknown, request: unknown, credential: string | undefined, options: { signal: AbortSignal }): Promise<InputTokenCount> {
  const resolved = resolvedSchema.parse(snapshot), input = inputSchema.parse(request), settings = resolved.provider.settings;
  if (!settings || resolved.model.model.endpointType !== 'openai-responses' || !resolved.provider.endpointTypes.includes('openai-responses') || resolved.model.model.providerId !== resolved.provider.ref.stableId || resolved.model.model.configVersion !== resolved.provider.configVersion) throw Error('Invalid pinned Responses token count configuration');
  if (settings.authentication !== 'none' && !credential || credential && !/^[\x21-\x7e]{1,8192}$/.test(credential)) throw Error('Token count credentials unavailable');
  if (credential && contains(input, credential)) throw Error('Token count input contains a known credential; no request sent');
  if (options.signal.aborted) throw Error('Token count cancelled before send; generation not sent');
  const wire = buildRequest('openai-responses', resolved.model.model.modelId, input, settings.parameters, resolved.model.settings?.capabilities.usage === 'supported') as Record<string, unknown>;
  const payload = Object.fromEntries(['model', 'input', 'tools', 'tool_choice', 'reasoning'].filter(key => Object.hasOwn(wire, key)).map(key => [key, wire[key]]));
  const inputHash = hash(input), requestHash = hash(payload);
  const controller = new AbortController(), abort = () => controller.abort(); options.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, settings.timeoutMs);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (settings.authentication === 'bearer') headers.Authorization = 'Bearer ' + credential;
    if (settings.authentication === 'api-key') headers['x-api-key'] = credential!;
    const response = await fetch(settings.baseUrl.replace(/\/$/, '') + '/responses/input_tokens', { method: 'POST', body: JSON.stringify(payload), headers, redirect: 'manual', signal: controller.signal });
    if ([404, 405, 501].includes(response.status)) { await response.body?.cancel(); return { status: 'unsupported', httpStatus: response.status as 404 | 405 | 501, inputHash, requestHash }; }
    if (!response.ok) { await response.body?.cancel(); throw Error('Token count rejected (HTTP ' + response.status + '); generation not sent'); }
    if (response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json' || !response.body) { await response.body?.cancel(); throw Error('Invalid token count response; generation not sent'); }
    const reader = response.body.getReader(); let bytes = 0; const chunks: Uint8Array[] = [];
    try { while (true) { const part = await reader.read(); if (part.done) break; bytes += part.value.length; if (bytes > 16384) { await reader.cancel(); throw Error('Token count response exceeds limit; generation not sent'); } chunks.push(part.value); } } finally { reader.releaseLock(); }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    if (!value || value.object !== 'response.input_tokens' || !Number.isSafeInteger(value.input_tokens) || Number(value.input_tokens) <= 0 || Object.keys(value).some(key => !['object', 'input_tokens'].includes(key))) throw Error('Invalid token count measurement; generation not sent');
    const requestId = response.headers.get('x-request-id');
    if (requestId && (requestId.length > 200 || /[\r\n\0]/.test(requestId) || credential && requestId.includes(credential))) throw Error('Invalid token count request identity; generation not sent');
    return { status: 'actual', inputTokens: Number(value.input_tokens), inputHash, requestHash, ...(requestId ? { requestId } : {}), source: 'provider-responses-input-tokens' };
  } catch (error) {
    if (controller.signal.aborted) throw Error(options.signal.aborted ? 'Token count cancelled; generation not sent' : 'Token count timed out; generation not sent');
    if (error instanceof Error && /^(?:Invalid token count|Token count (?:rejected|response))/.test(error.message)) throw error;
    throw Error('Token count connection or protocol failed; generation not sent');
  } finally { clearTimeout(timer); options.signal.removeEventListener('abort', abort); }
}
