import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { streamOpenAI, buildRequest } from '../../packages/providers/dist/openai/index.js';
import { inputSchema, outcomeSchema, selectedOutputText } from '../../packages/providers/dist/openai/protocol.js';
import { serverFixture, sample } from '../fixtures/agent.mjs';
import { phaseEvents, encodePhase, phaseSSE } from '../fixtures/responses-phase.mjs';
const request={schemaVersion:1,messages:[{role:'user',content:'Explicit protocol phase test'}],tools:[],toolChoice:'none'};
async function runWire(source,work){const server=await serverFixture(({response})=>{response.writeHead(200,{'content-type':'text/event-stream'});response.end(source);}),f=await sample(server.address,'openai-responses');try{return await work(f,server);}finally{await f.close();await server.close();}}
async function stream(f,input=request,{controller=new AbortController(),onEvent=async()=>{},secret}={}){const events=[],attempts=[];const outcome=await streamOpenAI(f.providers.resolve(f.scope,f.model),input,secret,{logicalRequestId:randomUUID(),signal:controller.signal,onAttempt:async attempt=>{const i=attempts.findIndex(old=>old.id===attempt.id);if(i<0)attempts.push(structuredClone(attempt));else attempts[i]=structuredClone(attempt);},onEvent:async event=>{events.push(event);await onEvent(event);}});return {outcome,events,attempts};}

test('Responses keeps progress/raw bytes and selects only native labelled final JSON',async()=>runWire(phaseSSE(),async f=>{
 const {outcome,events}=await stream(f);assert.equal(outcome.state,'completed');assert.deepEqual(JSON.parse(selectedOutputText(outcome)),{schemaVersion:1,value:'完整最终结果🙂'});assert.equal(outcome.text,'我先核对实际源码。\n'+outcome.finalText);assert.equal(events.filter(event=>event.kind==='text').map(event=>event.payload.delta).join(''),outcome.text);assert.deepEqual(outcome.responseMessages,[{id:'msg-progress',text:'我先核对实际源码。\n',phase:'commentary'},{id:'msg-final',text:outcome.finalText,phase:'final_answer'}]);assert.equal(outcome.usage.reasoning,7);assert.throws(()=>JSON.parse(outcome.text));
}));
test('missing/null phase stays compatible; explicit commentary-only has empty selected final',async()=>{
 for(const messages of [[{id:'m-legacy',text:'{"legacy":true}'}],[{id:'m-null',text:'{"null":true}',phase:null}],[{id:'m-comment',text:'{"mustNotAdopt":true}',phase:'commentary'}]])await runWire(phaseSSE({messages}),async f=>{const {outcome}=await stream(f);assert.equal(outcome.state,'completed');assert.equal(selectedOutputText(outcome),messages[0].phase==='commentary'?'':outcome.text);assert.equal(outcome.responseMessages[0].phase,messages[0].phase);});
});
test('assistant phase roundtrips exactly, user/tool phase and Chat dropping it are rejected',()=>{
 const input=inputSchema.parse({...request,messages:[...request.messages,{role:'assistant',content:'progress',phase:'commentary'},{role:'assistant',content:'final',phase:'final_answer'},{role:'assistant',content:'null',phase:null}]});const body=buildRequest('openai-responses','fixture-model',input,{},false);assert.deepEqual(body.input.slice(1).map(item=>item.phase),['commentary','final_answer',null]);assert.throws(()=>buildRequest('openai-chat','fixture-model',input,{},false),/phase/);
 for(const role of ['user','tool'])assert.throws(()=>inputSchema.parse({...request,messages:[{role,content:'no phase',phase:'final_answer',...(role==='tool'?{callId:'none'}:{})}]}));
 assert.throws(()=>inputSchema.parse({...request,messages:[{role:'assistant',content:'unknown',phase:'future'}]}));
});
test('unknown/changing/final-only mismatched phase or unfinished message fails closed without final selection',async()=>{
 for(const mode of ['unknown','changed-done','changed-terminal','missing-done','message-incomplete','changed-content']){const events=phaseEvents();if(mode==='unknown')for(const e of events)if(e.item?.type==='message')e.item.phase='future';if(mode==='changed-done')events.find(e=>e.type==='response.output_item.done').item.phase='final_answer';if(mode==='changed-terminal')events.at(-1).response.output[0].phase='final_answer';if(mode==='missing-done')events.splice(events.findIndex(e=>e.type==='response.output_item.done'),1);if(mode==='message-incomplete')events.at(-1).response.output[1].status='incomplete';if(mode==='changed-content')events.find(e=>e.type==='response.output_item.done').item.content[0].text='changed';await runWire(encodePhase(events),async f=>{const {outcome,attempts}=await stream(f);assert.equal(outcome.state,'unknown',mode);assert.deepEqual(outcome.tools,[]);assert.equal(outcome.finalText,undefined);assert.equal(attempts.length,1);});}
});
test('cancel, explicit incomplete and refusal retain raw evidence without a final answer',async()=>{
 await runWire(phaseSSE({status:'incomplete'}),async f=>{const {outcome}=await stream(f);assert.equal(outcome.state,'incomplete');assert.equal(outcome.finalText,undefined);assert.equal(outcome.text.startsWith('我先'),true);assert.deepEqual(outcome.tools,[]);});
 await runWire(phaseSSE({messages:[{id:'m-refuse',phase:'final_answer',refusal:'不能完成此请求'}]}),async f=>{const {outcome}=await stream(f);assert.equal(outcome.refusal,'不能完成此请求');assert.equal(outcome.finalText,undefined);assert.equal(selectedOutputText(outcome),'');});
 await runWire(phaseSSE({complete:false}),async f=>{const controller=new AbortController();const {outcome}=await stream(f,request,{controller,onEvent:async event=>{if(event.kind==='text')controller.abort();}});assert.equal(outcome.state,'cancelled');assert.equal(outcome.finalText,undefined);assert.deepEqual(outcome.tools,[]);});
});
test('outcome contract cannot claim final JSON from progress, refusal or incomplete raw text',()=>{
 const base={state:'completed',text:'progress{}',refusal:'',tools:[],responseContext:[],usage:{status:'unknown'},reason:'explicit protocol',responseMessages:[{id:'p',text:'progress',phase:'commentary'},{id:'f',text:'{}',phase:'final_answer'}],finalText:'{}'};assert.doesNotThrow(()=>outcomeSchema.parse(base));for(const patch of [{finalText:'progress{}'},{state:'incomplete'},{refusal:'no'},{responseMessages:[{id:'p',text:'changed',phase:'commentary'},{id:'f',text:'{}',phase:'final_answer'}]}])assert.throws(()=>outcomeSchema.parse({...base,...patch}));
});
