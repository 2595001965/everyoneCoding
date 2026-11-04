import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {verifyGatewayPlatformSettlement} from '../../../../../tooling/gateway-verification-input.mjs';
const dir=dirname(fileURLToPath(import.meta.url)),root=resolve(dir,'../../../../..');
const json=async file=>JSON.parse(await readFile(resolve(root,file),'utf8'));
const realDir='artifacts/evidence/T055/external/2026-10-19T12-58-38.125Z';
const claude=await json(realDir+'/channel-1.json');
const money=units=>{const text=units.toString().padStart(13,'0');return(text.slice(0,-12)+'.'+text.slice(-12)).replace(/0+$/,'').replace(/\.$/,'');};
const calls=claude.calls.map(call=>{
  const accepted=call.events.find(e=>e.kind==='accepted').metadata;
  const proof=verifyGatewayPlatformSettlement(call,call.receipt,{logicalRequestId:call.logicalRequestId,model:accepted.model,priceId:accepted.price.id,acceptedPrice:accepted.price});
  const raw=call.receipt.usage.rawUsage;
  const exact=BigInt(raw.input_tokens)*1000000n+BigInt(raw.output_tokens)*5000000n+BigInt(raw.cache_read_input_tokens)*100000n+BigInt(raw.cache_creation.ephemeral_5m_input_tokens)*1250000n;
  assert.equal(raw.cache_creation.ephemeral_5m_input_tokens,raw.cache_creation_input_tokens);
  assert.equal(money(exact),proof.amount);
  assert.equal(call.receipt.price.publishedAt<=call.receipt.usage.timestamp,true);
  assert.equal(call.gatewayCall.settlement.status,'settled');
  assert.equal(call.gatewayCall.attempts.length,1);
  assert.equal(call.settlement.replayed,false);
  return{logicalRequestId:call.logicalRequestId,attemptId:call.attemptId,upstreamReference:call.receipt.usage.upstreamReference,usage:{input:raw.input_tokens,output:raw.output_tokens,cacheRead:raw.cache_read_input_tokens,cacheWrite5m:raw.cache_creation_input_tokens},proof,independentExactAmount:money(exact),publishedBeforeRequest:true};
});
assert.equal(claude.calls.length,2);assert.equal(claude.calls[0].outcome.tools.length,1);
assert.equal(claude.calls[0].outcome.tools[0].name,'echo');assert.equal(claude.calls[1].outcome.tools.length,0);
assert.match(claude.calls[1].outcome.text,/T055-executed-[0-9a-f-]{36}/);
assert.ok(claude.calls[0].events.some(e=>e.kind==='tool-delta'));
assert.ok(claude.calls[1].events.some(e=>e.kind==='text'));
await writeFile(resolve(dir,'claude-real-audit.json'),JSON.stringify({recordedAt:new Date().toISOString(),scope:'Audit of the user-executed real supplier run; no additional model invocation',endpoint:claude.endpoint,result:'passed',calls,actualControlledToolReceiptObserved:true,supplierInvoiceVerified:false},null,2)+'\n');

