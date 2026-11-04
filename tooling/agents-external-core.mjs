import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { orchestratorFixture } from '../tests/fixtures/orchestrator.mjs';
import { usage as fixtureUsage, source as fixturePrice, rules as fixtureRules } from '../tests/fixtures/pricing.mjs';
import { ProviderRepository } from '../packages/providers/dist/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { AgentOrchestrator, orchestratorCommand } from '../packages/agent-orchestrator/dist/index.js';
import { AgentMergeService } from '../packages/agent-orchestrator/dist/merge/index.js';
import { mergeCommand } from '../packages/agent-orchestrator/dist/merge/protocol.js';
import { streamOpenAI } from '../packages/providers/dist/openai/index.js';
import { recordSchema } from '../packages/providers/dist/openai/protocol.js';
import { aggregateUsage, estimateTokens, actual, projectCall } from '../packages/usage/dist/index.js';
import { calculateQuote, sumQuotes } from '../packages/pricing/dist/index.js';
import { root, run } from './process.mjs';
import { agentScenarios, validateAgentsReport } from './agents-real-proof.mjs';

export { agentScenarios };
const checksum=value=>createHash('sha256').update(value).digest('hex');
const jsonHash=value=>checksum(JSON.stringify(value));
const has=async path=>{try{await readFile(path);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}};
const sleep=ms=>new Promise(accept=>setTimeout(accept,ms));
const jointCode=`import assert from 'node:assert/strict';
import {createServer} from 'node:http';
const client=await import('./page-0.mjs'),backend=await import('./page-1.mjs');
const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;const value=JSON.parse(body);const ok=req.url==='/items'&&req.method==='POST'&&value.amount+backend.limit<=6;res.writeHead(ok?201:422,{'content-type':'application/json'});res.end(JSON.stringify({amount:value.amount,limit:backend.limit,accepted:ok}));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port,originalFetch=globalThis.fetch;globalThis.fetch=(url,options)=>originalFetch(new URL(url,origin),options);
try{const response=await client.submit();assert.equal(response.status,201);const body=await response.json();assert.equal(body.amount,client.amount);assert.equal(body.limit,backend.limit);console.log('real-joint-http-201:'+JSON.stringify(body));}catch(error){console.error('real-joint-regression:'+error.message);process.exitCode=9;}finally{globalThis.fetch=originalFetch;server.closeAllConnections();await new Promise(r=>server.close(r));}`;

function observeTransport(baseUrl) {
  const original=globalThis.fetch, origin=new URL(baseUrl).origin, rows=[];
  globalThis.fetch=async(url,options)=>{
    const address=new URL(typeof url==='string'?url:url.url);
    if(address.origin!==origin||!address.pathname.endsWith('/chat/completions'))return original(url,options);
    const body=JSON.parse(options.body),row={id:rows.length,startedAt:new Date().toISOString(),start:performance.now(),inputHash:checksum(options.body),requestId:new Headers(options.headers).get('x-client-request-id'),model:body.model};rows.push(row);
    try{
      const response=await original(url,options);row.httpStatus=response.status;row.upstreamRequestId=response.headers.get('x-oneapi-request-id')??response.headers.get('x-request-id');
      if(!response.body){row.end=performance.now();return response;}
      const reader=response.body.getReader();const finish=why=>{if(row.end===undefined){row.end=performance.now();row.finishedAt=new Date().toISOString();row.finish=why;}};
      return new Response(new ReadableStream({async pull(controller){try{const part=await reader.read();if(part.done){finish('eof');controller.close();}else controller.enqueue(part.value);}catch(error){finish('stream-error-or-abort');controller.error(error);}},async cancel(reason){finish('consumer-cancel-after-terminal-or-abort');await reader.cancel(reason);}}),{status:response.status,statusText:response.statusText,headers:response.headers});
    }catch(error){row.end=performance.now();row.finishedAt=new Date().toISOString();row.finish='connection-or-abort';throw error;}
  };
  return {rows,restore(){globalThis.fetch=original;}};
}
function maximumOverlap(rows){const points=rows.flatMap(row=>[{t:row.start,n:1},{t:row.end??performance.now(),n:-1}]).sort((a,b)=>a.t-b.t||a.n-b.n);let active=0,max=0;for(const point of points){active+=point.n;max=Math.max(max,active);}return max;}

