import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {authoringFixture,original,added,web,mobile} from '../fixtures/api-authoring.mjs';
import {BackendNavigation} from '../../packages/navigation/dist/index.js';
import {StructureCenter} from '../../packages/structure-index/dist/index.js';
import {createStableId} from '../../packages/domain/dist/index.js';
process.env.EVERYONECODE_FLUTTER_SDK??=resolve('artifacts/tools/flutter-3.47.7/flutter');
const draft=async(f,v,checks=[])=>f.call({action:'draft',id:v.current.id,expectedVersion:v.current.version,checks});
const apply=async(f,v)=>f.call({action:'apply',id:v.current.id,expectedVersion:v.current.version});
test('route group ChangeSet calls actual Fastify/SQLite, updates categorization/index/structure, preserves static priority, and one undo',async()=>{
 const f=await authoringFixture();let business;try{await new StructureCenter(f.store).refresh(f.scope,false,true);const prepared=await f.prepare();let v=await f.accept(prepared.current,await f.output(prepared.current));assert.equal(v.current.state,'review',v.current.reason);v=await draft(f,v);assert.equal(v.changes.phase,'draft');assert(v.changes.items.some(i=>i.after.includes('everyonecode.structure')));const all=v.changes.selected;await assert.rejects(f.changes.apply(f.scope,v.current.changeId,[all[0]],false),/依赖/);v=await apply(f,v);assert.equal(v.changes.phase,'applied');assert.equal(v.api.stale,false);const entry=v.api.entries.find(e=>e.state==='current'&&e.definition.method==='POST');assert(entry);const nav=await new BackendNavigation(f.store).view(f.scope);assert.equal(nav.categories.find(c=>c.interfaceId===entry.ref.stableId).features[0].name,'事项管理');business=await f.listen();const denied=await fetch(business.origin+'/api/items',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'真实事项'})});assert.equal(denied.status,403);const response=await fetch(business.origin+'/api/items',{method:'POST',headers:{'content-type':'application/json','x-test-user':'acceptance'},body:JSON.stringify({title:'真实事项'})});assert.equal(response.status,201);const row=await response.json();assert.equal(business.db.prepare('SELECT title FROM items WHERE id=?').get(row.id).title,'真实事项');assert.deepEqual(await(await fetch(business.origin+'/api/items/summary')).json(),{count:1});assert.equal((await(await fetch(business.origin+'/api/items/'+row.id)).json()).title,'真实事项');await business.close();business=undefined;v=await f.call({action:'undo',id:v.current.id,expectedVersion:v.current.version});assert.equal(v.changes.phase,'recovered');assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),original);
 }finally{await business?.close();await f.close();}
});
test('client generation binds actual Web and Android/iOS Dart calls; scoped resources and unknown rules are rejected',async()=>{
 const f=await authoringFixture();try{await writeFile(resolve(f.source,'server.mjs'),added);await f.apis.refresh(f.scope);let p=await f.prepare({operation:'client',targets:['web','android','ios'],files:['server.mjs','App.tsx','submit.dart']});let o=await f.output(p.current,{content:added,extra:[{path:'App.tsx',operation:'create',content:web},{path:'submit.dart',operation:'create',content:mobile}],bindings:[{target:'web',path:'App.tsx'},{target:'android',path:'submit.dart'},{target:'ios',path:'submit.dart'}]});let v=await f.accept(p.current,o);assert.equal(v.current.state,'review',v.current.reason);v=await draft(f,v);v=await apply(f,v);assert.equal(v.changes.phase,'applied');assert(v.api.calls.some(c=>c.call.platform==='mobile'&&c.candidates.length));assert(v.api.calls.some(c=>c.call.platform==='web'&&c.candidates.length));await f.call({action:'undo',id:v.current.id,expectedVersion:v.current.version});
 p=await f.prepare({rules:''});assert.equal(p.current.state,'waiting_input');await assert.rejects(f.call({action:'generate',id:p.current.id,expectedVersion:p.current.version}),/新冻结/);
 p=await f.prepare();o=await f.output(p.current,{extra:[{path:'../outside.ts',operation:'create',content:'export const bad=1'}]});v=await f.accept(p.current,o);assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/Expected project-relative patch path/);
 }finally{await f.close();}
});
test('deletion refuses unhandled callers and unchanged callers even with claimed migration; synchronized call removal passes and is reversible',async()=>{
 const f=await authoringFixture();try{await writeFile(resolve(f.source,'server.mjs'),added);await writeFile(resolve(f.source,'App.tsx'),web);await f.apis.refresh(f.scope);let p=await f.prepare({operation:'delete',files:['server.mjs','App.tsx']});let v=await f.accept(p.current,await f.output(p.current,{content:original}));assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/依赖未逐项/);const dep=p.current.dependencies[0];assert(dep);p=await f.prepare({operation:'delete',files:['server.mjs','App.tsx'],resolutions:[{dependency:dep.key,strategy:'remove',detail:'同步移除创建事项调用，其他功能保留'}]});v=await f.accept(p.current,await f.output(p.current,{content:original}));assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/仍在使用|仍存在/);
 p=await f.prepare({operation:'delete',files:['server.mjs','App.tsx'],resolutions:[{dependency:dep.key,strategy:'remove',detail:'同步删除客户端调用，显示功能已移除'}]});v=await f.accept(p.current,await f.output(p.current,{content:original,extra:[{path:'App.tsx',operation:'update',baseHash:p.current.files.find(f=>f.path==='App.tsx').hash,content:"export default function App(){return <p>创建功能已移除</p>}"}]}));assert.equal(v.current.state,'review',v.current.reason);v=await apply(f,await draft(f,v));assert(v.api.entries.some(e=>e.definition.method==='POST'&&e.state==='removed'));await f.call({action:'undo',id:v.current.id,expectedVersion:v.current.version});assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),added);
 }finally{await f.close();}
});
test('source anchor ordering, duplicate parameter routes and stale whole-project baselines cannot overwrite changes',async()=>{
 const f=await authoringFixture();try{let p=await f.prepare();const reordered=added.replace(" app.get('/api/health',async()=>({ok:true}));\n",'').replace(' return {app,db};'," app.get('/api/health',async()=>({ok:true}));\n return {app,db};");let v=await f.accept(p.current,await f.output(p.current,{content:reordered}));assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/注册顺序/);
 p=await f.prepare({method:'GET',route:'/api/items/:other'});v=await f.accept(p.current,await f.output(p.current,{content:original.replace(' return {app,db};'," app.get('/api/items/:other',async()=>({ok:true}));\n return {app,db};")}));assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/抢占/);
 p=await f.prepare();v=await f.accept(p.current,await f.output(p.current));v=await draft(f,v);await writeFile(resolve(f.source,'user-new.ts'),'export const userChange=1;');await assert.rejects(apply(f,v),/完整源码基线变化/);assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),original);assert.equal(await readFile(resolve(f.source,'user-new.ts'),'utf8'),'export const userChange=1;');
 }finally{await f.close();}
});
test('real controlled validation failure rolls back code/materials; restart preserves receipts and scope rejects forged remote output',async()=>{
 const f=await authoringFixture();try{let p=await f.prepare();let v=await f.accept(p.current,await f.output(p.current));v=await draft(f,v,[{name:'实际失败验证',tool:'node',argv:['-e','process.exit(7)'],timeoutMs:10000}]);await assert.rejects(apply(f,v),/验证未通过/);assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),original);v=await f.call({action:'read',id:v.current.id});assert.equal(v.changes.phase,'recovered');const second=new (f.center.constructor)(f.changes,f.contexts,f.center.directory,f.apis);const read=await second.view(f.scope,v.current.id);assert.equal(read.current.originalRaw,v.current.originalRaw);const fake=await f.center.execute({...authoringCommandFor(f),payload:{action:'receive',id:v.current.id,state:'completed',raw:'{}',reason:'forged'}},f.scope);assert.equal(fake.ok,false);const foreign=await second.execute({...authoringCommandFor(f),identityId:createStableId()},f.scope);assert.equal(foreign.ok,false);
 }finally{await f.close();}
});
function authoringCommandFor(f){return{protocolVersion:{major:1,minor:0},name:'authoring.execute',commandId:createStableId(),correlation:{requestId:createStableId()},...f.scope,issuedAt:new Date().toISOString(),payload:{action:'read'}};}
test('extend preserves interface identity and routes, records type/auth/data impact, and cancels a real running validation',async()=>{
 const f=await authoringFixture();try{await writeFile(resolve(f.source,'server.mjs'),added);await f.apis.refresh(f.scope);let p=await f.prepare({operation:'extend'});const originalId=p.current.intent.anchorId;let v=await f.accept(p.current,await f.output(p.current,{content:added.replace("return reply.code(201).send({id:Number(row.lastInsertRowid),title});","return reply.code(201).send({id:Number(row.lastInsertRowid),title,status:'open'});")}));assert.equal(v.current.state,'review',v.current.reason);v=await draft(f,v,[{name:'可取消真实验证',tool:'node',argv:['-e','console.log("T048 validation ready");setTimeout(()=>{},30000)'],timeoutMs:60000}]);const applying=assert.rejects(apply(f,v),/取消|验证未通过/);
 // Runtime records running before process launch. Wait for output from the actual
 // target so this test cancels an executing validator, rather than launch intent.
 const ready=()=>f.runner.list(f.scope).find(j=>j.state==='running'&&f.runner.events(f.scope,j.spec.jobId).some(e=>e.kind==='log'&&e.payload.text?.includes('T048 validation ready')));
 for(let i=0;i<500&&!ready();i++)await new Promise(r=>setTimeout(r,20));assert(ready(),'the real validation target must report readiness');const running=await f.call({action:'read',id:v.current.id});await f.call({action:'cancel',id:v.current.id,expectedVersion:running.current.version});await applying;const recovered=await f.call({action:'read',id:v.current.id});assert.equal(recovered.changes.phase,'recovered');assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),added);assert.equal(recovered.api.entries.find(e=>e.definition.method==='POST'&&e.state==='current').ref.stableId,originalId);
 }finally{await f.close();}
});
test('a newly added dependency, moved caller or changed material cannot evade frozen deletion validation',async()=>{
 const f=await authoringFixture();try{await writeFile(resolve(f.source,'server.mjs'),added);await writeFile(resolve(f.source,'App.tsx'),web);await f.apis.refresh(f.scope);let p=await f.prepare({operation:'delete',files:['server.mjs','App.tsx','Moved.tsx']});const dep=p.current.dependencies[0];p=await f.prepare({operation:'delete',files:['server.mjs','App.tsx','Moved.tsx'],resolutions:[{dependency:dep.key,strategy:'migrate',detail:'迁移到新文件'}]});let v=await f.accept(p.current,await f.output(p.current,{content:original,extra:[{path:'App.tsx',operation:'delete',baseHash:p.current.files.find(f=>f.path==='App.tsx').hash},{path:'Moved.tsx',operation:'create',content:web}]}));assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/仍存在/);
 p=await f.prepare({operation:'extend'});v=await f.accept(p.current,await f.output(p.current,{content:added.replace('minLength:2','minLength:3')}));assert.equal(v.current.state,'review',v.current.reason);v=await draft(f,v);f.store.save(f.scope,{entity:{schemaVersion:1,ref:{...f.scope,kind:'document',stableId:createStableId(),version:1},name:'用户新增约束',documentType:'other',status:'draft',body:'不能忽略'},expectedVersion:0});await assert.rejects(apply(f,v),/新增或移除/);assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),added);
 }finally{await f.close();}
});
test('conditional or delayed registration is explicitly unsupported instead of pretending the route is callable',async()=>{
 const f=await authoringFixture();try{
  await writeFile(resolve(f.source,'server.mjs'),original.replace(" app.get('/api/health',async()=>({ok:true}));"," if(false){app.get('/api/health',async()=>({ok:true}));}"));await f.apis.refresh(f.scope);await assert.rejects(f.prepare(),/条件、循环/);
  await writeFile(resolve(f.source,'server.mjs'),original.replace(" app.get('/api/health',async()=>({ok:true}));"," function later(){app.get('/api/health',async()=>({ok:true}));}"));await f.apis.refresh(f.scope);await assert.rejects(f.prepare(),/延迟执行/);
 }finally{await f.close();}
});
test('parameter route deletion rejects a moved caller with a different concrete parameter value',async()=>{
 const f=await authoringFixture();try{
  const caller=id=>`export async function load(){return fetch('http://127.0.0.1:43148/api/items/${id}');}`;
  await writeFile(resolve(f.source,'Caller.tsx'),caller(42));await f.apis.refresh(f.scope);
  const anchor=(await f.apis.view(f.scope)).entries.find(e=>e.definition.route==='/api/items/:id');
  const options={operation:'delete',anchorId:anchor.ref.stableId,method:'GET',route:'/api/items/:id',files:['server.mjs','Caller.tsx','Moved.tsx']};
  let p=await f.prepare(options);const dep=p.current.dependencies.find(d=>d.key.startsWith('call:'));assert(dep);
  p=await f.prepare({...options,resolutions:[{dependency:dep.key,strategy:'migrate',detail:'迁移到新的组件文件'}]});
  const content=original.replace(" app.get('/api/items/:id',async request=>db.prepare('SELECT * FROM items WHERE id=?').get(request.params.id)??{missing:true});\n",'');
  const v=await f.accept(p.current,await f.output(p.current,{content,extra:[{path:'Caller.tsx',operation:'delete',baseHash:p.current.files.find(f=>f.path==='Caller.tsx').hash},{path:'Moved.tsx',operation:'create',content:caller(43)}]}));
  assert.equal(v.current.state,'invalid');assert.match(v.current.reason,/仍存在/);await assert.rejects(draft(f,v),/合法输出/);
  assert.equal(await readFile(resolve(f.source,'server.mjs'),'utf8'),original);
 }finally{await f.close();}
});
test('a concrete URL binds to an existing parameterized interface when generating a Web element',async()=>{
 const f=await authoringFixture();try{
  const anchor=(await f.apis.view(f.scope)).entries.find(e=>e.definition.route==='/api/items/:id');
  const p=await f.prepare({operation:'client',anchorId:anchor.ref.stableId,method:'GET',route:'/api/items/:id',targets:['web'],files:['server.mjs','Detail.tsx']});
  const v=await f.accept(p.current,await f.output(p.current,{content:original,extra:[{path:'Detail.tsx',operation:'create',content:"export default function Detail(){return <button onClick={()=>fetch('http://127.0.0.1:43148/api/items/42')}>读取事项</button>}"}],bindings:[{target:'web',path:'Detail.tsx'}]}));
  assert.equal(v.current.state,'review',v.current.reason);
 }finally{await f.close();}
});