const syntheticKey='synthetic-responses-cli-probe',requests=[],fixtureErrors=[],rate={status:'priced',unitTokens:1000000,tiers:[{fromTokens:0,amount:'1'}],mode:'graduated'};
const server=createServer(async(req,res)=>{
  try {
  let body='';for await(const part of req)body+=part;const input=JSON.parse(body);requests.push({path:req.url,model:input.model,toolChoice:input.tool_choice,authorized:req.headers.authorization==='Bearer '+syntheticKey});
  assert.equal(req.url,'/v1/responses');assert.equal(input.model,'declared-synthetic-model');
  const id='resp-'+randomUUID(),itemId='item-'+randomUUID(),usage={input_tokens:20,output_tokens:10,total_tokens:30,input_tokens_details:{cached_tokens:0,cache_write_tokens:0},output_tokens_details:{reasoning_tokens:0}};
  res.writeHead(200,{'content-type':'text/event-stream','x-request-id':'synthetic-http-'+randomUUID()});let sequence=0;
  const send=(type,value)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,sequence_number:sequence++,...value})+'\n\n');
  send('response.created',{response:{id,status:'in_progress'}});
  let item;
  if(input.tool_choice==='required'){
    const prompt=input.input[0].content,match=prompt.match(/Call echo with value ("EveryoneCode-[0-9a-f-]+")./);assert.ok(match);
    const args=JSON.stringify({value:JSON.parse(match[1])});
    item={id:itemId,type:'function_call',call_id:'call-'+randomUUID(),name:'echo',arguments:''};send('response.output_item.added',{output_index:0,item});
    send('response.function_call_arguments.delta',{output_index:0,item_id:itemId,delta:args});
    send('response.function_call_arguments.done',{output_index:0,item_id:itemId,arguments:args});item={...item,arguments:args};
  }else{
    assert.equal(input.tool_choice,'none');const result=input.input.find(x=>x.type==='function_call_output');assert.ok(result);
    const text=JSON.parse(result.output).executionReceipt;assert.match(text,/^T055-executed-/);
    item={id:itemId,type:'message',role:'assistant',content:[]};send('response.output_item.added',{output_index:0,item});
    send('response.output_text.delta',{output_index:0,content_index:0,item_id:itemId,delta:text});
    send('response.output_text.done',{output_index:0,content_index:0,item_id:itemId,text});item={...item,content:[{type:'output_text',text}]};
  }
  send('response.output_item.done',{output_index:0,item});send('response.completed',{response:{id,status:'completed',output:[item],usage}});res.end();
  } catch {fixtureErrors.push('SYNTHETIC_FIXTURE_FAILED');if(!res.headersSent)res.writeHead(500);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const config=['openai-responses','anthropic-messages'].map((endpointType,i)=>({endpointType,baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',modelId:'declared-synthetic-model',keyEnvironment:i?'EVERYONECODE_T055_EXCLUDED_SYNTHETIC_KEY':'EVERYONECODE_T055_SELECTED_SYNTHETIC_KEY',authentication:'bearer',streamingToolsDeclared:true,price:{verified:true,basis:'platform-published',source:'LOCAL SYNTHETIC HTTP fixture for CLI selection isolation; NOT supplier acceptance',rules:{currency:'USD',input:rate,output:rate,cacheRead:rate,cacheWrite:rate}}}));
const configFile=resolve(dir,'synthetic-cli-config.json');await writeFile(configFile,JSON.stringify(config,null,2)+'\n');
const probeDir=resolve(dir,'local-cli-probes');await mkdir(probeDir,{recursive:true});
const env={...process.env,EVERYONECODE_TEST_EVIDENCE_DIR:probeDir,EVERYONECODE_T055_SELECTED_SYNTHETIC_KEY:syntheticKey};delete env.EVERYONECODE_T055_EXCLUDED_SYNTHETIC_KEY;
const run=async args=>{
  const output=await new Promise((accept,reject)=>{let stdout='',stderr='';const child=spawn(process.execPath,['tooling/verify-gateway-external.mjs','--config',configFile,...args],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.on('error',reject);child.on('close',code=>accept({code,stdout,stderr}));});
  assert.equal(output.stderr,'');assert.equal(output.stdout.includes(syntheticKey),false);
  const summary=JSON.parse(output.stdout.trim());return{code:output.code,summary};
};
const checks=[];
try{
  for(const args of [['--endpoint','unsupported','--stdin-key','--strict'],['--endpoint','openai-chat','--stdin-key','--strict'],['--endpoint','--stdin-key','--strict']]){
    const result=await run(args);assert.equal(result.code,1);assert.equal(result.summary.preflight.phase,'configuration');assert.equal(result.summary.preflight.credentialPrompts,0);assert.equal(result.summary.preflight.databaseStarted,false);assert.equal(result.summary.preflight.gatewayInvocations,0);checks.push({args,...result});
  }
  const result=await run(['--endpoint','openai-responses','--stdin-key','--strict']);
  assert.equal(result.code,2);assert.equal(result.summary.result,'incomplete');assert.equal(result.summary.selection.result,'passed');assert.equal(result.summary.selection.scope,'single-channel-probe');assert.equal(result.summary.preflight.credentialPrompts,0);assert.equal(result.summary.preflight.gatewayInvocations,2);
  assert.equal(result.summary.results.find(x=>x.endpoint==='openai-responses').result,'passed');assert.equal(result.summary.results.find(x=>x.endpoint==='anthropic-messages').result,'not_run');assert.equal(requests.length,2);assert.ok(requests.every(r=>r.authorized));assert.deepEqual(fixtureErrors,[]);checks.push({args:['--endpoint','openai-responses','--stdin-key','--strict'],...result});
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
await writeFile(resolve(dir,'cli-isolation-audit.json'),JSON.stringify({recordedAt:new Date().toISOString(),scope:'Real loopback HTTP/PostgreSQL/isolated CLI with synthetic credentials and model frames; NOT supplier/model acceptance',result:'passed',checks,requests,invalidSelectionRequests:0,selectedProviderRequests:requests.length,excludedProviderRequests:0,wholeAcceptanceRemainsIncomplete:true},null,2)+'\n');
const hashes=[];for(const file of ['gateway-external.json','channel-0.json','channel-1.json','transport.json'])hashes.push({path:realDir+'/'+file,sha256:createHash('sha256').update(await readFile(resolve(root,realDir,file))).digest('hex')});
await writeFile(resolve(dir,'real-evidence-hashes.json'),JSON.stringify(hashes,null,2)+'\n');
console.log(JSON.stringify({realClaudeAudit:'passed',cliIsolationAudit:'passed',localFixtureRequests:requests.length,supplierCallsMadeByThisAudit:0}));
