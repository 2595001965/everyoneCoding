import {enterCall,type PolicyContext} from '../call-policy.js';
import { setTimeout as delay } from 'node:timers/promises';
import { coalesceTextEvents } from '../stream-events.js';
import { ContractValidationError, fail, type JsonValue } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { resolvedSchema } from '../protocol.js';
import { readSSE } from '../openai/sse.js';
import { eventSchema, inputSchema, outcomeSchema, type AnthropicAttempt, type AnthropicEvent, type AnthropicInput, type AnthropicOutcome } from './protocol.js';
import { AnthropicParser } from './parser.js';
export function buildRequest(model: string, input: AnthropicInput, maxTokens = 1024) {
  return { model, stream: true, max_tokens: maxTokens, ...(input.system?.length ? { system: input.system } : {}), messages: input.messages, ...(input.tools.length ? { tools: input.tools, tool_choice: input.toolChoice } : {}) };
}
export type StreamOptions = { policyContext?: PolicyContext; logicalRequestId: string; signal: AbortSignal; onEvent: (event: AnthropicEvent) => Promise<void>; onAttempt: (attempt: AnthropicAttempt) => Promise<void> };
function containsSecret(value: unknown, secret: string): boolean { if (typeof value === 'string') return value.includes(secret); if (Array.isArray(value)) return value.some(item => containsSecret(item, secret)); if (value && typeof value === 'object') return Object.entries(value).some(([key, item]) => key.includes(secret) || containsSecret(item, secret)); return false; }
function scrub(value: unknown, secret: string): unknown { if (typeof value === 'string') return value.split(secret).join('[REDACTED]'); if (Array.isArray(value)) return value.map(item => scrub(item, secret)); if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item, secret)])); return value; }
export function validateAnthropicRequest(snapshot: unknown, request: unknown, credential: string | undefined) {
  const resolved = resolvedSchema.parse(snapshot); const input = inputSchema.parse(request); const settings = resolved.provider.settings!;
  if (!settings || resolved.model.model.endpointType !== 'anthropic-messages' || !resolved.provider.endpointTypes.includes('anthropic-messages') || resolved.model.model.providerId !== resolved.provider.ref.stableId || resolved.model.model.configVersion !== resolved.provider.configVersion) fail('CONFLICT', '$.model', 'Invalid pinned Anthropic configuration');
  const capabilities = resolved.model.settings?.capabilities;
  if (capabilities?.streaming !== 'supported') fail('UNSUPPORTED_FEATURE', '$.capabilities.streaming', '仅调用明确声明支持流式的模型；unknown/unavailable 不探测');
  const toolHistory = input.messages.some(m => m.content.some(b => b.type !== 'text'));
  if ((input.tools.length || toolHistory) && capabilities.tools !== 'supported') fail('UNSUPPORTED_FEATURE', '$.capabilities.tools', '渠道未声明工具能力；先明确配置');
  const usesCache = input.system?.some(b => b.cache_control) || input.tools.some(t => t.cache_control) || input.messages.some(m => m.content.some(b => 'cache_control' in b && b.cache_control));
  if (usesCache && capabilities.cache !== 'supported') fail('UNSUPPORTED_FEATURE', '$.capabilities.cache', '缓存能力未声明；禁止发送缓存断点');
  if (settings.parameters.reasoningEffort !== undefined) fail('UNSUPPORTED_FEATURE', '$.parameters.reasoningEffort', 'Anthropic Messages 不支持此 OpenAI reasoningEffort 参数；先修改渠道配置');
  if (settings.authentication !== 'none' && !credential || credential && !/^[\x21-\x7e]{1,8192}$/.test(credential)) fail('INVALID_VALUE', '$.credential', '后台凭据不可用');
  if (credential && containsSecret(input, credential)) fail('INVALID_VALUE', '$.input', '请求含已知凭据；拒绝发送');
  return { resolved, input, settings };
}
async function streamAnthropicInternal(snapshot: unknown, request: unknown, credential: string | undefined, options: StreamOptions): Promise<AnthropicOutcome> {
  const { resolved, input, settings } = validateAnthropicRequest(snapshot, request, credential);
  const body = JSON.stringify(buildRequest(resolved.model.model.modelId, input, settings.parameters.maxOutputTokens));
  let sequence = 0;
  const persistAttempt = async (attempt: AnthropicAttempt) => { const safe = structuredClone(attempt); if (credential && containsSecret(safe.usage, credential)) safe.usage = { ...safe.usage, raw: { redacted: true } }; if (credential && safe.responseId?.includes(credential)) safe.responseId = '[REDACTED]'; await options.onAttempt(safe); };
  for (let retry = 0; retry <= settings.retries; retry++) {
    const attempt: AnthropicAttempt = { id: createStableId(), startedAt: new Date().toISOString(), state: 'sending', usage: { status: 'unknown' } };
    const buffered = coalesceTextEvents(async (kind: AnthropicEvent['kind'], payload: JsonValue) => {
      if (++sequence > 2000) throw new Error('Event limit');
      await options.onEvent(eventSchema.parse({ sequence, logicalRequestId: options.logicalRequestId, attemptId: attempt.id, timestamp: new Date().toISOString(), kind, payload }));
    });
    const emit = async (kind: AnthropicEvent['kind'], payload: JsonValue) => {
      if (credential && containsSecret(payload, credential)) throw new Error('Credential echo rejected');
      if (credential && payload && typeof payload === 'object' && !Array.isArray(payload) && typeof payload.delta === 'string') {
        let delta = payload.delta; for (let size = Math.min(credential.length - 1, delta.length); size > 0; size--) if (delta.endsWith(credential.slice(0, size))) { delta = delta.slice(0, -size) + '[REDACTED]'; break; } payload = { ...payload, delta };
      }
      await buffered.emit(kind, payload);
    };
    const parser = new AnthropicParser(input, emit); const controller = new AbortController(); const abort = () => controller.abort(); options.signal.addEventListener('abort', abort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined; let sent = false, received = false;
    const outcome = (state: AnthropicOutcome['state'], reason: string) => {
      const observed = (condition: boolean): 'observed' | 'unknown' => condition ? 'observed' : 'unknown';
      const value = { state, text: parser.text, content: state === 'completed' ? parser.content : [], tools: state === 'completed' ? parser.tools : [], usage: parser.usage, ...(parser.stopReason ? { stopReason: parser.stopReason } : {}),
        capabilities: { source: 'request-observation', streaming: observed(parser.terminal), tools: observed(state === 'completed' && parser.tools.length > 0), usage: observed(parser.usage.status === 'actual'), cacheFields: observed(parser.usage.cacheRead !== undefined && parser.usage.cacheWrite !== undefined) }, reason };
      if (credential && containsSecret(value.usage, credential)) value.usage = { ...value.usage, raw: { redacted: true } };
      return outcomeSchema.parse(credential ? scrub(value, credential) : value);
    };
    try {
      if (options.signal.aborted) return outcome('cancelled', '发送前已取消');
      await persistAttempt(attempt); await emit('attempt', { retry });
      if (options.signal.aborted) return outcome('cancelled', '发送前已取消');
      timer = setTimeout(abort, settings.timeoutMs);
      const headers: Record<string, string> = { Accept: 'text/event-stream', 'Content-Type': 'application/json', 'anthropic-version': settings.parameters.anthropicVersion ?? '2023-06-01', 'X-Client-Request-Id': attempt.id };
      if (settings.authentication === 'bearer') headers.Authorization = 'Bearer ' + credential; if (settings.authentication === 'api-key') headers['x-api-key'] = credential!;
      sent = true; const response = await fetch(settings.baseUrl.replace(/\/$/, '') + '/messages', { method: 'POST', headers, body, redirect: 'manual', signal: controller.signal }); received = true;
      attempt.httpStatus = response.status; const upstream = response.headers.get('request-id') ?? response.headers.get('x-request-id');
      if (upstream) { if (upstream.length > 200 || /[\r\n\0]/.test(upstream) || credential && upstream.includes(credential)) throw new Error('Invalid request ID'); attempt.upstreamRequestId = upstream; }
      if (!response.ok) {
        await response.body?.cancel(); const remoteUnknown = response.status >= 500 || response.status === 408; attempt.state = remoteUnknown ? 'unknown' : 'rejected'; await persistAttempt(attempt);
        if (response.status === 429 && retry < settings.retries && !options.signal.aborted) {
          await emit('retry', { httpStatus: response.status, reason: '明确限流拒绝且未开始流式；没有执行工具' });
          const retryAfter = response.headers.get('retry-after'); const wait = retryAfter && /^\d+$/.test(retryAfter) ? Math.min(Number(retryAfter) * 1000, 30000) : Math.min(500 * 2 ** retry, 5000);
          if (timer) clearTimeout(timer); await delay(wait, undefined, { signal: options.signal }); continue;
        }
        await emit('error', { category: [401, 403].includes(response.status) ? 'authentication' : response.status === 429 ? 'rate-limit' : 'http', httpStatus: response.status });
        return outcome(remoteUnknown ? 'unknown' : 'failed', 'HTTP ' + response.status + '；核对渠道/鉴权及上游结果；错误正文未读取，未自动重试');
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim() !== 'text/event-stream' || !response.body) { await response.body?.cancel(); throw new Error('Expected SSE'); }
      await persistAttempt(attempt);
      let frames = 0;
      for await (const frame of readSSE(response.body)) { if (++frames > 20000) throw new Error('Transport event limit'); await parser.accept(frame.data, frame.event); if (credential && containsSecret({ text: parser.text, content: parser.content }, credential)) throw new Error('Credential echo'); if (parser.terminal) break; }
      if (!parser.terminal) throw new Error('Stream ended before message_stop');
      attempt.state = 'completed'; attempt.usage = parser.usage; if (parser.responseId) attempt.responseId = parser.responseId; await persistAttempt(attempt);
      const result = outcome(parser.incomplete ? 'incomplete' : 'completed', parser.incomplete ? '上游截断/暂停/拒绝；保留文本和用量，工具不可执行' : '完整 message_stop 及内容块已校验；工具仅作为数据返回');
      await emit('complete', { state: result.state, toolCount: result.tools.length }); return result;
    } catch (error) {
      await buffered.flush();
      attempt.state = sent ? 'unknown' : 'rejected'; attempt.usage = parser.usage; if (parser.responseId) attempt.responseId = parser.responseId; await persistAttempt(attempt);
      const category = options.signal.aborted ? 'cancelled' : controller.signal.aborted ? 'timeout' : received ? 'protocol-or-stream' : 'connection';
      const failureCode = error instanceof ContractValidationError ? error.issues[0]?.code : error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z_]{1,64}$/.test(error.code) ? error.code : 'UNKNOWN';
      await emit('error', { category, remoteResult: sent ? 'unknown' : 'not-sent', automaticRetry: false, failureCode: failureCode ?? 'UNKNOWN' });
      const detail = error instanceof ContractValidationError ? '（' + error.issues.map(issue => issue.code + ' ' + issue.path).join('；') + '）' : '';
      return outcome(options.signal.aborted ? 'cancelled' : sent ? 'unknown' : 'failed', category + detail + '；保留已收到文本/用量；先核对请求 ID，未自动重试');
    } finally { if (timer) clearTimeout(timer); options.signal.removeEventListener('abort', abort); }
  }
  throw new Error('Unreachable retry state');
}

export async function streamAnthropic(snapshot:unknown,request:unknown,credential:string|undefined,options:StreamOptions):Promise<AnthropicOutcome>{
 const resolved=resolvedSchema.parse(snapshot),input=inputSchema.parse(request),finish=await enterCall(options.policyContext,resolved,input,options.logicalRequestId);
 const attempts=new Map<string,AnthropicAttempt>();
 try{return await streamAnthropicInternal(snapshot,request,credential,{...options,onAttempt:async a=>{attempts.set(a.id,structuredClone(a));await options.onAttempt(a);}});}
 finally{await finish?.([...attempts.values()]);}
}
import '../system-trust.js';
