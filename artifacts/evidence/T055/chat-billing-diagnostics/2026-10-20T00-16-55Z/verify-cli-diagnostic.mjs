import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const dir=dirname(fileURLToPath(import.meta.url)),root=resolve(dir,'../../../../..'),seen=[],errors=[];
const server=createServer(async(req,res)=>{
  try {
    let body='';for await(const bytes of req)body+=bytes;const input=JSON.parse(body);seen.push({path:req.url,model:input.model,reasoningEffort:input.reasoning_effort,includeUsage:input.stream_options?.include_usage});
    assert.equal(req.url,'/v1/chat/completions');assert.equal(input.reasoning_effort,'none');assert.equal(input.stream_options.include_usage,true);
    const match=input.messages[0].content.match(/Call echo with value ("EveryoneCode-[0-9a-f-]+")./);assert.ok(match);
    const id='synthetic-'+randomUUID(),toolId='synthetic-tool-'+randomUUID();res.writeHead(200,{'content-type':'text/event-stream','x-request-id':'synthetic-'+randomUUID()});
    const send=value=>res.write('data: '+JSON.stringify({id,...value})+'\n\n');
    send({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:toolId,type:'function',function:{name:'echo',arguments:JSON.stringify({value:JSON.parse(match[1])})}}]},finish_reason:null}]});
    send({choices:[{index:0,delta:{},finish_reason:'tool_calls'}]});send({choices:[],usage:{prompt_tokens:90,completion_tokens:43,total_tokens:133}});res.end('data: [DONE]\n\n');
  }catch{errors.push('LOCAL_FIXTURE_FAILED');if(!res.headersSent)res.writeHead(500);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try {
  const config=JSON.parse(await readFile(resolve(root,'artifacts/evidence/T055/authorized-channels.platform-chat.json'),'utf8'));
  for(const [index,channel]of config.entries()){channel.baseUrl='http://127.0.0.1:'+server.address().port+'/v1';channel.modelId='synthetic-usage-diagnostic';channel.keyEnvironment=index?'T055_EXCLUDED_DIAGNOSTIC_KEY':'T055_SELECTED_DIAGNOSTIC_KEY';channel.price.source='LOCAL SYNTHETIC diagnostic fixture, not supplier acceptance or supplier pricing';}
  const configFile=resolve(dir,'local-cli-config.json');await writeFile(configFile,JSON.stringify(config,null,2)+'\n');
  const env={...process.env,EVERYONECODE_TEST_EVIDENCE_DIR:resolve(dir,'local-cli'),T055_SELECTED_DIAGNOSTIC_KEY:'synthetic-diagnostic-credential'};delete env.T055_EXCLUDED_DIAGNOSTIC_KEY;
  const output=await new Promise((accept,reject)=>{let stdout='',stderr='';const child=spawn(process.execPath,['tooling/verify-gateway-external.mjs','--config',configFile,'--endpoint','openai-chat','--stdin-key','--strict'],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.on('error',reject);child.on('close',code=>accept({code,stdout,stderr}));});
  assert.equal(output.code,1);assert.equal(output.stderr,'');assert.equal(output.stdout.includes(env.T055_SELECTED_DIAGNOSTIC_KEY),false);
  const summary=JSON.parse(output.stdout.trim()),call=summary.results[0].calls[0];assert.equal(summary.preflight.gatewayInvocations,1);assert.equal(summary.preflight.credentialPrompts,0);assert.equal(summary.results[1].result,'not_run');
  assert.equal(call.settlement.status,'reconciling');assert.equal(call.billingDiagnostics.code,'MISSING_BILLING_BREAKDOWN');assert.equal(call.billingDiagnostics.knownSubtotal.amount,'0.0000215');assert.equal(call.billingDiagnostics.exactTotalAvailable,false);assert.deepEqual(call.errors,[]);
  const saved=JSON.parse(await readFile(resolve(summary.directory,'channel-0.json'),'utf8'));assert.deepEqual(saved.calls[0].outcome.usage.raw,{prompt_tokens:90,completion_tokens:43,total_tokens:133});assert.equal(saved.calls.length,1);assert.equal(saved.calls[0].outcome.state,'completed');assert.equal(saved.calls[0].receipt.quote,null);
  assert.equal(seen.length,1);assert.deepEqual(errors,[]);
  await writeFile(resolve(dir,'cli-diagnostic-audit.json'),JSON.stringify({recordedAt:new Date().toISOString(),scope:'Actual loopback HTTP/PostgreSQL/isolated CLI with explicitly synthetic model/credential; not supplier acceptance',result:'passed',exitCode:output.code,summary,requests:seen,strictSettlementGuardUnchanged:true,noSecondToolRequest:true,noInferredMissingCounters:true,supplierInvocations:0},null,2)+'\n');
  console.log(JSON.stringify({result:'passed',loopbackModelRequests:seen.length,diagnostic:call.billingDiagnostics.code,supplierInvocations:0}));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
