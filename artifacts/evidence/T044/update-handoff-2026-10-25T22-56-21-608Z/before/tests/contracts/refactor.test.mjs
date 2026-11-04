import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile,writeFile,symlink,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import {execFile} from 'node:child_process';
import ts from 'typescript';
import {refactorFixture,tsSource,hash} from '../fixtures/refactor.mjs';
import {tsRename,tsSymbols,applyEdits,refactorCommand} from '../../packages/refactor/dist/index.js';
import {sdk} from '../../packages/codegen-flutter/dist/bridge.js';
import {createStableId} from '../../packages/domain/dist/index.js';
import {root} from '../../tooling/process.mjs';
const execute=promisify(execFile);process.env.EVERYONECODE_FLUTTER_SDK??=resolve(root,'artifacts/tools/flutter-3.47.7/flutter');
test('TS language service follows overloads/import alias; unrelated names, strings and comments retain exact bytes',()=>{
  const files=[{path:'logic.ts',content:tsSource},{path:'use.ts',content:"import {submit as alias} from './logic.js';\nexport const result=alias(2); // submit must remain\n"}],symbol=tsSymbols(files).find(s=>s.name==='submit'),r=tsRename(files,symbol,'saveItem');assert.equal(r.diagnostics.some(d=>d.blocking),false,JSON.stringify(r));assert(r.diagnostics.some(d=>/重载/.test(d.message)));const after=applyEdits(files,r.edits);assert.match(after[0].content,/function saveItem/);assert.match(after[0].content,/const submit=7/);assert.match(after[0].content,/label='submit'/);assert.match(after[1].content,/saveItem as alias/);assert.match(after[1].content,/result=alias\(2\)/);assert.match(after[1].content,/submit must remain/);
});
test('TS shorthand preserves property semantics, aliases and dynamic access are explicit; capture and keyword blocked',()=>{
  const files=[{path:'a.ts',content:'const value=2; export const result={value}; const dyn:any={}; dyn.value; dyn["value"];'}],s=tsSymbols(files).find(s=>s.name==='value'),r=tsRename(files,s,'amount'),after=applyEdits(files,r.edits)[0].content;assert.match(after,/value: amount/);assert.match(after,/dyn.value/);assert(r.diagnostics.some(d=>/动态/.test(d.message)));assert(tsRename(files,s,'result').diagnostics.some(d=>d.blocking));assert(tsRename(files,s,'class').diagnostics.some(d=>d.blocking));
});
test('real element association stages one recoverable ChangeSet; compile/runtime behaviour and undo preserve other business',async()=>{
 const f=await refactorFixture();try{let v=await f.call({action:'scan'});const s=v.symbols.find(s=>s.name==='onSubmit');v=await f.call({action:'plan',symbol:s,newName:'saveAction',object:f.element.ref});assert.equal(v.plan.object.stableId,f.element.ref.stableId);assert.equal(v.plan.edits.length,2);v=await f.call({action:'stage',id:v.plan.id,reviewedPending:true});const id=v.plan.changeId,cv=f.changes.view(f.scope,id);await f.changes.apply(f.scope,id,cv.selected);assert.match(await readFile(resolve(f.source,'Page.tsx'),'utf8'),/onClick=\{saveAction\}/);assert.equal(await readFile(resolve(f.source,'logic.ts'),'utf8'),tsSource);
 const logic=ts.transpileModule(tsSource,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;await writeFile(resolve(f.source,'logic.mjs'),logic);const live=await import('file:///'+resolve(f.source,'logic.mjs').replaceAll('\\','/'));assert.equal(live.submit(2),3);assert.equal(live.unrelated(),7);await f.changes.undo(f.scope,id);assert.match(await readFile(resolve(f.source,'Page.tsx'),'utf8'),/onClick=\{onSubmit\}/);
 }finally{await f.close();}
});
test('saved plans reject changed and newly added source after staging, retain user bytes; duplicate stage is idempotent',async()=>{
 const f=await refactorFixture();try{let v=await f.call({action:'scan'});v=await f.call({action:'plan',symbol:v.symbols.find(s=>s.name==='onSubmit'),newName:'saveAction'});const planId=v.plan.id;v=await f.call({action:'stage',id:planId,reviewedPending:true});const id=v.plan.changeId;assert.equal((await f.call({action:'stage',id:planId,reviewedPending:true})).plan.changeId,id);await writeFile(resolve(f.source,'new.ts'),"import {onSubmit} from './Page.js'; onSubmit();");await assert.rejects(f.changes.apply(f.scope,id,f.changes.view(f.scope,id).selected),/语义引用基线变化/);assert.match(await readFile(resolve(f.source,'Page.tsx'),'utf8'),/onClick=\{onSubmit\}/);assert.equal((await f.call({action:'read'})).stale,true);await f.center.autoRefresh();assert.equal((await f.call({action:'read'})).stale,false);await assert.rejects(f.call({action:'stage',id:planId,reviewedPending:true}).then(()=>f.changes.apply(f.scope,id,f.changes.view(f.scope,id).selected)),/基线|状态/);
 }finally{await f.close();}
});
test('same scope/version and element AST association are enforced; dynamic pending requires explicit review',async()=>{
 const f=await refactorFixture();try{let v=await f.call({action:'scan'});await assert.rejects(f.call({action:'plan',symbol:v.symbols.find(s=>s.name==='unrelated'),newName:'unrelatedNew',object:f.element.ref}),/语义引用/);v=await f.call({action:'plan',symbol:v.symbols.find(s=>s.name==='submit'),newName:'saveItem'});assert(v.plan.diagnostics.some(d=>!d.blocking));await assert.rejects(f.call({action:'stage',id:v.plan.id,reviewedPending:false}),/核对/);assert.equal((await f.center.execute(refactorCommand({...f.scope,identityId:createStableId()},{action:'read'}),f.scope)).ok,false);const old=v.symbols.find(s=>s.name==='onSubmit');await writeFile(resolve(f.source,'Page.tsx'),'// user edit\n'+await readFile(resolve(f.source,'Page.tsx'),'utf8'));await assert.rejects(f.call({action:'plan',symbol:old,newName:'otherName'}),/变化/);
 }finally{await f.close();}
});
test('Dart real analysis server resolves cross-file references and class element; actual compile/run after rename',async()=>{
 const f=await refactorFixture({dart:true});try{let v=await f.call({action:'scan'});const s=v.symbols.find(s=>s.path==='lib/service.dart'&&s.name==='submit');assert(s,'Dart outline missing declaration');v=await f.call({action:'plan',symbol:s,newName:'saveItem',object:f.element.ref});assert.equal(v.plan.diagnostics.some(d=>d.blocking),false,JSON.stringify(v.plan));assert(v.plan.edits.some(e=>e.path==='lib/page.dart'));v=await f.call({action:'stage',id:v.plan.id,reviewedPending:true});const id=v.plan.changeId;await f.changes.apply(f.scope,id,f.changes.view(f.scope,id).selected);const after=await readFile(resolve(f.source,'lib/service.dart'),'utf8');assert.match(after,/int saveItem/);assert.match(after,/int submit = 7/);assert.match(after,/label = 'submit'/);const {dart}=await sdk(),env={...process.env,TEMP:resolve(f.source,'lib'),TMP:resolve(f.source,'lib')};const analyze=await execute(dart,['analyze','lib'],{cwd:f.source,env,timeout:60000,windowsHide:true});assert.match(analyze.stdout,/No issues found/);await execute(dart,['compile','exe','lib/page.dart','-o',resolve(f.directory,'renamed.exe')],{cwd:f.source,env,timeout:60000,windowsHide:true});const live=await execute(resolve(f.directory,'renamed.exe'),[],{cwd:f.source,timeout:10000,windowsHide:true});assert.equal(live.stdout.trim().replaceAll('\r',''),'3\n7\nsubmit');await f.changes.undo(f.scope,id);assert.equal(hash(await readFile(resolve(f.source,'lib/service.dart'))),s.hash);
 }finally{await f.close();}
});
test('missing Dart SDK and cancellation are failures without partial index or source changes; links rejected',async()=>{
 const f=await refactorFixture({dart:true});try{const before=process.env.EVERYONECODE_FLUTTER_SDK,path=process.env.PATH;try{delete process.env.EVERYONECODE_FLUTTER_SDK;process.env.PATH='';await assert.rejects(f.call({action:'scan'}),/SDK 未找到/);}finally{process.env.EVERYONECODE_FLUTTER_SDK=before;process.env.PATH=path;}assert.equal((await f.call({action:'read'})).symbols.length,0);const scan=f.center.refresh(f.scope);f.center.cancel(f.scope);await assert.rejects(scan);assert.equal((await f.call({action:'read'})).symbols.length,0);const outside=resolve(f.directory,'outside');await mkdir(outside);await symlink(outside,resolve(f.source,'linked'),'junction');await assert.rejects(f.call({action:'scan'}),/链接/);
 }finally{await f.close();}
});
test('foreground plan waits for cancellation of background refresh instead of racing its source lease',async()=>{
 const f=await refactorFixture();try{const v=await f.call({action:'scan'}),symbol=v.symbols.find(s=>s.name==='onSubmit');const background=f.center.autoRefresh();await f.center.plan(f.scope,symbol,'saveAction');await background;const result=await f.call({action:'read'});assert.equal(result.plan.newName,'saveAction');assert.equal(result.busy,false);}finally{await f.close();}
});
