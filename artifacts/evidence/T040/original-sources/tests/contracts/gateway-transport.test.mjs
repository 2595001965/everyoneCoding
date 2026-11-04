import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { installGatewayTransportWitness } from '../../tooling/gateway-transport-witness.mjs';
import { readSSE } from '../../packages/providers/dist/openai/sse.js';
import { OpenAIParser } from '../../packages/providers/dist/openai/parsers.js';
import { inputSchema } from '../../packages/providers/dist/openai/protocol.js';
const checks=[],secret='synthetic-witness-credential',marker='private-synthetic-response-text';
async function fixture(handler){const requests=[];const server=createServer(async(req,res)=>{for await(const _ of req){void _;}requests.push({path:req.url,method:req.method});await handler(req,res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/v1';return{base,requests,async close(){server.closeAllConnections();await new Promise(r=>server.close(r));}};}
const config=base=>['openai-responses','anthropic-messages'].map(endpointType=>({baseUrl:base,endpointType}));

test('witness records the first rejected SSE shape and request correlation with one unchanged HTTP request, without response text or secrets',async()=>{
  const frame='event: response.in_progress\ndata: '+JSON.stringify({type:'response.in_progress',sequence_number:1,response:{id:'resp-wire-fixture',status:'in_progress',message:marker+' '+secret}})+'\n\n';
  const f=await fixture(async(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream','x-request-id':secret,'x-oneapi-request-id':'heju-request-fixture','set-cookie':secret});res.write(frame);});
  const original=globalThis.fetch,witness=installGatewayTransportWitness(config(f.base),()=>[secret]);
  try{const clientId=randomUUID(),response=await fetch(f.base+'/responses',{method:'POST',headers:{authorization:'Bearer '+secret,'x-client-request-id':clientId},body:'controlled input'});assert.equal(response.status,200);assert.equal(response.url,f.base+'/responses');
    const parser=new OpenAIParser('openai-responses',inputSchema.parse({schemaVersion:1,messages:[{role:'user',content:'controlled input'}],tools:[],toolChoice:'none'}),async()=>{});
    await assert.rejects(async()=>{for await(const frame of readSSE(response.body))await parser.accept(frame.data,frame.event);},error=>error.code==='MISSING_CREATED');
    const state=witness.snapshot(),record=state.records[0];assert.equal(f.requests.length,1);assert.equal(record.clientRequestId,clientId);assert.equal(record.phase,'cancelled');assert.equal(record.requestHeaders['x-oneapi-request-id'],'heju-request-fixture');assert.equal(record.requestHeaders['x-request-id'],undefined);assert.equal(record.frames[0].type,'response.in_progress');assert.equal(record.frames[0].responseId,'resp-wire-fixture');assert.equal(record.frames[0].sequence,1);assert.ok(!JSON.stringify(state).includes(secret));assert.ok(!JSON.stringify(state).includes(marker));assert.ok(!JSON.stringify(state).includes('controlled input'));checks.push({name:'first-rejected-frame-safe-metadata',result:'passed',record});
  }finally{await witness.close();assert.equal(globalThis.fetch,original);await f.close();}
});

test('HTTP errors stay unchanged and cancelled non-2xx bodies remain unread; local/GET/other routes are not observed',async()=>{
  const f=await fixture(async(_req,res)=>{res.writeHead(503,{'content-type':'application/json','x-oneapi-request-id':'heju-failed-fixture','location':'https://unrelated.invalid/'+secret});res.end(JSON.stringify({message:marker,error:secret}));});const witness=installGatewayTransportWitness(config(f.base),()=>[secret]);
  try{const response=await fetch(f.base+'/messages',{method:'POST',redirect:'manual'});assert.equal(response.status,503);assert.equal(response.headers.get('x-oneapi-request-id'),'heju-failed-fixture');await response.body.cancel();
    for(const [path,method]of[['/responses','GET'],['/gateway/invoke','POST'],['/messages?secret=ignored','POST']]){const response=await fetch(f.base+path,{method});await response.body.cancel();}
    const state=witness.snapshot();assert.equal(state.records.length,1);assert.equal(state.records[0].httpStatus,503);assert.equal(state.records[0].observedBytes,0);assert.equal(state.records[0].capturedBytes,0);assert.deepEqual(state.records[0].frames,[]);assert.equal(f.requests.length,4);assert.ok(!JSON.stringify(state).includes(marker));assert.ok(!JSON.stringify(state).includes(secret));checks.push({name:'http-error-no-read-ahead-and-exact-scope',result:'passed',state});
  }finally{await witness.close();await f.close();}
});

test('witness caps its memory prefix and frames while the actual consumer receives every byte',async()=>{
  const frame='event: '+marker+'\ndata: '+JSON.stringify({type:marker,code:secret,message:marker.repeat(100),response:{id:secret,status:secret}})+'\n\n',source=frame.repeat(200);
  const f=await fixture(async(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.end(source);});const witness=installGatewayTransportWitness(config(f.base),()=>[secret]);
  try{const response=await fetch(f.base+'/responses',{method:'POST'});assert.equal(await response.text(),source);const state=witness.snapshot(),record=state.records[0];assert.equal(record.observedBytes,Buffer.byteLength(source));assert.equal(record.capturedBytes,65536);assert.equal(record.prefixLimitReached,true);assert.ok(record.frames.length<=12);assert.equal(record.frames[0].type,'other');assert.equal(record.frames[0].event,'other');assert.equal(record.frames[0].responseId,undefined);assert.ok(!JSON.stringify(state).includes(secret));assert.ok(!JSON.stringify(state).includes(marker));assert.equal(f.requests.length,1);checks.push({name:'bounded-observation-byte-preserving',result:'passed',bytes:record.observedBytes,captured:record.capturedBytes,frames:record.frames.length});
  }finally{await witness.close();await f.close();}
});

test('fetch exceptions and the eight-request observation limit do not trigger retries or change the caller error',async()=>{
  const original=globalThis.fetch,error=Object.assign(new Error(marker),{code:'SYNTHETIC_FETCH_ERROR'});let calls=0;
  globalThis.fetch=async()=>{calls++;throw error;};const injected=globalThis.fetch,witness=installGatewayTransportWitness(config('https://authorized.example/v1'),()=>[secret]);
  try{for(let i=0;i<10;i++)await assert.rejects(fetch('https://authorized.example/v1/responses',{method:'POST'}),received=>received===error);assert.equal(calls,10);assert.equal(witness.snapshot().records.length,8);assert.equal(witness.snapshot().ignoredByLimit,2);assert.ok(!JSON.stringify(witness.snapshot()).includes(marker));checks.push({name:'exceptions-no-replay-observation-cap',result:'passed',networkRequests:0,injectedFetchCalls:calls});
  }finally{await witness.close();assert.equal(globalThis.fetch,injected);globalThis.fetch=original;}
});

test('supplier error code and type are independent closed tags; nested failures retain no body or arbitrary parameters',async()=>{
  const source=[{error:{code:secret,type:'server_error',message:marker,param:marker,metadata:{key:secret}}},{type:'response.failed',response:{id:'resp-safe-error',status:'failed',error:{code:'bad_response_status_code',type:'upstream_error',param:'503',message:marker+' '+secret}}}].map(value=>'data: '+JSON.stringify(value)+'\n\n').join('');
  const f=await fixture(async(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.end(source);}),witness=installGatewayTransportWitness(config(f.base),()=>[secret]);
  try {
    const response=await fetch(f.base+'/responses',{method:'POST'});assert.equal(await response.text(),source);
    const state=witness.snapshot();assert.deepEqual(state.records[0].frames[0].upstreamError,{code:'other',type:'server_error'});
    assert.deepEqual(state.records[0].frames[1].upstreamError,{code:'bad_response_status_code',type:'upstream_error',httpStatus:503});
    assert.ok(!JSON.stringify(state).includes(secret));assert.ok(!JSON.stringify(state).includes(marker));assert.equal(f.requests.length,1);
    checks.push({name:'closed-independent-supplier-error-tags',result:'passed',supplierAcceptance:false});
  } finally {await witness.close();await f.close();}
});
test.after(async()=>{if(!process.env.EVERYONECODE_TEST_EVIDENCE_DIR)return;const path=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR);await mkdir(path,{recursive:true});await writeFile(resolve(path,'gateway-transport-tests.json'),JSON.stringify({recordedAt:new Date().toISOString(),checks,scope:'Actual loopback HTTP and deterministic transport errors; no supplier invocation or fee acceptance.'},null,2)+'\n');});
