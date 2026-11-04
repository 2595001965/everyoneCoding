import { readSSE } from '../packages/providers/dist/openai/sse.js';
import { safeUpstreamError } from '../packages/providers/dist/openai/stream-error.js';

const eventNames = new Set(['codex.rate_limits','codex.response.metadata','response.metadata','response.created','response.queued','response.in_progress','response.failed','response.completed','response.incomplete','response.output_item.added','response.output_item.done','response.content_part.added','response.content_part.done','response.output_text.delta','response.output_text.done','response.function_call_arguments.delta','response.function_call_arguments.done','error','message_start','message_delta','message_stop','content_block_start','content_block_delta','content_block_stop','ping']);
const statuses = new Set(['queued','in_progress','completed','incomplete','failed','cancelled']);
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const known = (value, allowed) => typeof value === 'string' ? allowed.has(value) ? value : 'other' : 'absent';

// Only installed in the isolated acceptance CLI, never in the product server.
// No request body/authentication or response text is serialized. Copies are a
// bounded memory prefix of bytes already pulled by the actual adapter, with no
// second fetch, tee, read-ahead, drain, retry or alternate route.
export function installGatewayTransportWitness(config, secrets = () => []) {
  const original = globalThis.fetch, records = [], active = new Set(); let ignoredByLimit = 0;
  const targets = new Map(config.map(c => [c.baseUrl.replace(/\/$/,'') + ({'openai-chat':'/chat/completions','openai-responses':'/responses','anthropic-messages':'/messages'}[c.endpointType]),c.endpointType]));
  const opaque = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,200}$/.test(value) && ![...secrets()].some(secret => secret && value.includes(secret)) ? value : undefined;
  const shape = frame => {
    let parsed; try { parsed = JSON.parse(frame.data); } catch { return { event:known(frame.event,eventNames), json:'invalid' }; }
    const value=object(parsed), response=object(value.response), message=object(value.message);
    const upstreamError=safeUpstreamError(value.error ?? response.error ?? (value.type==='error'?value:undefined),[...secrets()]);
    const id=opaque(response.id ?? message.id ?? value.id);
    return { event:known(frame.event,eventNames), type:known(value.type,eventNames), json:Array.isArray(parsed)?'array':parsed&&typeof parsed==='object'?'object':'scalar',
      hasResponse:Boolean(value.response&&typeof value.response==='object'), hasMessage:Boolean(value.message&&typeof value.message==='object'),
      ...(id?{responseId:id}:{}), status:known(response.status,statuses),
      ...(Number.isSafeInteger(value.sequence_number)&&value.sequence_number>=0?{sequence:value.sequence_number}:{}),
      errorDeclared:Boolean(value.error)||value.type==='error'||value.type==='response.failed', errorCode:upstreamError.code==='absent'?upstreamError.type:upstreamError.code,
      ...((value.error||value.type==='error'||value.type==='response.failed')?{upstreamError}:{}) };
  };
  const wrapped = async (input, init) => {
    const url=input instanceof Request?input.url:String(input), method=(init?.method ?? (input instanceof Request?input.method:'GET')).toUpperCase();
    if(method!=='POST'||!targets.has(url)) return original(input,init);
    if(records.length>=8){ignoredByLimit++;return original(input,init);}
    const headers=new Headers(init?.headers ?? (input instanceof Request?input.headers:undefined));
    const clientId=opaque(headers.get('x-client-request-id'));
    const entry={endpoint:targets.get(url),observedAt:new Date().toISOString(),...(clientId?{clientRequestId:clientId}:{}),phase:'connecting',observedBytes:0,capturedBytes:0,prefixLimit:65536,frames:[]};records.push(entry);
    let response;
    try { response=await original(input,init); }
    catch(error) { entry.phase='fetch-error';throw error; }
    entry.phase='headers';
    entry.httpStatus=response.status;
    const mime=response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    entry.contentType=['text/event-stream','application/json','text/html'].includes(mime)?mime:'other';
    entry.requestHeaders={};
    for(const name of ['request-id','x-request-id','x-oneapi-request-id','x-client-request-id']){const id=opaque(response.headers.get(name));if(id)entry.requestHeaders[name]=id;}
    if(!response.body){entry.phase='no-body';return response;}
    const reader=response.body.getReader(),chunks=[];let closed=false,done;
    const finish = reason => {
      if(done) return done;
      entry.phase=reason;
      done=(async()=>{
        if(entry.contentType==='text/event-stream'&&chunks.length){
          const local=new ReadableStream({start(controller){for(const chunk of chunks)controller.enqueue(chunk);controller.close();}});
          try { for await(const frame of readSSE(local)){entry.frames.push(shape(frame));if(entry.frames.length>=12){entry.frameLimitReached=true;break;}} }
          catch {entry.framing='invalid-or-truncated-prefix';}
        }
        chunks.length=0;entry.prefixLimitReached=entry.observedBytes>entry.capturedBytes;
      })();return done;
    };
    const cancel=async reason=>{let failure;if(!closed){closed=true;try{await reader.cancel(reason);}catch(error){failure=error;}finally{reader.releaseLock();}}await finish('cancelled');active.delete(cancel);if(failure)throw failure;};
    active.add(cancel);
    const body=new ReadableStream({
      async pull(controller){
        try {
          const chunk=await reader.read();if(closed)return;
          if(chunk.done){closed=true;reader.releaseLock();await finish('eof');active.delete(cancel);controller.close();return;}
          entry.observedBytes+=chunk.value.byteLength;
          const count=Math.min(chunk.value.byteLength,65536-entry.capturedBytes);
          if(count>0){chunks.push(Uint8Array.from(chunk.value.subarray(0,count)));entry.capturedBytes+=count;}
          controller.enqueue(chunk.value);
        }catch(error){if(closed)return;closed=true;reader.releaseLock();await finish('stream-error');active.delete(cancel);controller.error(error);}
      },cancel
    },{highWaterMark:0}); // A non-2xx body cancelled without a read stays unread.
    const observed=new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
    Object.defineProperties(observed,{url:{value:response.url},redirected:{value:response.redirected},type:{value:response.type}});
    return observed;
  };
  globalThis.fetch=wrapped;
  return {
    snapshot:()=>structuredClone({schemaVersion:1,scope:'Verification-only transport metadata; not trusted billing usage or supplier acceptance',requestLimit:8,ignoredByLimit,records}),
    async close(){if(globalThis.fetch===wrapped)globalThis.fetch=original;await Promise.allSettled([...active].map(cancel=>cancel()));}
  };
}
