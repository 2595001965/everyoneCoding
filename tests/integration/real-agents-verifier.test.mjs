import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { verifyRealAgents, agentScenarios } from '../../tooling/agents-external-core.mjs';
import { send } from '../fixtures/agent.mjs';
import { validateAgentsReport } from '../../tooling/agents-real-proof.mjs';
import { automaticScenarios, loadScope } from '../../tooling/release/scope.mjs';

test('real Agent verifier protocol contract executes isolation/conflicts/actual HTTP rollback without claiming a real model',{timeout:600000},async()=>{
  const held=[];let sequence=0;const server=createServer(async(req,res)=>{
    try{
      let text='';for await(const part of req)text+=part;const body=JSON.parse(text),message=body.messages.filter(m=>m.role==='user').map(m=>m.content).find(content=>/REAL_AGENT_SLOT|REAL_MERGE_RESOLUTION|REAL_CANCEL_PROBE/.test(content));
      if(message.includes('REAL_CANCEL_PROBE')){res.writeHead(200,{'content-type':'text/event-stream','x-request-id':'contract-cancel-'+randomUUID()});res.write('data: '+JSON.stringify({id:'contract-cancel',choices:[{index:0,delta:{role:'assistant',content:'actual protocol request held for cancellation'}}]})+'\n\n');return;}
      if(message.includes('REAL_MERGE_RESOLUTION')){const line=message.split('\n').find(line=>line.startsWith('ORIGINAL=')),original=JSON.parse(line.slice(9));send(res,'openai-chat',{text:JSON.stringify({content:original.replace('amount=1','amount=2'),reason:'explicit protocol merge candidate; not a real model'})});return;}
      const spec=JSON.parse(message.split('\n').find(line=>line.startsWith('TASK_INPUT_JSON=')).slice(16)),slot=spec.slot,tools=body.messages.filter(m=>m.role==='tool');
      if(!tools.length){held.push({res,spec});if(held.length===4)for(const item of held.splice(0))send(item.res,'openai-chat',{text:'',calls:item.spec.files.map((path,index)=>({id:'read-'+item.spec.slot+'-'+index,name:'read_file',args:{path}}))});return;}
      const drafted=tools.map(tool=>{try{return JSON.parse(tool.content);}catch{return {};}}).find(tool=>tool.changeSetId);
      if(drafted){send(res,'openai-chat',{text:'DRAFT_OK:'+drafted.changeSetId});return;}
      const files=spec.files.map((path,index)=>{const read=JSON.parse(tools.find(tool=>tool.tool_call_id==='read-'+slot+'-'+index).content);return {path,operation:'update',baseHash:read.sha256,content:spec.replacements.reduce((text,[before,after])=>text.replace(before,after),read.content)};});
      send(res,'openai-chat',{text:'',calls:[{id:'draft-'+slot+'-'+sequence++,name:'draft_changes',args:{proposal:{schemaVersion:1,name:'Explicit protocol output, not real model',files,updates:spec.updates,dependencies:[],validations:[],externalEffects:[]}}}]});
    }catch(error){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:String(error)}));}
  });await new Promise(accept=>server.listen(0,'127.0.0.1',accept));
  try{
    const out=resolve('artifacts/evidence/current/agents-verifier-contract',new Date().toISOString().replace(/[:.]/g,'-'));
    const result=await verifyRealAgents({baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',modelId:'explicit-protocol-fixture',apiKey:'contract-only-key',maxOutputTokens:4096,tokenBudget:400000},out,{protocolOnly:true});
    assert.equal(result.result,'not_run',JSON.stringify(result));assert.equal(result.realModel,false);assert.equal(result.protocolFixture,true);assert.deepEqual(result.results.map(result=>result.name).sort(),agentScenarios.slice().sort());assert.ok(result.results.every(result=>result.result==='passed'&&result.mock===true));
    await assert.rejects(validateAgentsReport(result),/protocol-only|incomplete/);
    const check=(await loadScope()).checks.find(check=>check.id==='agents.real');
    assert.deepEqual(check.command,['tooling/verify-agents-external.mjs']);
    await assert.rejects(automaticScenarios(check,result,'unused-protocol-fixture.json'),/protocol-only|incomplete/);
  }finally{server.closeAllConnections();await new Promise(accept=>server.close(accept));}
});
