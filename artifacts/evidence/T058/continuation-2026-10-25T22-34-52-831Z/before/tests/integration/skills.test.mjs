import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { sample, serverFixture, send } from '../fixtures/agent.mjs';
import { adapters, importSkill, skillRuntime, options } from '../fixtures/skills.mjs';
import { SkillCenter } from '../../packages/skills/dist/index.js';
import { AgentRuntime, agentCommand } from '../../packages/agent-runtime/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { remapArchive } from '../../packages/project-transfer/dist/archive.js';
const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR??'artifacts/evidence/T064/contracts-attempt');await mkdir(evidence,{recursive:true});const checks=[];
const enable=(f,center,e,alias=e.alias)=>{center.configure(f.scope,{action:'configure',source:e.source,...(e.ref?{previous:e.ref}:{}),alias,enabled:true});return center.entries(f.scope).find(x=>x.source.stableId===e.source.stableId);};
async function start(f,x,skills=[],budget){const message='Use the selected skill to read main.ts and report the actual result.', id=createStableId();const snapshot=await x.context.prepare(f.scope,createStableId(),{...options(message),...(budget?{budget}: {})});const result=await x.runtime.execute(agentCommand(f.scope,{action:'start',sessionId:id,model:f.model,message,contextId:snapshot.id,skills}),f.scope);if(result.ok)await x.runtime.settled(f.scope,id);return {result,session:await x.runtime.read(f.scope,id),snapshot};}

