import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { parseGatewayVerificationConfig,parseGatewayVerificationOptions,gatewayVerificationInput,gatewayVerificationFollowup,readGatewayCredential } from '../../tooling/gateway-verification-input.mjs';
import { inputSchema } from '../../packages/providers/dist/openai/protocol.js';
import { inputSchema as messagesInput } from '../../packages/providers/dist/anthropic/protocol.js';
import { buildRequest } from '../../packages/providers/dist/openai/index.js';
import { entitySchemas } from '../../packages/contracts/dist/index.js';
import { calculateQuote } from '../../packages/pricing/dist/index.js';
import { usage,source,ref,rate } from '../fixtures/pricing.mjs';

const price=()=>({status:'priced',unitTokens:1000000,mode:'graduated',tiers:[{fromTokens:0,amount:'1'}]});
const config=()=>['openai-responses','anthropic-messages'].map(endpointType=>({endpointType,baseUrl:'https://authorized.example/v1',modelId:'declared-model',keyEnvironment:'ISOLATED_TEST_KEY',authentication:'bearer',streamingToolsDeclared:true,price:{verified:true,source:'Explicit synthetic configuration contract; not supplier billing',rules:{currency:'USD',input:price(),output:price(),cacheRead:price(),cacheWrite:price()}}}));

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
