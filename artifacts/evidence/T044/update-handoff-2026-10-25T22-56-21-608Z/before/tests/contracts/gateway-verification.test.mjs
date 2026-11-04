import test from 'node:test';
import { recoverGatewayVerificationSettlement,gatewayVerificationModelAvailability } from '../../tooling/gateway-verification-input.mjs';
import assert from 'node:assert/strict';
test('read-only model preflight requires exact listing and refuses malformed/failed/oversized catalogs without invoking a model or exposing private metadata',async()=>{
  const channel={baseUrl:'https://www.hejuapi.com/v1',modelId:'selected-model'},secret='synthetic-catalog-secret',requests=[];
  let response;
  const fetcher=async(url,init)=>{requests.push({url,init});return response;};
  for(const [body,code] of [[{data:[{id:'selected-model',private:secret}]},'MODEL_LISTED'],[{data:[{id:'another-model'}]},'MODEL_NOT_LISTED'],[{data:[{private:secret}]},'INVALID_MODEL_CATALOG']]){
    response=Response.json(body);const before=requests.length,value=await gatewayVerificationModelAvailability(channel,secret,fetcher);assert.equal(value.code,code);assert.equal(requests.length,before+1);assert.ok(!JSON.stringify(value).includes(secret));
  }
  response=Response.json({error:secret},{status:503});assert.equal((await gatewayVerificationModelAvailability(channel,secret,fetcher)).code,'MODEL_CATALOG_HTTP_ERROR');
  response=new Response('x'.repeat(2*1024*1024+1));assert.equal((await gatewayVerificationModelAvailability(channel,secret,fetcher)).code,'MODEL_CATALOG_LIMIT');
  const failed=await gatewayVerificationModelAvailability(channel,secret,async()=>{throw new Error(secret);});assert.equal(failed.code,'MODEL_CATALOG_UNAVAILABLE');assert.ok(!JSON.stringify(failed).includes(secret));
  let outside=0;assert.equal((await gatewayVerificationModelAvailability({...channel,baseUrl:'https://another.example/v1'},secret,async()=>{outside++;})).status,'not_checked');assert.equal(outside,0);
  for(const {url,init} of requests){assert.equal(url,'https://www.hejuapi.com/v1/models');assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.authorization,'Bearer '+secret);assert.equal(init.body,undefined);}
});
test('delayed Heju log recovery polls only the same completed call, bounds reads and preserves strict receipt checks',async()=>{
  const result={attemptId:'attempt',logicalRequestId:'logical',model:{providerId:'provider',modelId:'model',endpointType:'openai-chat',configVersion:2},outcome:{state:'completed'},settlement:{status:'reconciling'}};
  const channel={endpointType:'openai-chat',baseUrl:'https://www.hejuapi.com/v1'},reads=[],delays=[];
  const reply=status=>({...result,settlement:{status,charged:'0.000030500000'}});
  const recovered=await recoverGatewayVerificationSettlement(result,channel,async id=>{reads.push(id);return reply(reads.length===1?'reconciling':'settled');},async ms=>delays.push(ms));
  assert.deepEqual(reads,['attempt','attempt']);assert.deepEqual(delays,[750,1500]);assert.equal(recovered.result.settlement.charged,'0.0000305');assert.equal(result.settlement.status,'reconciling');
  let excluded=0;await recoverGatewayVerificationSettlement({...result,outcome:{state:'unknown'}},channel,async()=>{excluded++;},async()=>{});assert.equal(excluded,0);
  await assert.rejects(recoverGatewayVerificationSettlement(result,channel,async()=>({...reply('settled'),attemptId:'another'}),async()=>{}));
  const pending=await recoverGatewayVerificationSettlement(result,channel,async()=>reply('reconciling'),async()=>{});assert.equal(pending.observations.length,2);assert.equal(pending.result.settlement.status,'reconciling');
});
import { PassThrough } from 'node:stream';
import { parseGatewayVerificationConfig,parseGatewayVerificationOptions,gatewayVerificationInput,gatewayVerificationFollowup,readGatewayCredential,gatewayVerificationBillingDiagnostics } from '../../tooling/gateway-verification-input.mjs';
import { inputSchema } from '../../packages/providers/dist/openai/protocol.js';
import { inputSchema as messagesInput } from '../../packages/providers/dist/anthropic/protocol.js';
import { buildRequest } from '../../packages/providers/dist/openai/index.js';
import { entitySchemas } from '../../packages/contracts/dist/index.js';
import { calculateQuote } from '../../packages/pricing/dist/index.js';
import { usage,source,ref,rate } from '../fixtures/pricing.mjs';