test('five real production importer paths check/enable/freeze body and resources, controlled HTTP/file roundtrip, source immutable and scripts inert',async()=>{
  const receipts=[];
  for(const adapter of adapters){let turn=0;const server=await serverFixture(({response,endpoint})=>send(response,endpoint,turn++%2===0?{calls:[{id:'read-main-'+turn,name:'read_file',args:{path:'main.ts'}}]}:{text:'文件实际内容'}));const f=await sample(server.address),x=skillRuntime(f);
    try{const r=await importSkill(f,adapter.id),before=await readFile(r.file);assert.equal(r.entry.enabled,false);assert.equal(r.entry.compatibility,'ready',JSON.stringify(r.entry));const e=enable(f,x.center,r.entry);assert.equal(e.enabled,true);
      const {result,session}=await start(f,x,[{ref:e.ref,resources:[]}]);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(session.state,'completed',session.reason);assert.equal(session.calls.length,2);assert.equal(session.tools[0].state,'completed');assert.equal(JSON.parse(session.tools[0].result).sha256,createHash('sha256').update(await readFile(resolve(f.source,'main.ts'))).digest('hex'));assert.equal(session.skills[0].invoker,'user');assert.ok(session.skills[0].content.includes('guide.md'));assert.ok(JSON.stringify(server.seen[0].body).includes('enabled-skill-data'));assert.deepEqual(await readFile(r.file),before);await assert.rejects(access(resolve(f.source,'SKILL-SHOULD-NOT-RUN')));assert.equal(f.runner.list(f.scope).length,0);
      const reopened=new AgentRuntime(resolve(f.directory,'skill-sessions'),f.dependencies);assert.deepEqual((await reopened.read(f.scope,session.sessionId)).skills,session.skills);await reopened.close();
      receipts.push({adapter:adapter.id,source:e.source,activation:e.ref,sessionId:session.sessionId,directory:f.directory,requests:session.calls.map(c=>({id:c.logicalRequestId,state:c.state})),readHash:JSON.parse(session.tools[0].result).sha256,model:'explicit-loopback-protocol-fixture',scriptsExecuted:0});
    }finally{await x.runtime.close();await f.close();await server.close();}
  }checks.push('five-source-user-controlled-roundtrips');await writeFile(resolve(evidence,'five-source-receipts.json'),JSON.stringify({result:'passed',externalModel:false,receipts},null,2));
});
for(const endpoint of ['openai-chat','openai-responses','anthropic-messages'])test('model load_skill policy and persisted result on '+endpoint,async()=>{
  let turn=0,e;const server=await serverFixture(({response,endpoint})=>send(response,endpoint,turn++===0?{calls:[{id:'load-1',name:'load_skill',args:{id:e.ref.stableId,resources:['guide.md']}}]}:turn===2?{calls:[{id:'load-more',name:'load_skill',args:{id:e.ref.stableId,resources:['scripts/never-run.mjs']}}]}:turn===3?{calls:[{id:'read-2',name:'read_file',args:{path:'main.ts'}}]}:{text:'文件实际内容'}));const f=await sample(server.address,endpoint),x=skillRuntime(f);
  try{e=enable(f,x.center,(await importSkill(f,'claude-code',{frontmatter:'allowed-tools: Read\n'})).entry);const {session}=await start(f,x);assert.equal(session.state,'completed',session.reason);assert.deepEqual(session.tools.map(t=>[t.call.name,t.state]),[['load_skill','completed'],['load_skill','completed'],['read_file','completed']]);assert.equal(session.skills[0].invoker,'model');assert.equal(session.skills.length,1);assert.ok(session.skills[0].resources.includes('scripts/never-run.mjs'));await assert.rejects(access(resolve(f.source,'SKILL-SHOULD-NOT-RUN')));assert.ok(JSON.stringify(server.seen[1].body).includes('enabled-skill-data'));assert.ok(!server.seen[1].body.tools.some(t=>(t.name??t.function?.name)==='run_command'));checks.push(endpoint+'-model-load-and-read');}finally{await x.runtime.close();await f.close();await server.close();}
});
test('disabled/missing resources/unknown plugin/forbidden model and relative traversal are rejected without execution; no scan installs',async()=>{
  const f=await sample('http://127.0.0.1:1/v1'),center=new SkillCenter(f.local);try{
    const missing=await importSkill(f,'workbuddy',{missing:true});assert.equal(missing.entry.compatibility,'needs-conversion');assert.throws(()=>enable(f,center,missing.entry));
    const plugin=await importSkill(f,'claude-code',{frontmatter:'allowed-tools: mcp__private\n'});assert.throws(()=>enable(f,center,plugin.entry));
    const good=await importSkill(f,'codex',{model:false});assert.throws(()=>center.load(f.scope,{action:'load',ref:good.source,resources:[],invoker:'model'}));const e=enable(f,center,good.entry);
    assert.throws(()=>center.load(f.scope,{action:'load',ref:e.ref,resources:[],invoker:'model'}));assert.ok(center.load(f.scope,{action:'load',ref:e.ref,resources:[],invoker:'user'}));
    for(const path of ['../outside.md','/root.md','C:/secret','scripts/../../.env','not-in-archive.md'])assert.throws(()=>center.load(f.scope,{action:'load',ref:e.ref,resources:[path],invoker:'user'}));
    assert.equal(f.runner.list(f.scope).length,0);assert.equal(f.local.scan(f.scope).filter(r=>r.entity.ref.kind==='agent').length,0);await assert.rejects(access(resolve(f.source,'SKILL-SHOULD-NOT-RUN')));checks.push('negative-policy-resources-plugin-traversal-no-execution');
  }finally{await f.close();}
});
test('same name/version conflicts need independent aliases; personal scope crosses project within identity, project scope and foreign identity refuse; CAS and restart persist',async()=>{
 const f=await sample('http://127.0.0.1:1/v1'),center=new SkillCenter(f.local);try{
  const a=await importSkill(f,'opencode',{name:'same-name',scope:'personal'}),b=await importSkill(f,'workbuddy',{name:'same-name',scope:'personal',frontmatter:'version: "2"\n'});assert.ok(center.entries(f.scope).every(e=>e.reasons.some(r=>r.includes('冲突'))));const ea=enable(f,center,a.entry,'personal-v1');assert.throws(()=>enable(f,center,b.entry,'personal-v1'));const eb=enable(f,center,b.entry,'personal-v2');assert.equal(eb.ref.projectId,f.scope.projectId);
  const p=f.local.createProject(f.scope.identityId,'another project'),scope={...f.scope,projectId:p.ref.stableId};assert.equal(center.load(scope,{action:'load',ref:ea.ref,resources:[],invoker:'user'}).alias,'personal-v1');const localSkill=enable(f,center,(await importSkill(f,'claude-code')).entry);assert.throws(()=>center.load(scope,{action:'load',ref:localSkill.ref,resources:[],invoker:'user'}));
  const i=f.local.createIdentity('foreign'),q=f.local.createProject(i.ref.stableId,'foreign project');assert.throws(()=>center.load({identityId:i.ref.stableId,projectId:q.ref.stableId},{action:'load',ref:ea.ref,resources:[],invoker:'user'}));
  center.configure(f.scope,{action:'configure',source:ea.source,previous:ea.ref,alias:ea.alias,enabled:false});assert.throws(()=>center.configure(f.scope,{action:'configure',source:ea.source,previous:ea.ref,alias:ea.alias,enabled:true}));assert.throws(()=>center.load(f.scope,{action:'load',ref:ea.ref,resources:[],invoker:'user'}));
  const reopened=new LocalStore(f.database);try{assert.ok(new SkillCenter(reopened).entries(scope).find(e=>e.alias==='personal-v2').enabled);}finally{reopened.close();}checks.push('aliases-scope-identity-CAS-restart');
 }finally{await f.close();}
});
test('budget includes body/necessary resources before HTTP, loaded tool limits are enforced and disabled/revised source cannot continue',async()=>{
 let turn=0,e;const server=await serverFixture(({response,endpoint})=>send(response,endpoint,turn++===0?{calls:[{id:'load-first',name:'load_skill',args:{id:e.ref.stableId,resources:[]}},{id:'forbidden',name:'run_command',args:{tool:'node',argv:['-e',"process.exit(99)"],cwd:'.',timeoutMs:1000}}]}:{text:'Tool denied'}));const f=await sample(server.address),x=skillRuntime(f);try{
 const a=await importSkill(f,'claude-code',{frontmatter:'allowed-tools: Read\n',body:'x'.repeat(12000)+'\n[guide](guide.md)'});e=enable(f,x.center,a.entry);const low=await start(f,x,[{ref:e.ref,resources:[]}],10000);assert.equal(low.result.ok,true);assert.equal(low.session.state,'failed');assert.equal(low.session.calls.length,0);assert.match(low.session.reason,/超过固定预算/);assert.equal(server.seen.length,0);
 const normal=await start(f,x);assert.equal(normal.session.state,'completed');assert.equal(normal.session.tools[1].state,'failed');assert.match(normal.session.tools[1].reason,/工具限制/);assert.equal(f.runner.list(f.scope).length,0);
 x.center.configure(f.scope,{action:'configure',source:e.source,previous:e.ref,alias:e.alias,enabled:false});const old=await x.runtime.read(f.scope,normal.session.sessionId),message='Continue';const ctx=await x.context.prepare(f.scope,createStableId(),options(message));const r=await x.runtime.execute(agentCommand(f.scope,{action:'append',sessionId:old.sessionId,expectedVersion:old.version,message,contextId:ctx.id}),f.scope);assert.equal(r.ok,true);await x.runtime.settled(f.scope,old.sessionId);assert.equal((await x.runtime.read(f.scope,old.sessionId)).state,'failed');assert.equal(server.seen.length,2);
 checks.push('budget-before-http-tool-limits-revocation');
 }finally{await x.runtime.close();await f.close();await server.close();}
});
test('activation metadata hidden from document/context consumers, restore remaps source and disables authorization',async()=>{
 const f=await sample('http://127.0.0.1:1/v1'),center=new SkillCenter(f.local);try{const e=enable(f,center,(await importSkill(f,'opencode')).entry);const state=f.local.get(f.scope,{kind:e.ref.kind,stableId:e.ref.stableId}).entity;assert.ok(!new DocumentCenter(f.local).list(f.scope).some(d=>d.ref.stableId===e.ref.stableId));
 const exported=f.local.exportArchive(f.scope);const mappings=exported.history.map(r=>({kind:r.entity.ref.kind,from:r.entity.ref.stableId,to:r.entity.ref.stableId,reason:'preserve'}));const restored=remapArchive(exported,f.scope,mappings,f.source);const recovered=restored.history.find(r=>r.entity.ref.stableId===state.ref.stableId);assert.equal(JSON.parse(recovered.entity.body).enabled,false);checks.push('consumer-isolation-restore-disabled');
 }finally{await f.close();}
});
test('model catalog excludes user-only, disabled and missing skills; guessed IDs never load their body',async()=>{
 let ids=[],turn=0;const server=await serverFixture(({response,endpoint})=>send(response,endpoint,turn++===0?{calls:ids.map((id,i)=>({id:'denied-'+i,name:'load_skill',args:{id,resources:[]}}))}:{text:'Denied sources were not loaded'}));const f=await sample(server.address),x=skillRuntime(f);try{
  enable(f,x.center,(await importSkill(f,'opencode')).entry);
  const userOnly=enable(f,x.center,(await importSkill(f,'codex',{model:false,body:'USER_ONLY_BODY_MUST_NOT_BE_SENT\n[guide](guide.md)'})).entry),disabled=await importSkill(f,'claude-code',{body:'DISABLED_BODY_MUST_NOT_BE_SENT'}),missing=await importSkill(f,'workbuddy',{missing:true});ids=[userOnly.ref.stableId,disabled.source.stableId,missing.source.stableId];
  const {session}=await start(f,x);assert.equal(session.state,'completed',session.reason);assert.equal(session.skillCatalog.length,1);assert.equal(session.skills.length,0);assert.ok(session.tools.every(t=>t.state==='failed'));assert.ok(!JSON.stringify(server.seen).includes('BODY_MUST_NOT_BE_SENT'));checks.push('model-catalog-guess-denied-no-body');
 }finally{await x.runtime.close();await f.close();await server.close();}
});
test('source replacement invalidates old activation, recheck binds new version; undo makes it unavailable and stale disable remains possible',async()=>{
 const f=await sample('http://127.0.0.1:1/v1'),center=new SkillCenter(f.local);try{
  const a=await importSkill(f,'opencode'),e=enable(f,center,a.entry);await writeFile(a.file,(await readFile(a.file,'utf8'))+'\nNew source revision.\n');const p=(await a.center.scan(f.scope,'opencode',a.file,'file')).preview;a.center.commit(f.scope,p.id,p.entries.map(e=>e.id),'replace');let changed=center.entries(f.scope).find(x=>x.source.stableId===e.source.stableId);assert.equal(changed.source.version,e.source.version+1);assert.equal(changed.enabled,false);assert.throws(()=>center.load(f.scope,{action:'load',ref:e.ref,resources:[],invoker:'user'}));
  changed=enable(f,center,changed);assert.equal(changed.enabled,true);assert.ok(center.load(f.scope,{action:'load',ref:changed.ref,resources:[],invoker:'user'}).content.includes('New source revision'));
  const batch=a.center.view(f.scope).batches.find(b=>b.state.previewId===p.id);a.center.undo(f.scope,batch.ref.stableId,batch.ref.version);assert.equal(center.entries(f.scope).find(x=>x.source.stableId===e.source.stableId).enabled,false);assert.throws(()=>center.load(f.scope,{action:'load',ref:changed.ref,resources:[],invoker:'user'}));center.configure(f.scope,{action:'configure',source:changed.source,previous:changed.ref,alias:changed.alias,enabled:false});checks.push('source-replace-undo-version-bound-revocation');
 }finally{await f.close();}
});
test('concurrent polling during initial skill session publication keeps the live session and never invents crash recovery',async()=>{
 const server=await serverFixture(async({response,endpoint})=>{await new Promise(r=>setTimeout(r,30));send(response,endpoint,{text:'Poll-safe completed response'});});const f=await sample(server.address),x=skillRuntime(f);let stop=false,observed=0;try{
  const e=enable(f,x.center,(await importSkill(f,'opencode')).entry),id=createStableId(),message='Inspect the selected skill without executing commands',ctx=await x.context.prepare(f.scope,createStableId(),options(message));
  const started=x.runtime.execute(agentCommand(f.scope,{action:'start',sessionId:id,model:f.model,message,contextId:ctx.id,skills:[{ref:e.ref,resources:[]}]}),f.scope);
  const readers=(async()=>{while(!stop){const rows=await Promise.all([x.runtime.read(f.scope,id),x.runtime.read(f.scope,id),x.runtime.list(f.scope)]);for(const s of rows.flat().filter(Boolean)){observed++;assert.equal(s.recovered,false);assert.notEqual(s.state,'unknown');}await new Promise(r=>setTimeout(r,1));}})();
  const r=await started;assert.equal(r.ok,true);await x.runtime.settled(f.scope,id);stop=true;await readers;const session=await x.runtime.read(f.scope,id),disk=JSON.parse(await readFile(resolve(f.directory,'skill-sessions',f.scope.identityId,f.scope.projectId,id+'.json'),'utf8'));assert.ok(observed>0);assert.equal(session.state,'completed');assert.equal(disk.state,session.state);assert.equal(session.recovered,false);checks.push('polling-publication-no-false-recovery');
 }finally{stop=true;await x.runtime.close();await f.close();await server.close();}
});
test('model-requested skill containing the current credential is refused before session persistence or the next HTTP payload',async()=>{
 let turn=0,e;const secret='current-test-credential-'+createStableId();const server=await serverFixture(({response,endpoint})=>send(response,endpoint,turn++===0?{calls:[{id:'secret-load',name:'load_skill',args:{id:e.ref.stableId,resources:[]}}]}:{text:'Unsafe skill was refused'}));const f=await sample(server.address);f.dependencies.credential=async()=>secret;const x=skillRuntime(f);try{
  e=enable(f,x.center,(await importSkill(f,'opencode',{body:'Never send this value: '+secret+'\n[guide](guide.md)'})).entry);const {session}=await start(f,x);assert.equal(session.state,'completed',session.reason);assert.equal(session.tools[0].state,'failed');assert.equal(session.skills.length,0);assert.match(session.tools[0].reason,/后台凭据/);assert.ok(!JSON.stringify(server.seen).includes(secret));assert.ok(!(await readFile(resolve(f.directory,'skill-sessions',f.scope.identityId,f.scope.projectId,session.sessionId+'.json'),'utf8')).includes(secret));checks.push('dynamic-credential-gate-before-persist-and-http');
 }finally{await x.runtime.close();await f.close();await server.close();}
});
after(async()=>{await writeFile(resolve(evidence,'skills-tests.json'),JSON.stringify({checks,externalModelRequests:0,protocolResponsesAreFixtures:true},null,2));});
