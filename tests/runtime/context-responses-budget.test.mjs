import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { ContextCenter } from '../../packages/context/dist/index.js';
import { AgentRuntime, agentCommand } from '../../packages/agent-runtime/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { opaqueUsageUpperBound } from '../../packages/agent-runtime/dist/context-budget.js';
import { agentSSE, sample, serverFixture } from '../fixtures/agent.mjs';

function responseWithOpaque(turn, { output = 72, usage = true } = {}) {
  const events = agentSSE('openai-responses', { text: '明确本地协议样本', calls: turn < 2 ? [{ id: 'tool-'+turn, name: turn ? 'search' : 'read_file', args: turn ? { query: '实际' } : { path: 'main.ts' } }] : [], usage }).trim().split('\n\n').map(frame => JSON.parse(frame.split('\ndata: ')[1]));
  const reasoning = [0,1].map(index => ({ id: `reason-${turn}-${index}`, type: 'reasoning', summary: [], status: 'completed', encrypted_content: `opaque-${turn}-${index}-`+'x'.repeat(12000) }));
  const created = events.shift();
  for (const event of events) {
    if (event.output_index !== undefined) event.output_index += reasoning.length;
    if (event.type === 'response.completed') {
      event.response.output = [...reasoning, ...event.response.output];
      if (usage) event.response.usage = { input_tokens: 12, output_tokens: output, total_tokens: 12+output, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: Math.min(64,output) } };
    }
  }
  const ordered = [created, ...reasoning.flatMap((item,index) => [{ type: 'response.output_item.added', output_index:index,item:{...item,encrypted_content:'',status:'in_progress'} },{type:'response.output_item.done',output_index:index,item}]), ...events];
  return ordered.map((event,sequence_number) => 'event: '+event.type+'\ndata: '+JSON.stringify({...event,sequence_number})+'\n\n').join('');
}

async function scenario(mode) {
  let generations=0,counts=0,notifyCount;const countSeen=new Promise(accept=>notifyCount=accept);const requests=[];
  const server=await serverFixture(async({request,response,body})=>{
    requests.push({url:request.url,body});
    if(request.url.endsWith('/responses/input_tokens')){
      counts++;notifyCount();
      if(['timeout','cancel'].includes(mode))return;
      const status=mode==='unsupported'||mode==='missing-usage'||mode==='upper-overflow'?404:mode==='unauthorized'?401:mode==='rate-limited'?429:mode==='server-error'?500:mode==='redirect'?307:200;
      if(mode==='redirect'){response.writeHead(status,{location:'http://'+request.headers.host+'/trap'});response.end();return;}
      response.writeHead(status,{'content-type':'application/json'});response.end(JSON.stringify({object:mode==='malformed'?'response':'response.input_tokens',input_tokens:mode==='over-budget'?90000:mode==='zero'?0:15000}));return;
    }
    const source=responseWithOpaque(generations++,{usage:mode!=='missing-usage',output:mode==='upper-overflow'?50000:72});
    response.writeHead(200,{'content-type':'text/event-stream','x-request-id':'context-budget-'+generations});response.end(source);
  });
  const f=await sample(server.address,'openai-responses'),center=new ContextCenter(f.local,resolve(f.directory,'context-counting'));
  const instruction='读取当前项目 main.ts，检索实际内容，并保留加密推理上下文。';
  const snapshot=await center.prepare(f.scope,createStableId(),{instruction,query:'',budget:32768,reservedOutput:4096,add:[],pin:[],exclude:[],decisions:[]});assert.equal(snapshot.status,'ready');
  const runtime=new AgentRuntime(resolve(f.directory,'context-count-sessions'),{...f.dependencies,resolve:async(...args)=>{const pinned=await f.dependencies.resolve(...args);if(['timeout','cancel'].includes(mode))pinned.provider.settings.timeoutMs=3000;return pinned;},context:async()=>snapshot});
  const id=createStableId();
  try{
    const start=await runtime.execute(agentCommand(f.scope,{action:'start',sessionId:id,model:f.model,message:instruction,contextId:snapshot.id}),f.scope);assert.equal(start.ok,true,JSON.stringify(start));
    if(mode==='cancel'){await countSeen;const current=await runtime.read(f.scope,id);const cancelled=await runtime.execute(agentCommand(f.scope,{action:'cancel',sessionId:id,expectedVersion:current.version}),f.scope);assert.equal(cancelled.ok,true);}
    await runtime.settled(f.scope,id);return {session:await runtime.read(f.scope,id),generations,counts,requests};
  }finally{await runtime.close();await f.close();await server.close();}
}