const price=()=>({status:'priced',unitTokens:1000000,mode:'graduated',tiers:[{fromTokens:0,amount:'1'}]});
const config=()=>['openai-responses','anthropic-messages'].map(endpointType=>({endpointType,baseUrl:'https://authorized.example/v1',modelId:'declared-model',keyEnvironment:'ISOLATED_TEST_KEY',authentication:'bearer',streamingToolsDeclared:true,price:{verified:true,source:'Explicit synthetic configuration contract; not supplier billing',rules:{currency:'USD',input:price(),output:price(),cacheRead:price(),cacheWrite:price()}}}));

test('non-completed upstream results are diagnosed before billing without copying arbitrary errors or claiming usage',()=>{
  for(const state of ['unknown','failed','cancelled','incomplete','private-upstream-error']) {
    const result={outcome:{state,reason:'private body'},settlement:{status:'reconciling'}};
    assert.deepEqual(gatewayVerificationBillingDiagnostics(result,{private:'not-a-receipt'},{private:'not-usage'},'logical'),{schemaVersion:1,stage:'upstream',code:'UPSTREAM_NOT_COMPLETED',outcomeState:state.startsWith('private')?'unknown':state});
  }
});

test('verification requires two explicit supported channels and verified prices before accepting credentials',()=>{
  assert.equal(parseGatewayVerificationConfig(config())[0].endpointType,'openai-responses');
  const published=config();published[0].price.basis='platform-published';assert.equal(parseGatewayVerificationConfig(published)[0].price.basis,'platform-published');
  const invoice=config();invoice[0].price.basis='supplier-invoice';assert.throws(()=>parseGatewayVerificationConfig(invoice));
  for(const mutate of [c=>{c[0].streamingToolsDeclared=false;},c=>{c[0].price.verified=false;},c=>{c[0].price.rules.input={status:'unknown',reason:'No verified price'};},c=>{c[1].endpointType=c[0].endpointType;},c=>{c[0].secret='must-not-be-in-config';}]){
    const c=config();mutate(c);assert.throws(()=>parseGatewayVerificationConfig(c));
  }
});

test('targeted verification is explicit and rejects ambiguous flags before any credential input',()=>{
  assert.deepEqual(parseGatewayVerificationOptions(['--config','path with spaces.json','--endpoint','openai-responses','--stdin-key','--strict']),{config:'path with spaces.json',endpoint:'openai-responses',stdinKey:true,strict:true});
  assert.deepEqual(parseGatewayVerificationOptions([]),{stdinKey:false,strict:false});
  for(const args of [['--endpoint'],['--endpoint','--stdin-key'],['--endpoint','other'],['--endpoint','openai-responses','--endpoint','anthropic-messages'],['--config'],['--stdin-key','--stdin-key'],['--strict','--skip-external'],['stray-value']])assert.throws(()=>parseGatewayVerificationOptions(args));
});

