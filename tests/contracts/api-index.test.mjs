import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { apiFixture, backendSource, webSource, dartSource } from '../fixtures/api/project.mjs';
import { ApiIndex, apiCommand, safeUrl } from '../../packages/api-index/dist/index.js';
import { analyzeTypescript } from '../../packages/api-index/dist/typescript.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { root } from '../../tooling/process.mjs';
import { analyze } from '../../packages/project-adapters/dist/react/index.js';
import { StructureCenter, structureCommand } from '../../packages/structure-index/dist/index.js';
import { annotationFixture } from '../fixtures/annotations.mjs';
import { verifiedNativeBridge } from '../../packages/codegen-flutter/dist/bridge.js';
process.env.EVERYONECODE_FLUTTER_SDK ??= resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
const execute = promisify(execFile);
const post = v => v.entries.find(e => e.state === 'current' && e.definition.method === 'POST');

test('SQLite statement get is not an HTTP receiver; unknown and shadowed receivers still need review', () => {
  const content = "import Fastify from 'fastify'; import {DatabaseSync as SQLite} from 'node:sqlite'; const app=Fastify(); const db=new SQLite(':memory:'); app.get('/items',async()=>db.prepare('SELECT 1').get()); function shadow(db){db.prepare('SELECT 1').get();} unknown.prepare('SELECT 1').get(); client.get('/unknown');";
  const analysis = analyzeTypescript([{path:'server.mjs',content}]).get('server.mjs');
  assert.equal(analysis.routes.length, 1);
  assert.equal(analysis.routes[0].route, '/items');
  assert.equal(analysis.calls.length, 0);
  assert.equal(analysis.diagnostics.length, 3);
  assert.ok(analysis.diagnostics.every(d => d.includes('接收者不在支持')));
});
test('real TS/Dart AST and SQLite: one Fastify endpoint enumerates Web/mobile callers; external/dynamic/unsupported never merge', async () => {
  const f = await apiFixture(); try {
    let v = await f.call({action:'refresh',force:false}); assert.equal(v.entries.length,3); assert.equal(v.calls.length,6); assert.ok(v.calls.some(c=>c.state==='external')); assert.ok(v.calls.some(c=>c.state==='dynamic')); assert.ok(v.calls.some(c=>c.state==='unsupported')); assert.ok(!v.calls.some(c=>c.call.url==='/api/wrong'));
    v=await f.bind(f.origin); const p=post(v), callers=v.calls.filter(c=>c.candidates.includes(p.ref.stableId)); assert.deepEqual(callers.map(c=>c.call.platform).sort(),['mobile','web']); assert.ok(callers.every(c=>c.state==='matched')); assert.match(p.definition.request,/title/); assert.ok(p.definition.dependencies.some(d=>d.name==='store')); assert.match(v.entries.find(e=>e.definition.route==='/api/private').definition.auth,/钩子/);
    assert.ok(!JSON.stringify(f.store.scan(f.scope)).includes('never-store-query')); const again=await f.call({action:'refresh',force:false}); assert.equal(post(again).ref.stableId,p.ref.stableId); assert.equal(post(again).discoveredAt,p.discoveredAt); assert.equal(again.updated,0);
  } finally {f.store.close();}
});
test('incremental add/remove/restore preserves stable identity, independent manual metadata and immutable history', async()=>{
  const f=await apiFixture({dart:false});try{
    let v=await f.call({action:'refresh',force:false}), p=post(v); v=await f.call({action:'manual',id:p.ref.stableId,expectedVersion:p.ref.version,request:'真实请求补充',response:'响应补充',auth:'需用户权限',note:'人工备注',time:'2020-01-02T00:00:00.000Z',evidence:'项目接口登记表v1'});p=post(v);const discovered=p.discoveredAt;
    const changed=backendSource.replace(" app.post('/api/items'", " app.post('/api/new-items'");await writeFile(resolve(f.source,'server.mjs'),changed);assert.equal((await f.call({action:'read'})).stale,true);v=await f.call({action:'refresh',force:false});assert.ok(v.entries.some(e=>e.ref.stableId===p.ref.stableId&&e.state==='removed'));assert.equal(f.store.get(f.scope,{kind:'interface',stableId:p.ref.stableId}).archived,true); assert.equal(v.entries.find(e=>e.ref.stableId===p.ref.stableId).manual.note,'人工备注');
    await writeFile(resolve(f.source,'server.mjs'),backendSource);v=await f.call({action:'refresh',force:false});p=post(v);assert.equal(p.ref.stableId,post(await f.call({action:'read'})).ref.stableId);assert.equal(p.manual.note,'人工备注');assert.equal(p.discoveredAt,discovered);assert.equal(p.timeSource,'project_record');assert.equal(f.store.get(f.scope,{kind:'interface',stableId:p.ref.stableId}).archived,false);assert.ok(f.store.history(f.scope,{kind:'interface',stableId:p.ref.stableId}).length>=4);
  }finally{f.store.close();}
});
test('ambiguous services, plugins, shadowed names, fetch spread and unknown HTTP receivers remain incomplete',async()=>{
  const f=await apiFixture({dart:false});try{await writeFile(resolve(f.source,'other.mjs'),backendSource);await writeFile(resolve(f.source,'relative.ts'),"export const run=()=>fetch('/api/items',{method:'POST'}); const opt={method:'POST'}; fetch('/api/items',{...opt});");let v=await f.call({action:'refresh',force:false});assert.equal(v.calls.find(c=>c.call.url==='/api/items'&&c.call.method==='POST').state,'ambiguous');assert.ok(v.calls.some(c=>c.call.method==='UNKNOWN'&&c.state==='dynamic')); const analysis=analyzeTypescript([{path:'server.ts',content:"import Fastify from 'fastify'; const app=Fastify(); app.register(plugin); app.get('/x',async()=>1); function fake(app){app.post('/wrong',async()=>1)}"}]).get('server.ts');assert.equal(analysis.routes.length,1);assert.equal(analysis.routes[0].confidence,'pending');assert.ok(analysis.diagnostics.length);
  }finally{f.store.close();}
});
test('actual Fastify HTTP create, schema validation and permission failure supplement static index; query/header values never persist',async()=>{
  const f=await apiFixture({dart:false});let server;try{server=await f.listen();await writeFile(resolve(f.source,'Page.tsx'),webSource(server.origin));await f.call({action:'refresh',force:false});await f.bind(server.origin);
    for(const [method,path,body,status] of [['POST','/api/items',{title:'actual'},200],['POST','/api/items',{},400],['GET','/api/private',undefined,403]]){const r=await fetch(server.origin+path+'?secret=discard-this-value',{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,status);f.center.observe(f.scope,{id:createStableId(),method,url:server.origin+path+'?secret=discard-this-value',timestamp:new Date().toISOString(),status:r.status,contentType:r.headers.get('content-type'),authorization:'unknown',source:'manual'});}
    const rows=await(await fetch(server.origin+'/api/items')).json();assert.equal(rows.items[0].title,'actual');const v=await f.call({action:'read'});assert.ok(v.observations.every(o=>o.state==='matched'));assert.ok(v.observations.some(o=>o.observation.status===403));assert.ok(!JSON.stringify(f.store.scan(f.scope)).includes('discard-this-value'));
  }finally{await server?.app.close();f.store.close();}
});
test('real complete Git history finds semantic route introduction and refuses dirty HEAD; no file timestamp fallback',async()=>{
 const f=await apiFixture({dart:false});const git=args=>execute('git',args,{cwd:f.source,windowsHide:true});try{await git(['init']);await git(['config','user.name','EveryoneCode acceptance']);await git(['config','user.email','acceptance@example.invalid']);await writeFile(resolve(f.source,'server.mjs'),"import Fastify from 'fastify'; export const build=()=>Fastify();\n");await git(['add','.']);await git(['-c','core.autocrlf=false','commit','-m','before routes']);await writeFile(resolve(f.source,'server.mjs'),backendSource);await git(['add','server.mjs']);await git(['-c','core.autocrlf=false','commit','-m','add routes']);const expected=(await git(['rev-parse','HEAD'])).stdout.trim();await writeFile(resolve(f.source,'git.exe'),'invalid-project-executable-must-never-be-run');let v=await f.call({action:'refresh',force:false}),p=post(v);v=await f.call({action:'git-time',id:p.ref.stableId,expectedVersion:p.ref.version});p=post(v);assert.equal(p.timeSource,'git_introduction');assert.ok(p.timeEvidence.includes(expected));await writeFile(resolve(f.source,'server.mjs'),backendSource+'\n');v=await f.call({action:'refresh',force:false});p=post(v);const r=await f.center.execute(apiCommand(f.scope,{action:'git-time',id:p.ref.stableId,expectedVersion:p.ref.version}),f.scope);assert.equal(r.ok,false);assert.equal(post(await f.call({action:'read'})).timeSource,'git_introduction');
 }finally{f.store.close();}
});
test('scope, schema, CAS, stale locate, cancellation and linked secrets remain protected; SDK-free Dart uses a verified available analyzer',async()=>{
 const f=await apiFixture({dart:false});try{let v=await f.call({action:'refresh',force:false}),p=post(v);const bad=await f.center.execute(apiCommand({...f.scope,identityId:createStableId()},{action:'read'}),f.scope);assert.equal(bad.ok,false);assert.equal((await f.center.execute({...apiCommand(f.scope,{action:'read'}),payload:{action:'read',extra:true}},f.scope)).ok,false);
 const manual={action:'manual',id:p.ref.stableId,expectedVersion:p.ref.version,request:'',response:'',auth:'',note:'saved',time:'',evidence:''};await f.call(manual);assert.equal((await f.center.execute(apiCommand(f.scope,manual),f.scope)).ok,false);const located=await f.call({action:'locate',source:p.definition.source});assert.ok(located.located.excerpt.includes('post'));await writeFile(resolve(f.source,'server.mjs'),backendSource+'\n');assert.equal((await f.center.execute(apiCommand(f.scope,{action:'locate',source:p.definition.source}),f.scope)).ok,false);
 const scan=f.center.refresh(f.scope,true);f.center.cancel(f.scope);await assert.rejects(scan);assert.equal(post(await f.call({action:'read'})).manual.note,'saved');await writeFile(resolve(f.source,'mobile.dart'),dartSource(f.origin)); const native=await verifiedNativeBridge(),savedSdk=process.env.EVERYONECODE_FLUTTER_SDK,savedPath=process.env.PATH;delete process.env.EVERYONECODE_FLUTTER_SDK;process.env.PATH='';try{const result=await f.center.execute(apiCommand(f.scope,{action:'refresh',force:true}),f.scope);if(native){assert.equal(result.ok,true,JSON.stringify(result));assert.ok(result.value.calls.some(c=>c.call.platform==='mobile'&&c.call.source.path==='mobile.dart'));assert.equal(post(result.value).manual.note,'saved');}else{assert.equal(result.ok,false);assert.equal(result.error.code,'UNAVAILABLE');}}finally{if(savedSdk===undefined)delete process.env.EVERYONECODE_FLUTTER_SDK;else process.env.EVERYONECODE_FLUTTER_SDK=savedSdk;if(savedPath===undefined)delete process.env.PATH;else process.env.PATH=savedPath;}
 await mkdir(resolve(f.source,'secrets'));await writeFile(resolve(f.source,'secrets','skip.ts'),'password=do-not-read');await symlink(resolve(f.source,'secrets'),resolve(f.source,'linked'),'junction');const before=f.store.revision(f.scope);assert.equal((await f.center.execute(apiCommand(f.scope,{action:'refresh',force:true}),f.scope)).ok,false);assert.equal(f.store.revision(f.scope),before);
 }finally{f.store.close();}
});
test('Dart prefix shadowing and imported unknown client are never called reliable; disk index persists across full store reopen',async()=>{
 const f=await apiFixture();try{await writeFile(resolve(f.source,'shadow.dart'),"import 'package:http/http.dart' as http; void f(dynamic http){http.post(Uri.parse('http://127.0.0.1:31337/api/items'));} void g(dynamic client){client.get('/wrong');}");let v=await f.call({action:'refresh',force:false});assert.ok(!v.calls.some(c=>c.call.source.path==='shadow.dart'));assert.ok(v.diagnostics.some(d=>d.includes('shadow.dart'))); const id=post(v).ref.stableId;f.store.close();const reopened=new LocalStore(f.database);try{v=await new ApiIndex(reopened).view(f.scope);assert.equal(post(v).ref.stableId,id);}finally{reopened.close();}
 }finally{try{f.store.close();}catch{/* already closed */}}
 assert.equal(safeUrl('https://user:password@example.invalid/x'),'');assert.equal(safeUrl('/x?a=secret#fragment'),'/x');
});
test('cross-file local handler and service symbols bind without loading dependencies or executing source',()=>{
 const result=analyzeTypescript([{path:'server.ts',content:"import Fastify from 'fastify';import {handler} from './handler.js';const app=Fastify();app.post('/items',handler);"},{path:'handler.ts',content:"import {save} from './data.js';export function handler(){return save();}"},{path:'data.ts',content:"export function save(){throw new Error('must not execute');}"}]);const r=result.get('server.ts').routes[0];assert.ok(r.dependencies.some(d=>d.source.path==='data.ts'));assert.ok(r.dependencies.some(d=>d.source.path==='handler.ts'));
});
test('existing T025 interface seed identity and first-discovery time are retained; no second interface identity',async()=>{
 const f=await apiFixture({dart:false});try{const report=await analyze(f.source),seed=report.interfaces.find(i=>i.method==='POST');assert.ok(seed);f.store.save(f.scope,{expectedVersion:0,entity:{schemaVersion:1,ref:{...f.scope,kind:'document',stableId:createStableId(),version:1},name:'导入源码报告',documentType:'other',body:JSON.stringify({format:'everyonecode.source-import',report}),status:'draft'}});const v=await f.call({action:'refresh',force:false});assert.equal(post(v).ref.stableId,seed.id);assert.equal(post(v).discoveredAt,seed.discoveredAt);
 }finally{f.store.close();}
});
test('actual T032 source-bound element, page and feature propagate to the API caller graph',async()=>{
 const f=await annotationFixture(),structures=new StructureCenter(f.store),center=new ApiIndex(f.store);try{await writeFile(resolve(f.source,'package.json'),JSON.stringify({name:'graph',dependencies:{react:'19.3.0',fastify:'5.12.5'}}));const id=createStableId();await writeFile(resolve(f.source,'Page.tsx'),`import React from 'react';export function Page(){return <button data-ec-node="${id}" onClick={()=>fetch('/api/items',{method:'POST'})}>create</button>;}`);await writeFile(resolve(f.source,'server.mjs'),backendSource);await structures.refresh(f.scope);const bind=await structures.execute(structureCommand(f.scope,{action:'bind-source',page:f.page.ref,nodeId:id}),f.scope);assert.equal(bind.ok,true,JSON.stringify(bind));await f.call({action:'feature-page',feature:await f.targetFor('feature',f.feature.ref.stableId),page:await f.targetFor('page',f.page.ref.stableId),linked:true});await structures.refresh(f.scope);await center.refresh(f.scope);const v=await center.view(f.scope),caller=v.calls.find(c=>c.call.source.path==='Page.tsx');assert.ok(caller.objects.some(r=>r.kind==='element'&&r.stableId===id));assert.ok(caller.objects.some(r=>r.kind==='page'&&r.stableId===f.page.ref.stableId));assert.ok(caller.objects.some(r=>r.kind==='feature'&&r.stableId===f.feature.ref.stableId));
 }finally{f.store.close();}
});
test('network-path URLs retain external host, path-relative URLs require page base, and other protocols are unsupported',async()=>{
 const f=await apiFixture({dart:false});try{await writeFile(resolve(f.source,'relative.ts'),"fetch('//external.invalid/api/items'); fetch('api/items'); fetch('../api/items'); fetch('ftp://external.invalid/api/items'); fetch('/api/items');");await f.call({action:'refresh',force:false});const v=await f.bind(f.origin),calls=v.calls.filter(c=>c.call.source.path==='relative.ts');assert.equal(calls.find(c=>c.call.url==='//external.invalid/api/items').state,'external');assert.equal(calls.filter(c=>c.state==='dynamic').length,2);assert.equal(calls.find(c=>c.call.url.startsWith('ftp:')).state,'unsupported');assert.equal(calls.find(c=>c.call.url==='/api/items').state,'matched');assert.equal(safeUrl('//external.invalid/api/items?secret=discard'),'//external.invalid/api/items');assert.equal(safeUrl(String.raw`\\external.invalid\api\items`),'//external.invalid/api/items');assert.equal(safeUrl('http:api/items'),'');
 }finally{f.store.close();}
});
