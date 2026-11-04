import {enterCall,type PolicyContext} from '../call-policy.js';
import '../system-trust.js';
import { setTimeout as delay } from 'node:timers/promises';
import { ContractValidationError, type JsonValue } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { resolvedSchema } from '../protocol.js';
import { eventSchema, inputSchema, outcomeSchema, type OpenAIAttempt, type OpenAIEvent, type OpenAIInput, type OpenAIOutcome } from './protocol.js';
import { OpenAIParser } from './parsers.js';
import { readSSE } from './sse.js';
import { StreamProtocolError, readHTTPError, safeConnectionCode } from './stream-error.js';
import { coalesceTextEvents } from '../stream-events.js';
export { countOpenAIInput, type InputTokenCount } from './count.js';
export function buildRequest(endpoint: 'openai-chat' | 'openai-responses', model: string, input: OpenAIInput, parameters: { maxOutputTokens?: number; reasoningEffort?: string }, usage: boolean) {
  const tools = input.tools.map(tool => endpoint === 'openai-chat' ? { type: 'function', function: { ...tool, strict: false } } : { type: 'function', ...tool, strict: false });
  if (endpoint === 'openai-chat') {
    if (input.responseContext?.length) throw new Error('Responses reasoning context cannot be sent to Chat');
    if (input.messages.some(message => message.role === 'assistant' && message.phase !== undefined)) throw new Error('Responses assistant phase cannot be sent to Chat');
    return { model, stream: true, ...(usage ? { stream_options: { include_usage: true } } : {}), messages: input.messages.map(message => message.role === 'tool' ? { role: 'tool', tool_call_id: message.callId, content: message.content } : message.role === 'assistant' ? { role: 'assistant', content: message.content, ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) } : {}) } : message),
      ...(tools.length ? { tools, tool_choice: input.toolChoice } : {}), ...(parameters.maxOutputTokens ? { max_completion_tokens: parameters.maxOutputTokens } : {}), ...(parameters.reasoningEffort ? { reasoning_effort: parameters.reasoningEffort } : {}) };
  }
  const contextIndex = input.messages.reduce((latest, message, index) => message.role === 'assistant' ? index : latest, -1);
  const messages = input.messages.flatMap((message, index): JsonValue[] => {
    const items: JsonValue[] = message.role === 'tool' ? [{ type: 'function_call_output', call_id: message.callId, output: message.content }] : message.role === 'assistant' ? [...(message.content || message.phase !== undefined ? [{ role: message.role, content: message.content, ...(message.phase !== undefined ? { phase: message.phase } : {}) }] : []), ...(message.toolCalls ?? []).map(call => ({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.arguments }))] : [{ role: message.role, content: message.content }];
    return index === contextIndex ? [...(input.responseContext ?? []), ...items] : items;
  });
  return { model, stream: true, store: false, include: ['reasoning.encrypted_content'], input: messages, ...(tools.length ? { tools, tool_choice: input.toolChoice } : {}), ...(parameters.maxOutputTokens ? { max_output_tokens: parameters.maxOutputTokens } : {}), ...(parameters.reasoningEffort ? { reasoning: { effort: parameters.reasoningEffort } } : {}) };
}
export type StreamOptions = { policyContext?: PolicyContext; logicalRequestId: string; signal: AbortSignal; onEvent: (event: OpenAIEvent) => Promise<void>; onAttempt: (attempt: OpenAIAttempt) => Promise<void> };
function containsSecret(value: unknown, secret: string): boolean { if (typeof value === 'string') return value.includes(secret); if (Array.isArray(value)) return value.some(item => containsSecret(item, secret)); if (value && typeof value === 'object') return Object.entries(value).some(([key, item]) => key.includes(secret) || containsSecret(item, secret)); return false; }
function scrub(value: unknown, secret: string): unknown { if (typeof value === 'string') return value.split(secret).join('[REDACTED]'); if (Array.isArray(value)) return value.map(item => scrub(item, secret)); if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item, secret)])); return value; }
// Called only by a trusted background consumer. The adapter never executes tools.
async function streamOpenAIInternal(snapshot: unknown, request: unknown, credential: string | undefined, options: StreamOptions): Promise<OpenAIOutcome> {
  const resolved = resolvedSchema.parse(snapshot); const input = inputSchema.parse(request); const settings = resolved.provider.settings!; const endpoint = resolved.model.model.endpointType;
  if (!settings || !['openai-chat', 'openai-responses'].includes(endpoint) || !resolved.provider.endpointTypes.includes(endpoint) || resolved.model.model.providerId !== resolved.provider.ref.stableId || resolved.model.model.configVersion !== resolved.provider.configVersion) throw new Error('Invalid pinned OpenAI configuration');
  const capabilities = resolved.model.settings?.capabilities;
  if (capabilities?.streaming !== 'supported') throw new Error('仅调用明确声明支持流式的模型；unknown/unavailable 不探测');
  if (input.tools.length && capabilities.tools !== 'supported') throw new Error('渠道未声明工具能力；先明确配置，不能发送工具探测');
  if (settings.authentication !== 'none' && !credential || credential && !/^[\x21-\x7e]{1,8192}$/.test(credential)) throw new Error('后台凭据不可用');
  const body = JSON.stringify(buildRequest(endpoint as 'openai-chat' | 'openai-responses', resolved.model.model.modelId, input, settings.parameters, capabilities.usage === 'supported'));
  if (credential && containsSecret(input, credential)) throw new Error('请求含已知凭据；拒绝发送');
  let sequence = 0;
    const persistAttempt = async (attempt: OpenAIAttempt) => { const safe = structuredClone(attempt); if (credential && containsSecret(safe.usage, credential)) safe.usage = { ...safe.usage, raw: { redacted: true } }; if (credential && safe.responseId?.includes(credential)) safe.responseId = '[REDACTED]'; await options.onAttempt(safe); };
  for (let retry = 0; retry <= settings.retries; retry++) {
    const attempt: OpenAIAttempt = { id: createStableId(), startedAt: new Date().toISOString(), state: 'sending', usage: { status: 'unknown' } };
    const buffered = coalesceTextEvents(async (kind: OpenAIEvent['kind'], payload: JsonValue) => {
      if (++sequence > 2000) throw new StreamProtocolError('EVENT_LIMIT');
      await options.onEvent(eventSchema.parse({ sequence, logicalRequestId: options.logicalRequestId, attemptId: attempt.id, timestamp: new Date().toISOString(), kind, payload }));
    });
    const emit = async (kind: OpenAIEvent['kind'], payload: JsonValue) => {
      if (credential && containsSecret(payload, credential)) throw new StreamProtocolError('CREDENTIAL_ECHO');
      if (credential && payload && typeof payload === 'object' && !Array.isArray(payload) && typeof payload.delta === 'string') {
        let delta = payload.delta; for (let size = Math.min(credential.length - 1, delta.length); size > 0; size--) if (delta.endsWith(credential.slice(0, size))) { delta = delta.slice(0, -size) + '[REDACTED]'; break; } payload = { ...payload, delta };
      }
      await buffered.emit(kind, payload);
    };
    const parser = new OpenAIParser(endpoint as 'openai-chat' | 'openai-responses', input, emit);
    const controller = new AbortController(); const abort = () => controller.abort(); options.signal.addEventListener('abort', abort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined; let sent = false, received = false;
    const outcome = (state: OpenAIOutcome['state'], reason: string) => {
      const value = { state, text: parser.text, refusal: parser.refusal, ...(parser.responseMessages ? { responseMessages: parser.responseMessages } : {}), ...(state === 'completed' && parser.finalText !== undefined ? { finalText: parser.finalText } : {}), tools: state === 'completed' ? parser.tools : [], responseContext: state === 'completed' ? parser.responseContext : [], usage: parser.usage, reason };
      if (credential && containsSecret(value.usage, credential)) value.usage = { ...value.usage, raw: { redacted: true } };
      return outcomeSchema.parse(credential ? scrub(value, credential) : value);
    };
    try {
      if (options.signal.aborted) return outcome('cancelled', '发送前已取消');
      // Consumer fsyncs this intention before any fetch. A lost result stays unknown.
      await persistAttempt(attempt); await emit('attempt', { retry });
      if (options.signal.aborted) return outcome('cancelled', '发送前已取消');
      timer = setTimeout(abort, settings.timeoutMs);
      const headers: Record<string, string> = { Accept: 'text/event-stream', 'Content-Type': 'application/json', 'X-Client-Request-Id': attempt.id };
      if (settings.authentication === 'bearer') headers.Authorization = 'Bearer ' + credential; if (settings.authentication === 'api-key') headers['x-api-key'] = credential!;
      sent = true;
      const response = await fetch(settings.baseUrl.replace(/\/$/, '') + (endpoint === 'openai-chat' ? '/chat/completions' : '/responses'), { method: 'POST', headers, body, redirect: 'manual', signal: controller.signal });
      // Heju's log request_id is its real x-oneapi-request-id header, not the
      // completion response ID (or a different upstream's x-request-id).
      const heju = new URL(settings.baseUrl).origin === 'https://www.hejuapi.com';
      received = true; attempt.httpStatus = response.status; const upstream = (heju ? response.headers.get('x-oneapi-request-id') : null) ?? response.headers.get('x-request-id'); if (upstream) { if (upstream.length > 200 || /[\r\n\0]/.test(upstream) || credential && upstream.includes(credential)) throw new StreamProtocolError('INVALID_REQUEST_ID'); attempt.upstreamRequestId = upstream; }
      if (!response.ok) {
        const remoteUnknown = response.status >= 500 || response.status === 408; attempt.state = remoteUnknown ? 'unknown' : 'rejected'; await persistAttempt(attempt);
        // Only explicit rejection statuses are retryable. No partial response replay.
        if (response.status === 429 && retry < settings.retries && !options.signal.aborted) {
          await response.body?.cancel();
          await emit('retry', { httpStatus: response.status, reason: '明确拒绝且未开始流式；没有执行工具' });
          const retryAfter = response.headers.get('retry-after'); const wait = retryAfter && /^\d+$/.test(retryAfter) ? Math.min(Number(retryAfter) * 1000, 30000) : Math.min(500 * 2 ** retry, 5000);
          if (timer) clearTimeout(timer); await delay(wait, undefined, { signal: options.signal }); continue;
        }
        const upstreamError = await readHTTPError(response, credential ? [credential] : []);
        await emit('error', { category: [401, 403].includes(response.status) ? 'authentication' : response.status === 429 ? 'rate-limit' : 'http', httpStatus: response.status, ...(upstreamError ? { upstreamError } : {}) });
        return outcome(remoteUnknown ? 'unknown' : 'failed', 'HTTP ' + response.status + '；核对鉴权、协议或渠道状态' + (remoteUnknown ? '及上游实际结果；未自动重试' : '') + '；仅记录受限错误代码，错误正文未保存');
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim() !== 'text/event-stream' || !response.body) { await response.body?.cancel(); throw new StreamProtocolError('EXPECTED_SSE'); }
      await persistAttempt(attempt);
      let frames = 0;
      for await (const frame of readSSE(response.body)) { if (++frames > 20000) throw new StreamProtocolError('EVENT_LIMIT'); await parser.accept(frame.data, frame.event); if (credential && (parser.text + parser.refusal).includes(credential)) throw new StreamProtocolError('CREDENTIAL_ECHO'); if (parser.terminal) break; }
      if (!parser.terminal) throw new StreamProtocolError('STREAM_INCOMPLETE');
      if (credential && (containsSecret({ tools: parser.tools, responseContext: parser.responseContext, responseMessages: parser.responseMessages }, credential) || parser.tools.some(tool => containsSecret(JSON.parse(tool.arguments), credential)))) throw new StreamProtocolError('CREDENTIAL_ECHO');
      attempt.state = 'completed'; attempt.usage = parser.usage; if (parser.responseId) attempt.responseId = parser.responseId; await persistAttempt(attempt);
      const result = outcome(parser.incomplete ? 'incomplete' : 'completed', parser.incomplete ? '上游明确返回 incomplete/length/content_filter；工具不可执行' : '完整终止事件已校验；工具仅作为数据返回');
      await emit('complete', { state: result.state, toolCount: result.tools.length }); return result;
    } catch (error) {
      await buffered.flush();
      attempt.state = sent ? 'unknown' : 'rejected'; attempt.usage = parser.usage; if (parser.responseId) attempt.responseId = parser.responseId;
      await persistAttempt(attempt);
      const supplierError = error instanceof StreamProtocolError && ['UPSTREAM_ERROR_EVENT','UPSTREAM_FAILED'].includes(error.code);
      const category = options.signal.aborted ? 'cancelled' : controller.signal.aborted ? 'timeout' : supplierError ? 'upstream-error' : received ? 'protocol-or-stream' : 'connection';
      const failureCode = error instanceof ContractValidationError ? error.issues[0]?.code ?? 'UNKNOWN' : error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z_]{1,64}$/.test(error.code) ? error.code : 'UNKNOWN';
      const upstreamError = error instanceof StreamProtocolError && error.upstreamError ? credential && containsSecret(error.upstreamError, credential) ? {code:'other',type:'other'} : error.upstreamError : undefined;
      const connectionCode = !received ? safeConnectionCode(error) : undefined;
      await emit('error', { category, remoteResult: sent ? 'unknown' : 'not-sent', automaticRetry: false, failureCode, ...(connectionCode ? { connectionCode } : {}), ...(upstreamError ? {upstreamError} : {}), ...(error instanceof StreamProtocolError && error.eventKind ? { protocolEvent: error.eventKind } : {}) });
      return outcome(options.signal.aborted ? 'cancelled' : sent ? 'unknown' : 'failed', (supplierError ? '供应商返回流内错误' : category) + '；保留部分输出和已收到用量；核对请求 ID，未自动重试');
    } finally { if (timer) clearTimeout(timer); options.signal.removeEventListener('abort', abort); }
  }
  throw new Error('Unreachable retry state');
}

export async function streamOpenAI(snapshot:unknown,request:unknown,credential:string|undefined,options:StreamOptions):Promise<OpenAIOutcome>{
 const resolved=resolvedSchema.parse(snapshot),input=inputSchema.parse(request),finish=await enterCall(options.policyContext,resolved,input,options.logicalRequestId);
 const attempts=new Map<string,OpenAIAttempt>();
 try{return await streamOpenAIInternal(snapshot,request,credential,{...options,onAttempt:async a=>{attempts.set(a.id,structuredClone(a));await options.onAttempt(a);}});}
 finally{await finish?.([...attempts.values()]);}
}