test('completed Chat totals with absent cache breakdown diagnose unknown cost without imputing counters or exposing arbitrary usage text',()=>{
  const model={...ref(),endpointType:'openai-chat'},raw={prompt_tokens:90,completion_tokens:43,total_tokens:133},row=usage(model,raw);
  const pinned=source(model,{currency:'USD',input:rate('0.10'),output:rate('0.50'),cacheRead:rate('0.01'),cacheWrite:rate('0.125')});
  const receipt={schemaVersion:1,status:'reconciling',price:pinned.price,usage:null,quote:null,usageHash:null},result={attemptId:row.attemptId,outcome:{state:'completed'},settlement:{status:'reconciling'}};
  const before=JSON.stringify({raw,row,receipt,result}),diagnostic=gatewayVerificationBillingDiagnostics(result,receipt,row,row.logicalRequestId);
  assert.equal(diagnostic.code,'MISSING_BILLING_BREAKDOWN');assert.deepEqual(diagnostic.missingFields,['prompt_tokens_details.cached_tokens','prompt_tokens_details.cache_write_tokens']);
  assert.deepEqual(diagnostic.unknownCategories,['input','cache-read','cache-write']);assert.deepEqual(diagnostic.knownSubtotal,{amount:'0.0000215',currency:'USD'});assert.equal(diagnostic.exactTotalAvailable,false);assert.equal(diagnostic.totalInputTokens,90);assert.equal(diagnostic.totalOutputTokens,43);
  assert.equal(JSON.stringify({raw,row,receipt,result}),before);assert.equal('prompt_tokens_details' in row.rawUsage,false);
  const full=usage(model,{...raw,prompt_tokens_details:{cached_tokens:0,cache_write_tokens:0}}),complete=gatewayVerificationBillingDiagnostics({...result,attemptId:full.attemptId},receipt,full,full.logicalRequestId);
  assert.equal(complete.code,'SETTLEMENT_NOT_FINAL');assert.equal(complete.exactTotalAvailable,true);assert.equal(complete.knownSubtotal.amount,'0.0000305');assert.deepEqual(complete.missingFields,[]);
  assert.equal('completion_tokens_details' in full.rawUsage,false); // Inclusive output can price without a reasoning subset.
  const invalid=structuredClone(row);invalid.normalized.input.reason='private-upstream-error';invalid.usageInfo.totalInput.source='synthetic-secret-marker';invalid.rawUsage.server_tool_use={'private-upstream-tool-name':1};
  const safe=JSON.stringify(gatewayVerificationBillingDiagnostics(result,receipt,invalid,invalid.logicalRequestId));assert.ok(!safe.includes('private-upstream'));assert.ok(!safe.includes('synthetic-secret-marker'));
  for(const altered of [{...row,attemptId:full.attemptId},{...row,usageInfo:{...row.usageInfo,origin:'historical'}}])assert.equal(gatewayVerificationBillingDiagnostics(result,receipt,altered,row.logicalRequestId).code,'BILLING_DIAGNOSTIC_UNAVAILABLE');
});

test('Responses verification forwards opaque reasoning, actual call ID and controlled result in the adapter request',()=>{
  const input=gatewayVerificationInput('openai-responses');
  const first={state:'completed',text:'',tools:[{id:'actual-call',name:'echo',arguments:'{"value":"EveryoneCode"}'}],responseContext:[{id:'reasoning-id',type:'reasoning',encrypted_content:'opaque-real-context'}]};
  const second=inputSchema.parse(gatewayVerificationFollowup('openai-responses',input,first));
  const body=buildRequest('openai-responses','declared-model',second,{},true);
  assert.deepEqual(body.input.slice(1),[first.responseContext[0],{type:'function_call',call_id:'actual-call',name:'echo',arguments:first.tools[0].arguments},{type:'function_call_output',call_id:'actual-call',output:'EveryoneCode'}]);
  assert.equal(body.store,false);assert.equal(body.tool_choice,'none');
  for(const altered of [{...first,state:'unknown'},{...first,tools:[...first.tools,...first.tools]},{...first,tools:[{...first.tools[0],arguments:'{"value":"EveryoneCode","extra":true}'}]}])assert.throws(()=>gatewayVerificationFollowup('openai-responses',input,altered));
  const chat=inputSchema.parse(gatewayVerificationFollowup('openai-chat',gatewayVerificationInput('openai-chat'),first));assert.equal('responseContext' in chat,false);
  const messages=gatewayVerificationInput('anthropic-messages'),tool={type:'tool_use',id:'actual-messages-call',name:'echo',input:{value:'EveryoneCode'}};
  const next=messagesInput.parse(gatewayVerificationFollowup('anthropic-messages',messages,{state:'completed',tools:[tool],content:[tool]}));
  assert.equal(next.messages.at(-1).content[0].tool_use_id,tool.id);
});

