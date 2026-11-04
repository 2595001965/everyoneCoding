import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { parseGatewayVerificationConfig,gatewayVerificationInput,gatewayVerificationFollowup,readGatewayCredential } from '../../tooling/gateway-verification-input.mjs';
import { inputSchema } from '../../packages/providers/dist/openai/protocol.js';
import { inputSchema as messagesInput } from '../../packages/providers/dist/anthropic/protocol.js';
import { buildRequest } from '../../packages/providers/dist/openai/index.js';

const price=()=>({status:'priced',unitTokens:1000000,mode:'graduated',tiers:[{fromTokens:0,amount:'1'}]});
const config=()=>['openai-responses','anthropic-messages'].map(endpointType=>({endpointType,baseUrl:'https://authorized.example/v1',modelId:'declared-model',keyEnvironment:'ISOLATED_TEST_KEY',authentication:'bearer',streamingToolsDeclared:true,price:{verified:true,source:'Explicit synthetic configuration contract; not supplier billing',rules:{currency:'USD',input:price(),output:price(),cacheRead:price(),cacheWrite:price()}}}));

test('verification requires two explicit supported channels and verified prices before accepting credentials',()=>{
  assert.equal(parseGatewayVerificationConfig(config())[0].endpointType,'openai-responses');
  for(const mutate of [c=>{c[0].streamingToolsDeclared=false;},c=>{c[0].price.verified=false;},c=>{c[0].price.rules.input={status:'unknown',reason:'No verified price'};},c=>{c[1].endpointType=c[0].endpointType;},c=>{c[0].secret='must-not-be-in-config';}]){
    const c=config();mutate(c);assert.throws(()=>parseGatewayVerificationConfig(c));
  }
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
