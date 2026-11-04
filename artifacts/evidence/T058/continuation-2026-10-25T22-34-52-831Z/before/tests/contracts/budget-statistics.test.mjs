import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {LocalBudget} from '../../packages/budget/dist/index.js';
import {summarizeStatistics,exportStatistics,units} from '../../packages/usage/dist/statistics.js';
import {usage} from '../fixtures/pricing.mjs';
import {defaultModelSettings} from '../../packages/contracts/dist/index.js';
import {resolvedSchema} from '../../packages/providers/dist/protocol.js';
import {installCallPolicy} from '../../packages/providers/dist/call-policy.js';
import {streamOpenAI} from '../../packages/providers/dist/openai/index.js';
import {streamAnthropic} from '../../packages/providers/dist/anthropic/index.js';
import {input,chat} from '../fixtures/openai-sse.mjs';
import {messages,input as anthropicInput} from '../fixtures/anthropic-sse.mjs';
import {createServer} from 'node:http';
const owner=()=>({identityId:randomUUID(),projectId:randomUUID()}),rule=(more={})=>({scope:'global',target:null,unit:'TOKENS',limit:'8000',perCall:'1',threshold:100,policy:'stop',...more});
function snapshot(scope,endpoint='openai-chat',url='http://127.0.0.1:1/v1'){const providerId=randomUUID();return resolvedSchema.parse({schemaVersion:1,layer:'session',pinnedAt:new Date().toISOString(),remoteStale:false,provider:{schemaVersion:1,ref:{...scope,projectId:null,kind:'provider',stableId:providerId,version:1},name:'明确协议夹具',source:'direct',endpointTypes:[endpoint],configVersion:1,settings:{schemaVersion:1,baseUrl:url,authentication:'none',timeoutMs:10000,retries:0,parameters:{maxOutputTokens:1000}}},model:{schemaVersion:1,ref:{...scope,projectId:null,kind:'model',stableId:randomUUID(),version:1},name:'预算夹具',model:{providerId,modelId:'same-model',endpointType:endpoint,configVersion:1},contextLimit:{status:'unknown',reason:'未提供'},settings:{...defaultModelSettings(),capabilities:{streaming:'supported',tools:'supported',cache:'supported',usage:'supported',source:'user-declared'}}}});}
const context=(scope,sessionId=randomUUID())=>({scope,sessionId,agentId:randomUUID()});
const row=(usage,amount='0.000000000001',kind='reference')=>({usage,cost:{kind,currency:'USD',amount,reason:'明确计量夹具'}});
test('T057 statistics preserve additive dimensions, hierarchy, retry, imported history and unknowns',()=>{
 const s=owner(),model=snapshot(s).model.model,parent=randomUUID(),child=randomUUID(),agent=randomUUID();
 const a=usage(model,{prompt_tokens:12,completion_tokens:8,total_tokens:20,prompt_tokens_details:{cached_tokens:4,cache_write_tokens:0},completion_tokens_details:{reasoning_tokens:3}},s),b=structuredClone(a),hist=structuredClone(a),unknown=structuredClone(a);
 a.usageInfo.accounting={sessionId:parent,agentId:agent};b.ref.stableId=b.attemptId=randomUUID();b.upstreamRequestId='second-real-attempt';b.usageInfo.accounting={sessionId:child,parentSessionId:parent,agentId:randomUUID()};
 hist.ref.stableId=hist.attemptId=randomUUID();hist.usageInfo.origin='historical';unknown.ref.stableId=unknown.attemptId=randomUUID();unknown.upstreamRequestId='unknown-raw';unknown.normalized.cacheRead={status:'unknown',reason:'不提供'};
 const data={schemaVersion:1,recordedAt:new Date().toISOString(),rows:[row(a),row(a),row(b),row(hist,'7','historical'),row(unknown,null)],balances:[{currency:'USD',status:'actual',total:'3.000000000001',reserved:'1',available:'2.000000000001',reason:'当前余额快照，不计入请求金额'}],boundary:'隔离验证，不是供应商账单'};
 for(const groupBy of ['date','project','session','agent','provider','model']){const r=summarizeStatistics(data,{groupBy});assert.equal(r.summary.live.requests,3);assert.equal(r.summary.live.total.measurement.value,60);assert.equal(r.summary.historical.requests,1);assert.equal(r.duplicates,1);assert.equal(r.summary.unknownCosts,1);assert.equal(r.groups.reduce((n,g)=>n+g.live.requests,0),3);assert.equal(r.groups.flatMap(g=>g.costs).filter(c=>c.kind==='reference').reduce((n,c)=>n+units(c.amount),0n),2n);assert.equal(r.summary.live.cacheRate.status,'unknown');}
 const parentReport=summarizeStatistics({...data,rows:[row(a),row(b)]},{groupBy:'agent',sessionId:parent});assert.equal(parentReport.summary.live.total.measurement.value,40);assert.equal(parentReport.summary.live.cacheRate.value,1/3);
 const csv=exportStatistics(data,{groupBy:'date'},'csv');assert.match(csv,/visibleTokensPerSecond/);assert.match(csv,/currentBalance/);assert.match(csv,/"balance","3.000000000001","1","2.000000000001"/);assert.match(csv,/未知/);assert.equal(JSON.parse(exportStatistics(data,{groupBy:'date'},'json')).rows.length,4);
 const dangerous=structuredClone(a);dangerous.model.modelId='=HYPERLINK("bad")';assert.match(exportStatistics({...data,rows:[row(dangerous)]},{groupBy:'model'},'csv'),/"'=HYPERLINK/);
 assert.throws(()=>summarizeStatistics(data,{groupBy:'date',from:'bad'}));const conflict=structuredClone(a);conflict.normalized.total.value=999;assert.throws(()=>summarizeStatistics({...data,rows:[row(a),row(conflict)]},{groupBy:'date'}),/冲突/);
});
test('T057 shared SQLite gate reserves before await, survives reopen, isolates scopes and rejects stale settings',async()=>{
 await mkdir('artifacts/runtime',{recursive:true});const file=resolve(await mkdtemp('artifacts/runtime/T057-budget-'),'budget.sqlite'),s=owner(),one=new LocalBudget(file),two=new LocalBudget(file),snap=snapshot(s);let finish;
 try{one.save(s,{rule:rule(),expectedVersion:0});const contenders=await Promise.allSettled([one.enter(context(s),snap,input(false),randomUUID()),two.enter(context(s),snap,input(false),randomUUID())]);assert.equal(contenders.filter(r=>r.status==='fulfilled').length,1);finish=contenders.find(r=>r.status==='fulfilled').value;assert.equal(two.read(s).rules[0].reserved,one.read(s).rules[0].reserved);assert.ok(Number(two.read(s).rules[0].reserved)>5000);assert.throws(()=>two.save(s,{rule:rule(),expectedVersion:0}),/变化/);await finish([{id:randomUUID(),startedAt:new Date().toISOString(),state:'unknown',usage:{}}]);assert.equal(two.read(s).rules[0].unknown,1);await assert.rejects(()=>one.enter(context(s),snap,input(false),randomUUID()),/未知/);assert.equal(two.read(owner()).rules.length,0);
 }finally{one.close();two.close();}const reopened=new LocalBudget(file);assert.equal(reopened.read(s).rules[0].unknown,1);reopened.close();
});
test('T057 project and session policies share in-flight consumption; warning preserves actual call',async()=>{
 const s=owner(),session=randomUUID(),dir=await mkdtemp('artifacts/runtime/T057-scopes-'),b=new LocalBudget(resolve(dir,'budget.sqlite')),snap=snapshot(s);
 try{b.save(s,{rule:rule({scope:'project',target:s.projectId,limit:'1'}),expectedVersion:0});await assert.rejects(()=>b.enter(context(s,session),snap,input(false),randomUUID()),/不足/);b.save(s,{rule:rule({scope:'project',target:s.projectId,limit:'1',policy:'warn'}),expectedVersion:1});b.save(s,{rule:rule({scope:'session',target:session,limit:'1'}),expectedVersion:0});await assert.rejects(()=>b.enter(context(s,session),snap,input(false),randomUUID()),/不足/);const done=await b.enter(context(s),snap,input(false),randomUUID());await done([]);assert.equal(b.read(s).rules.find(r=>r.rule.scope==='project').unknown,0);}finally{b.close();}
});
test('T057 both actual provider transports enforce persistent policy and account for retries/missing usage',async()=>{
 const s=owner(),dir=await mkdtemp('artifacts/runtime/T057-transport-'),b=new LocalBudget(resolve(dir,'budget.sqlite'));let seen=0,missing=false;const server=createServer(async(req,res)=>{for await(const chunk of req)void chunk;seen++;res.writeHead(200,{'content-type':'text/event-stream','x-request-id':'t057-'+randomUUID()});res.end(req.url.endsWith('/messages')?messages({tools:false,usage:!missing}):chat({tools:false,usage:!missing}).replace('"cached_tokens":4','"cached_tokens":4,"cache_write_tokens":0'));});await new Promise(r=>server.listen(0,'127.0.0.1',r));installCallPolicy((...a)=>b.enter(...a));
 try{const run=async endpoint=>{const snap=snapshot(s,endpoint,'http://127.0.0.1:'+server.address().port+'/v1');return (endpoint==='anthropic-messages'?streamAnthropic:streamOpenAI)(snap,endpoint==='anthropic-messages'?anthropicInput(false):input(false),undefined,{logicalRequestId:randomUUID(),signal:new AbortController().signal,policyContext:context(s),onAttempt:async()=>{},onEvent:async()=>{}});};
 await run('openai-chat');await run('anthropic-messages');assert.equal(seen,2);assert.equal(summarizeStatistics(b.statistics(s),{groupBy:'provider'}).summary.live.requests,2);
 b.save(s,{rule:rule({limit:'1'}),expectedVersion:0});await assert.rejects(()=>run('openai-chat'),/预算/);assert.equal(seen,2);b.save(s,{rule:rule({limit:'100000'}),expectedVersion:1});missing=true;await run('openai-chat');assert.equal(b.read(s).rules[0].unknown,1);await assert.rejects(()=>run('anthropic-messages'),/未知/);assert.equal(seen,3);
 }finally{installCallPolicy(undefined);server.closeAllConnections();await new Promise(r=>server.close(r));b.close();}
});