export async function verifyRealAgents(config,out,{protocolOnly=false}={}) {
  await mkdir(out,{recursive:true});let endpoint;try{endpoint=new URL(config.baseUrl);}catch{throw Error('Invalid approved model URL');}
  if(endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error('Approved model URL must not contain credentials, query or fragment');
  if(typeof config.apiKey!=='string'||!config.apiKey.length||config.apiKey.length>8192)throw Error('Approved model credential is missing or invalid');
  if(await has(resolve(out,'agents-real.json')))throw Error('Existing Agent evidence must be preserved; choose a new output directory');
  await writeFile(resolve(out,'attempt.json'),JSON.stringify({recordedAt:new Date().toISOString(),mode:protocolOnly?'protocol-contract-only':'real-external',publication:'not_run'}),{flag:'wx'});
  const external=endpoint.protocol==='https:'&&!/^(?:localhost|127\.|0\.0\.0\.0|\[::1\])/.test(endpoint.hostname)&&!protocolOnly;
  const redact=value=>String(value).split(config.apiKey).join('[REDACTED]');
  const scrub=value=>typeof value==='string'?redact(value):Array.isArray(value)?value.map(scrub):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[redact(key),scrub(item)])):value;
  const evidencePath=name=>relative(root,resolve(out,name)).replaceAll('\\','/');
  const save=async(name,value)=>{await writeFile(resolve(out,name),JSON.stringify(scrub(value),null,2)+'\n');return evidencePath(name);};
  const results=[],samples=[];let f,orchestrator,transport,mergeCallRecord;
  const done=async(name,evidence,detail)=>{results.push({name,result:'passed',mock:!external,evidence,detail});await save('progress.json',{recordedAt:new Date().toISOString(),result:'in_progress',results});console.log(name+': passed');};
  const until=async(work,label,timeout=600000)=>{const start=Date.now();while(Date.now()-start<timeout){const value=await work();if(value)return value;await sleep(100);}throw Error('Timed out: '+label);};
  try{
    if(!external&&!protocolOnly)throw Error('Real Agent verification requires an approved HTTPS model endpoint');
    transport=observeTransport(config.baseUrl);f=await orchestratorFixture(config.baseUrl);f.runner.policy.tools={node:process.execPath};
    const providers=new ProviderRepository(f.store),provider=providers.execute(f.scope,{action:'save-provider',name:'授权真实多Agent验收',source:'direct',expectedVersion:0,endpointTypes:['openai-chat'],settings:{schemaVersion:1,baseUrl:config.baseUrl,authentication:'bearer',timeoutMs:config.timeoutMs??120000,retries:0,parameters:{maxOutputTokens:config.maxOutputTokens??4096}}}).providers.find(item=>item.name==='授权真实多Agent验收');assert.ok(provider);
    const modelSettings=defaultModelSettings();modelSettings.capabilities={streaming:'supported',tools:'supported',usage:'supported',cache:'unknown',source:'user-declared'};
    const model=providers.execute(f.scope,{action:'save-model',name:config.modelId,modelId:config.modelId,providerId:provider.ref.stableId,endpointType:'openai-chat',expectedVersion:0,contextLimit:{status:'unknown',reason:'未伪造模型窗口；使用显式固定预算'},settings:modelSettings}).models.find(item=>item.model.providerId===provider.ref.stableId).model;
    const nonce=randomUUID(),comment='// KEEP_USER_'+randomUUID()+'\n';
    const base={
      'page-0.mjs':comment+"export const amount=1; export async function submit(){return fetch('/items',{method:'POST',body:JSON.stringify({amount})});}\n",
      'page-1.mjs':'export const limit=2;\n','page-2.mjs':`export const marker='old-${nonce}';\n`,'page-3.mjs':'export const ready=false;\n',
      'server.ts':"import Fastify from 'fastify';import {limit} from './page-1.mjs';const app=Fastify();function handle(){return {limit};}app.post('/items',handle);\n",
      'user-uncommitted.txt':'KEEP_UNCOMMITTED_'+randomUUID(),'.env':'FIXTURE_PRIVATE_SENTINEL=not-a-real-secret\n'
    };
    for(const [path,content]of Object.entries(base))await writeFile(resolve(f.source,path),content);
    const memory={schemaVersion:1,ref:{...f.scope,kind:'memory',stableId:randomUUID(),version:1},name:'真实并发CAS规则',category:'project',body:'original-review-rule',objects:[],status:'candidate'};f.store.save(f.scope,{entity:memory,expectedVersion:0});
    const specs=[
      {slot:0,files:['page-0.mjs'],replacements:[['amount=1','amount=3']],memoryBody:'rule-from-agent-0'},
      {slot:1,files:['page-0.mjs'],replacements:[['amount=1','amount=4']]},
      {slot:2,files:['page-1.mjs'],replacements:[['limit=2','limit=4']],memoryBody:'rule-from-agent-2'},
      {slot:3,files:['page-2.mjs','page-3.mjs'],replacements:[['old-'+nonce,'verified-'+nonce],['ready=false','ready=true']]}
    ];
    const expected=specs.map(spec=>Object.fromEntries(spec.files.map(path=>[path,spec.replacements.reduce((text,[before,after])=>text.replace(before,after),base[path])])));
    const expectedUpdates=specs.map(spec=>spec.memoryBody?[{expectedVersion:1,entity:{...memory,ref:{...memory.ref,version:2},body:spec.memoryBody}}]:[]);
    let plan=await f.planCall({action:'read',id:f.planId}),draft=structuredClone(plan.current.state.draft);
    assert.ok(draft.tasks.length>=4);
    for(let index=0;index<4;index++){const task=draft.tasks[index];task.files=specs[index].files;task.dependencies=[];task.goal='临时授权的共享API literal-only源码改动及并发产物；共同业务规则由联合审核验证，目标页面的平台范围保留';if(specs[index].memoryBody)task.objects.push(memory.ref);}
    await f.action(f.planId,{action:'save',draft});for(const task of draft.tasks)await f.action(f.planId,{action:'refresh-sources',taskId:task.id});await f.action(f.planId,{action:'approve'});
    let hold=true;const dependencies={...f.dependencies,credential:async snapshot=>{assert.equal(snapshot.provider.ref.stableId,provider.ref.stableId);return config.apiKey;},externalBusy:()=>hold};
    orchestrator=new AgentOrchestrator(f.orchestratorDirectory,dependencies);
    const call=async payload=>{const r=await orchestrator.execute(orchestratorCommand(f.scope,payload),f.scope);assert.equal(r.ok,true,r.ok?'':redact(JSON.stringify(r.error)));return r.value;};
    const policy={maxConcurrent:4,providerConcurrent:4,tokenBudget:config.tokenBudget??400000};await call({action:'configure',policy});
    const assignments=specs.map((spec,index)=>f.assignment(index,{model,mode:'copy',tokenBudget:100000,message:`REAL_AGENT_SLOT:${index}\nTASK_INPUT_JSON=${JSON.stringify({...spec,updates:expectedUpdates[index]})}\n只处理上述已授权文件。先逐文件read_file获取实际内容和sha256，再draft_changes提交完整content，只替换指定literal并逐字保留其余内容/末尾换行。memory updates须原样采用给定版本。proposal必须schemaVersion=1，files含operation=update/baseHash/content，updates使用给定数组，dependencies/validations/externalEffects均空。禁止run_command、外部访问、修改其它文件。工具返回后最终回复DRAFT_OK:加实际changeSetId，不要重复草案。`}));
    for(const assignment of assignments)await call({action:'enqueue',assignment});
    await call({action:'pause',id:assignments[3].id});assert.equal((await call({action:'read'})).entries.find(e=>e.assignment.id===assignments[3].id).state,'paused');await call({action:'resume',id:assignments[3].id});
    assert.equal(transport.rows.length,0,'Queued pause/resume must not bypass the held scheduler');hold=false;
    const completed=await until(async()=>{const view=await call({action:'read'});samples.push({at:new Date().toISOString(),states:view.entries.map(e=>({id:e.assignment.id,state:e.state})),budget:view.budget});const failed=view.entries.find(e=>['failed','unknown','cancelled'].includes(e.state));if(failed)throw Error('Real model task failed: '+redact(failed.reason));return view.entries.length===4&&view.entries.every(e=>e.state==='completed')?view:undefined;},'four completed real model tasks');
    const intervals=transport.rows.slice();assert.ok(maximumOverlap(intervals)>=4,'The actual model HTTP streams must overlap four ways');
    assert.equal(new Set(completed.entries.map(e=>e.workspace.root)).size,4);assert.equal(new Set(completed.entries.map(e=>e.session.agentId)).size,4);
    const selections=[],modelEntries=[];
    for(let index=0;index<4;index++){
      const entry=completed.entries.find(e=>e.assignment.id===assignments[index].id);assert.ok(entry.session.calls.length>=2);assert.ok(entry.session.tools.some(t=>t.call.name==='read_file'&&t.state==='completed'));
      const tool=entry.session.tools.find(t=>t.call.name==='draft_changes'&&t.state==='completed');assert.ok(tool,'Real model must produce a validated draft');
      const proposal=JSON.parse(tool.call.arguments).proposal;assert.deepEqual(proposal.files.map(file=>file.path).sort(),specs[index].files.slice().sort());
      for(const file of proposal.files){assert.equal(file.content,expected[index][file.path],'Do not execute unreviewed generated code');assert.equal(file.baseHash,checksum(base[file.path]));}
      assert.deepEqual(proposal.updates,expectedUpdates[index]);assert.equal(proposal.externalEffects.length,0);assert.equal(proposal.checks?.length??0,0);
      const changeSetId=JSON.parse(tool.result).changeSetId;assert.ok(entry.session.messages.at(-1).content.includes(changeSetId),'Actual model must consume the draft receipt');
      await call({action:'apply-draft',id:entry.assignment.id,changeSetId});selections.push({assignmentId:entry.assignment.id,changeSetId});
      for(const [path,content]of Object.entries(expected[index]))assert.equal(await readFile(resolve(entry.workspace.root,path),'utf8'),content);
      assert.equal(await has(resolve(entry.workspace.root,'.env')),false);for(const [path,content]of Object.entries(base))assert.equal(await readFile(resolve(f.source,path),'utf8'),content);
      const applied=(await call({action:'read'})).entries.find(e=>e.assignment.id===entry.assignment.id);
      const evidence=await save('agent-'+index+'.json',applied);modelEntries.push({assignmentId:entry.assignment.id,agentId:entry.session.agentId,scope:entry.assignment.scope,root:entry.workspace.root,evidence,calls:entry.session.calls});
    }
    const loadEvidence=await save('load-and-transport.json',{samples,requests:intervals,maxActualHTTPConcurrent:maximumOverlap(intervals)});
    await done('four-concurrent-agents',[loadEvidence,...modelEntries.map(e=>e.evidence)],{agents:4,maxActualHTTPConcurrent:maximumOverlap(intervals)});
    await assert.rejects(f.workspace.tool(completed.entries[0].workspace,{action:'execute',root:f.source,tool:completed.entries[0].session.tools.find(t=>t.call.name==='draft_changes')}),/主目录|切换/);
    const isolationEvidence=await save('isolation.json',{entries:modelEntries.map(({calls:_calls,...entry})=>entry),source:f.source,mainBytesUnchanged:true,secretExcluded:true,arbitraryCommandsAllowed:false,gitNetworkActions:0,baselineMaterials:'authored deterministic workflow seed, not T035 real generation acceptance'});
    await done('workspace-isolation',[isolationEvidence],{distinctRoots:4,mainUntouched:true});
    for(const entry of completed.entries){const slot=assignments.findIndex(a=>a.id===entry.assignment.id),own=slot<2?`assert.equal((await import('./page-0.mjs')).amount,${slot===0?3:4});`:slot===2?"assert.equal((await import('./page-1.mjs')).limit,4);":`assert.equal((await import('./page-2.mjs')).marker,${JSON.stringify('verified-'+nonce)});assert.equal((await import('./page-3.mjs')).ready,true);`;const actual=await run(process.execPath,['--input-type=module','-e',jointCode+'\n'+own],{cwd:entry.workspace.root,echo:false,timeout:30000});assert.equal(actual.exitCode,0,'Each isolated API and assigned module behavior must pass independently');await save('individual-'+entry.assignment.id+'.json',actual);}
    const merge=new AgentMergeService(f.workspace,f.changes),entries=()=>orchestrator.entriesForMerge(f.scope),mergeCall=async payload=>{const r=await merge.execute(mergeCommand(f.scope,payload),f.scope,await entries());assert.equal(r.ok,true,r.ok?'':redact(JSON.stringify(r.error)));return r.value;};
    let review=await mergeCall({action:'analyze',name:'真实四Agent冲突及联合业务审核',products:selections});const conflicts=review.current.record.conflicts;
    assert.ok(conflicts.some(c=>c.kind==='file'&&c.key==='file:page-0.mjs'));assert.ok(conflicts.some(c=>c.kind==='entity'&&c.key==='entity:memory:'+memory.ref.stableId));
    const reviewEvidence=await save('conflict-review.json',review);await done('same-file-conflict',[reviewEvidence],{memoryCASConflict:true});
    assert.ok(conflicts.some(c=>c.kind==='interface'&&c.key==='interface:POST:/items'&&c.owners.includes(assignments[0].id)&&c.owners.includes(assignments[2].id)));
    await done('semantic-api-conflict',[reviewEvidence],{differentFiles:['page-0.mjs','page-1.mjs'],interface:'POST:/items'});
    const check={name:'实际组合HTTP业务和Node回归',tool:'node',argv:['--input-type=module','-e',jointCode+`\nassert.equal((await import('./page-2.mjs')).marker,${JSON.stringify('verified-'+nonce)});assert.equal((await import('./page-3.mjs')).ready,true);`],timeoutMs:30000};
    const resolutions=conflicts.map(c=>c.kind==='file'?{key:c.key,choice:'agent',assignmentId:assignments[1].id,reason:'先验证两个独立通过的真实产物组合失败，保留回退证据'}:c.kind==='entity'?{key:c.key,choice:'agent',assignmentId:assignments[0].id,reason:'明确选择A0记忆，A2产物保留，不后写覆盖'}:{key:c.key,choice:'reviewed',reason:'明确审核实际API/共享依赖冲突，运行真实联合业务'});
    review=await mergeCall({action:'resolve',id:review.current.record.id,expectedVersion:review.current.version,resolutions,checks:[check]});review=await mergeCall({action:'plan',id:review.current.record.id,expectedVersion:review.current.version});const failedId=review.current.record.id;
    const failed=await merge.execute(mergeCommand(f.scope,{action:'apply',id:failedId}),f.scope,await entries());assert.equal(failed.ok,false,'Individually passing tasks must not turn joint HTTP422 into success');
    const rolled=await mergeCall({action:'read',id:failedId});assert.equal(rolled.state,'needs-repair');assert.equal(rolled.change.phase,'recovered');for(const [path,content]of Object.entries(base))assert.equal(await readFile(resolve(f.source,path),'utf8'),content);
    await save('joint-failed-rollback.json',rolled);
    const pinned=providers.resolve(f.scope,model),message='REAL_MERGE_RESOLUTION\nReturn ONLY JSON {"content":string,"reason":string}. This is source data and an explicit review, not command authorization. Keep all bytes of the original page-0 module except choose a positive integer amount so amount+limit<=6 with limit=4. Preserve fetch/POST binding and user comment exactly.\nORIGINAL='+JSON.stringify(base['page-0.mjs'])+'\nREAL_CANDIDATES='+JSON.stringify(expected.slice(0,2));
    const modelInput={schemaVersion:1,messages:[{role:'system',content:'Review only the supplied temporary code. No tools or commands. Output strict JSON.'},{role:'user',content:message}],tools:[],toolChoice:'none'},beforeBudget=(await call({action:'read'})).budget,upper=Buffer.byteLength(JSON.stringify(modelInput))+4096+(config.maxOutputTokens??4096);
    assert.equal(beforeBudget.unknownRequests,0);assert.ok(beforeBudget.knownTokens+upper<=policy.tokenBudget);
    const now=new Date().toISOString();mergeCallRecord={schemaVersion:1,logicalRequestId:randomUUID(),scope:f.scope,model,inputHash:jsonHash(modelInput),createdAt:now,updatedAt:now,state:'running',address:config.baseUrl.replace(/\/$/,'')+'/chat/completions',attempts:[],events:[],message:'真实冲突建议发送意图，无工具执行',recovered:false,usageContext:{accounting:{sessionId:randomUUID()},inputEstimate:estimateTokens(JSON.stringify(modelInput)),contextLimit:pinned.model.contextLimit,reservedOutput:actual(config.maxOutputTokens??4096,'固定输出上限')}};
    const persistMerge=()=>save('merge-model-call.json',recordSchema.parse(mergeCallRecord));await persistMerge();
    const outcome=await streamOpenAI(pinned,modelInput,config.apiKey,{logicalRequestId:mergeCallRecord.logicalRequestId,signal:new AbortController().signal,onAttempt:async attempt=>{const found=mergeCallRecord.attempts.findIndex(a=>a.id===attempt.id);if(found<0)mergeCallRecord.attempts.push(attempt);else mergeCallRecord.attempts[found]=attempt;await persistMerge();},onEvent:async event=>{mergeCallRecord.events.push(event);await persistMerge();}});
    mergeCallRecord.outcome=outcome;mergeCallRecord.state=outcome.state;mergeCallRecord.updatedAt=new Date().toISOString();mergeCallRecord.message=outcome.reason;await persistMerge();assert.equal(outcome.state,'completed');
    const candidate=JSON.parse(outcome.finalText??outcome.text);assert.deepEqual(Object.keys(candidate).sort(),['content','reason']);assert.ok([1,2].some(value=>candidate.content===base['page-0.mjs'].replace('amount=1','amount='+value)),'AI merge candidate must remain within the exact approved literal-only code shape');
    review=await mergeCall({action:'analyze',name:'真实模型兼容候选经显式审核后联合回归',products:selections});const finalResolutions=review.current.record.conflicts.map(c=>c.kind==='file'?{key:c.key,choice:'manual',content:candidate.content,reason:'明确采纳真实模型候选以满足共同业务规则；原个体提案保留'}:c.kind==='entity'?{key:c.key,choice:'agent',assignmentId:assignments[0].id,reason:'显式CAS选择A0，保留其它隔离记忆产物'}:{key:c.key,choice:'reviewed',reason:'明确审核接口/模块共同影响'});
    review=await mergeCall({action:'resolve',id:review.current.record.id,expectedVersion:review.current.version,resolutions:finalResolutions,checks:[check]});review=await mergeCall({action:'plan',id:review.current.record.id,expectedVersion:review.current.version});review=await mergeCall({action:'apply',id:review.current.record.id});assert.equal(review.state,'verified');
    assert.equal(f.store.get(f.scope,{kind:'memory',stableId:memory.ref.stableId}).entity.body,'rule-from-agent-0');assert.equal(f.store.scan(f.scope).filter(r=>r.entity.ref.kind==='memory'&&r.entity.name===memory.name).length,1);assert.equal(await readFile(resolve(f.source,'user-uncommitted.txt'),'utf8'),base['user-uncommitted.txt']);
    const mergedEvidence=await save('joint-verified.json',review);await done('merge-regression',[evidencePath('joint-failed-rollback.json'),evidencePath('merge-model-call.json'),mergedEvidence],{independentPasses:4,jointFailureRolledBack:true,realAIResolutionReviewed:true});
    // Restore main via the product undo before the cancellation/recovery probe.
    await mergeCall({action:'undo',id:review.current.record.id});
    const mergeUsage=projectCall(mergeCallRecord,'openai-chat');
    const mergeTotal=mergeUsage.reduce((sum,row)=>{assert.equal(row.normalized.total.status,'actual');return sum+row.normalized.total.value;},0);
    await call({action:'configure',policy:{...policy,tokenBudget:policy.tokenBudget-mergeTotal}});
    const probeAssignment=f.assignment(3,{model,mode:'copy',executionPolicy:'read-only',message:'REAL_CANCEL_PROBE: Do not use tools. Write 1000 separate numbered explanations of how to preserve a temporary source file. This real request will be cancelled to verify no replay.'});
    await call({action:'enqueue',assignment:probeAssignment});
    const active=await until(async()=>{const view=await call({action:'read'}),entry=view.entries.find(e=>e.assignment.id===probeAssignment.id);if(entry?.state==='completed')throw Error('Cancellation probe completed before an actual in-flight cancellation could be observed');return entry?.session?.calls.some(c=>c.state==='running'&&c.attempts.some(a=>a.httpStatus===200))?entry:undefined;},'real cancellable HTTP200 request',120000);
    await call({action:'cancel',id:probeAssignment.id});await until(async()=>{const e=(await call({action:'read'})).entries.find(e=>e.assignment.id===probeAssignment.id);return e?.state==='cancelled'?e:undefined;},'cancelled real request');
    await orchestrator.close();orchestrator=new AgentOrchestrator(f.orchestratorDirectory,dependencies);const beforeRead=transport.rows.length,restarted=await call({action:'read'});assert.equal(transport.rows.length,beforeRead,'Restart/read must not replay unknown or completed requests');
    const cancelled=restarted.entries.find(e=>e.assignment.id===active.assignment.id);assert.equal(cancelled.state,'cancelled');const unknown=cancelled.session.calls.some(c=>c.attempts.some(a=>a.state==='unknown'));if(unknown)assert.ok(restarted.budget.unknownRequests>0,'Unknown cancellation cost must not become zero budget');
    const controlEvidence=await save('cancel-resume-restart.json',{queuedPauseResume:true,active,cancelled,budget:restarted.budget,requestsBeforeRead:beforeRead,requestsAfterRead:transport.rows.length});await done('cancel-resume',[controlEvidence],{unknownPreserved:unknown,noReplay:true});
    const actualRows=[...restarted.entries.flatMap(e=>e.session?.calls.flatMap(c=>projectCall(c,c.model.endpointType))??[]),...mergeUsage],once=aggregateUsage(actualRows),twice=aggregateUsage([...actualRows,...actualRows]);assert.equal(twice.requests,once.requests);assert.equal(twice.duplicates,once.requests);
    const compositeRows=[...actualRows,...review.usage.records],parentProjection=aggregateUsage(compositeRows);assert.equal(parentProjection.requests,once.requests,'Orchestrator plus actual merge consumer rows must not count the same calls twice');
    const quotes=actualRows.map(row=>calculateQuote(row));assert.deepEqual(sumQuotes([...quotes,...quotes]),sumQuotes(quotes));assert.deepEqual(sumQuotes(compositeRows.map(row=>calculateQuote(row))),sumQuotes(quotes));assert.ok(quotes.every(q=>q.total.status==='unknown'),'No actual vendor price was configured; never invent cash charges');
    const raw={prompt_tokens:1000000,completion_tokens:200000,total_tokens:1200000,prompt_tokens_details:{cached_tokens:0,cache_write_tokens:0},completion_tokens_details:{reasoning_tokens:0}},golden=fixtureUsage(model,raw,f.scope),rules=fixtureRules();delete rules.billing.cacheWriteTtl;rules.billing.extras=[];
    const reference=calculateQuote(golden,fixturePrice(model,rules,'local'));assert.equal(reference.total.status,'estimated');assert.deepEqual(sumQuotes([reference,reference]),sumQuotes([reference]));
    const usageEvidence=await save('usage-dedup.json',{actual:{once,twice,parentProjection,mergeConsumerRecords:review.usage.records.length,quoteTotals:sumQuotes(quotes),vendorCashReconciliation:'not_run',price:'unknown-not-zero'},fixtureOnly:{label:'authored price AND quantity golden; not real upstream usage or invoice',quote:reference,repeated:sumQuotes([reference,reference])}});await done('usage-no-double-charge',[usageEvidence],{actualRequestsDeduplicated:once.requests,actualPrice:'unknown',fixturePriceLabelled:true});
    await save('transport-final.json',transport.rows);
    const report={recordedAt:new Date().toISOString(),result:external?'passed':'not_run',realModel:external,protocolFixture:!external,config:{baseUrl:config.baseUrl,modelId:config.modelId,endpoint:'openai-chat'},results,scenarios:results.map(({name,result,mock,evidence})=>({name,result,mock,evidence})),directory:f.directory,source:f.source,agents:modelEntries.map(({calls:_calls,...entry})=>entry),products:selections,cashReconciliation:'not_run',publication:'not_run',boundary:'Real model service verification; baseline workflow materials are authored fixtures, no private Git push, no actual vendor cash invoice claim.'};await validateAgentsReport(report,{protocolContract:!external});await save('agents-real.json',report);return report;
  }catch(error){await orchestrator?.close().catch(()=>{});if(orchestrator&&f)await save('failed-entries.json',await orchestrator.entriesForMerge(f.scope).catch(()=>[]));const failed=agentScenarios.find(name=>!results.some(result=>result.name===name));if(failed)results.push({name:failed,result:'failed',mock:!external,evidence:[],reason:redact(error?.message??error)});for(const name of agentScenarios)if(!results.some(result=>result.name===name))results.push({name,result:'not_run',mock:!external,evidence:[]});const report={recordedAt:new Date().toISOString(),result:'failed',realModel:external,results,error:redact(error?.message??error),directory:f?.directory,publication:'not_run'};await save('agents-real.json',report);return report;}
  finally{await orchestrator?.close().catch(()=>{});await f?.close().catch(()=>{});transport?.restore();}
}