test('hidden credential reader refuses non-TTY, never echoes input and restores terminal mode on cancellation/EOF',async()=>{
  await assert.rejects(readGatewayCredential('ISOLATED_TEST_KEY',new PassThrough()),/interactive/);
  const fixture=()=>{const input=new PassThrough(),output=new PassThrough();let printed='';input.isTTY=true;input.isRaw=false;input.setRawMode=value=>{input.isRaw=value;};output.on('data',chunk=>printed+=chunk);return{input,output,printed:()=>printed};};
  const f=fixture(),pending=readGatewayCredential('ISOLATED_TEST_KEY',f.input,f.output);
  f.input.write('synthetic-mistakex\b\r');assert.equal(await pending,'synthetic-mistake');assert.equal(f.input.isRaw,false);assert.ok(!f.printed().includes('synthetic-mistake'));
  for(const char of ['\u0003',null]){const f=fixture(),p=readGatewayCredential('ISOLATED_TEST_KEY',f.input,f.output);if(char)f.input.write('synthetic-secret'+char);else f.input.end();await assert.rejects(p,/cancelled|ended/);assert.equal(f.input.isRaw,false);assert.ok(!f.printed().includes('synthetic-secret'));}
});

test('typed supplier references preserve legacy usage and reject conflicting identity; one observed TTL covering the whole reported total prices without creating missing counters',()=>{
  const model=ref(),legacy=usage(model);assert.equal(entitySchemas.usage.parse(legacy).upstreamReference,undefined);
  const typed={...legacy,upstreamRequestId:'msg-supplier-fixture',upstreamReference:{schemaVersion:1,kind:'response',id:'msg-supplier-fixture'}};
  assert.equal(entitySchemas.usage.parse(typed).upstreamReference.kind,'response');assert.throws(()=>entitySchemas.usage.parse({...typed,upstreamRequestId:'not-the-supplier-reference'}));
  const prices={currency:'USD',input:rate('1'),output:rate('5'),cacheRead:rate('0.10'),cacheWrite:{status:'unknown',reason:'Price actual TTL quantities'},billing:{schemaVersion:1,rounding:{decimalPlaces:12,mode:'half-up'},cacheWriteTtl:{fiveMinutes:rate('1.25'),oneHour:rate('2')},extras:[]}};
  const raw={input_tokens:17,output_tokens:7,cache_read_input_tokens:39,cache_creation_input_tokens:251,cache_creation:{ephemeral_5m_input_tokens:251}};
  const result=calculateQuote(usage(model,raw),source(model,prices));assert.equal(result.total.amount,'0.00036965');assert.equal(result.lines.find(l=>l.category==='cache-write-5m-all-created-tokens').quantity,251);assert.equal('ephemeral_1h_input_tokens' in raw.cache_creation,false);
  const unknown=calculateQuote(usage(model,{...raw,cache_creation:{ephemeral_5m_input_tokens:250}}),source(model,prices));assert.equal(unknown.total.status,'unknown');
  const hour=calculateQuote(usage(model,{...raw,cache_creation:{ephemeral_1h_input_tokens:251}}),source(model,prices));assert.equal(hour.total.amount,'0.0005579');
  const contradictory=calculateQuote(usage(model,{...raw,cache_creation_input_tokens:0,cache_creation:{ephemeral_5m_input_tokens:1}}),source(model,prices));assert.equal(contradictory.total.status,'unknown');
});