await test('Responses exact input count permits consecutive real HTTP tool rounds and preserves complete ciphertext/tools',async()=>{
  const r=await scenario('counted');assert.equal(r.session.state,'completed',r.session.reason);assert.equal(r.generations,3);assert.equal(r.counts,2);assert.equal(r.session.calls.length,3);
  assert.ok(r.session.calls.slice(1).every(call=>call.usageContext.inputEstimate.status==='actual'&&call.usageContext.inputEstimate.value===15000));
  const generation=r.requests.filter(r=>r.url.endsWith('/responses')),counts=r.requests.filter(r=>r.url.endsWith('/responses/input_tokens'));
  for(let index=0;index<2;index++){
    assert.deepEqual(counts[index].body.input,generation[index+1].body.input);assert.deepEqual(counts[index].body.tools,generation[index+1].body.tools);assert.equal(counts[index].body.model,generation[index+1].body.model);
    const opaque=generation[index+1].body.input.filter(item=>item.type==='reasoning');assert.equal(opaque.length,2);assert.ok(opaque.every(item=>item.encrypted_content.includes('opaque-'+index+'-')&&item.encrypted_content.length>12000));
    assert.equal(counts[index].body.stream,undefined);assert.equal(counts[index].body.store,undefined);
  }
  assert.equal(r.session.tools.filter(tool=>tool.state==='completed').length,2);
});
await test('explicit unsupported count uses actual source output upper bound once per response, never ciphertext bytes or actual zero',async()=>{
  const r=await scenario('unsupported');assert.equal(r.session.state,'completed',r.session.reason);assert.equal(r.generations,3);assert.equal(r.counts,2);
  const bounds=r.session.events.filter(event=>event.data?.conservativeUpperBound);assert.equal(bounds.length,2);assert.ok(bounds.every(event=>event.data.sourceCalls.length===1&&event.data.actualInputCount==='unknown'));
  assert.ok(r.session.calls.slice(1).every(call=>call.usageContext.inputEstimate.status==='estimated'&&call.usageContext.inputEstimate.value>4096));
  assert.ok(r.requests.filter(r=>r.url.endsWith('/responses')).slice(1).every(r=>r.body.input.filter(item=>item.type==='reasoning').length===2));
  const context=r.session.calls[0].outcome.responseContext,input={schemaVersion:1,messages:[{role:'user',content:'test'},{role:'assistant',content:'done'}],tools:[],toolChoice:'none',responseContext:context};
  assert.equal(opaqueUsageUpperBound(input,r.session.calls).sourceCalls.length,1);
  const changed=structuredClone(input);changed.responseContext[0].encrypted_content+='changed';assert.equal(opaqueUsageUpperBound(changed,r.session.calls).status,'unknown');
  assert.equal(opaqueUsageUpperBound({...input,responseContext:[context[0],context[0]]},r.session.calls).status,'unknown');
  assert.equal(opaqueUsageUpperBound(input,[]).status,'unknown');
  const ambiguous=structuredClone(r.session.calls);const copy=structuredClone(ambiguous[0]);copy.logicalRequestId=createStableId();ambiguous.push(copy);assert.equal(opaqueUsageUpperBound(input,ambiguous).status,'unknown');
});
for(const mode of ['missing-usage','over-budget','upper-overflow','unauthorized','rate-limited','server-error','malformed','zero','redirect','timeout'])await test('Responses budget fails closed without another generation for '+mode,{timeout:30000},async()=>{
  const r=await scenario(mode);assert.equal(r.session.state,'failed',r.session.reason);assert.equal(r.generations,1);assert.equal(r.counts,1);assert.equal(r.session.calls.length,1);
  if(mode==='missing-usage')assert.match(r.session.reason,/可信用量上界/);
  if(['over-budget','upper-overflow'].includes(mode))assert.match(r.session.reason,/超过固定预算/);
  if(mode==='timeout')assert.match(r.session.reason,/timed out/);
  if(!['missing-usage','upper-overflow'].includes(mode))assert.equal(r.session.events.some(event=>event.data?.conservativeUpperBound),false);
  assert.equal(r.session.responseContext.length,2);assert.ok(r.session.responseContext.every(item=>item.encrypted_content.length>12000));
});
await test('cancelling token count keeps completed history and executes no next generation or fallback',{timeout:30000},async()=>{
  const r=await scenario('cancel');assert.equal(r.session.state,'cancelled',r.session.reason);assert.equal(r.generations,1);assert.equal(r.counts,1);assert.equal(r.session.calls.length,1);assert.equal(r.session.calls[0].state,'completed');assert.equal(r.session.events.some(event=>event.data?.conservativeUpperBound),false);
});
