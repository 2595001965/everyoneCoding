import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {_electron} from 'playwright';
import {createHash} from 'node:crypto';
import {LocalStore} from '../../../packages/storage/dist/index.js';
import {root as workspaceRoot} from '../../../tooling/process.mjs';
import {consistencyCommand} from '../../../packages/consistency/dist/protocol.js';
const root=resolve(import.meta.dirname,'../../..'),verification=JSON.parse(await readFile(resolve(import.meta.dirname,'latest-verification.json'),'utf8'));assert.equal(verification.localResult,'passed');
assert.equal(root,workspaceRoot);
const dir=resolve(root,verification.path,'../consistency-ui'),result=JSON.parse(await readFile(resolve(dir,'result.json'),'utf8')),out=resolve(import.meta.dirname,'visual-qa');await mkdir(out,{recursive:true});
for(const f of verification.frozen)if(f.path!=='docs/coding/tasks.json')assert.equal(createHash('sha256').update(await readFile(resolve(root,f.path))).digest('hex'),f.hash);
const store=new LocalStore(resolve(result.directory,'storage/everyonecode.sqlite')),identity=store.identities().find(i=>i.name==='语义改名验收'),scope={identityId:identity.id,projectId:store.projects(identity.id)[0].ref.stableId};store.close();
const env={...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:result.directory};delete env.ELECTRON_RUN_AS_NODE;let app;
try{app=await _electron.launch({args:['apps/desktop'],cwd:root,env});const page=await app.firstWindow();page.setDefaultTimeout(30000);await page.getByRole('status').filter({hasText:'工作台已读取'}).waitFor();const current=(await page.evaluate(()=>window.everyonecode.storage())).scope;
 if(current.projectId!==scope.projectId){const c={...consistencyCommand(current,{action:'read'}),name:'storage.execute',payload:{action:'select-scope',scope}};assert.equal((await page.evaluate(c=>window.everyonecode.storage(c),c)).ok,true);await page.getByRole('button',{name:'重新读取工作台',exact:true}).click();await page.getByRole('status').filter({hasText:'已重新读取工作台'}).waitFor();}
 const tab=page.getByRole('tab',{name:'代码语义改名',exact:true});if(await tab.count())await tab.click();else await page.getByLabel('打开工作台标签',{exact:true}).selectOption('代码语义改名');const panel=page.getByRole('region',{name:'全局统一改名',exact:true});await panel.getByRole('button',{name:'读取全局改名记录',exact:true}).click();
 const id=result.checks.find(c=>c.id).id,raw=await page.evaluate(c=>window.everyonecode.consistency(c),consistencyCommand(scope,{action:'read',id}));assert.equal(raw.ok,true,JSON.stringify(raw));await panel.getByRole('button',{name:new RegExp('全局改名 · '+raw.value.audit.id)}).click();const review=panel.getByRole('region',{name:'统一改名审核',exact:true});await review.getByRole('heading').waitFor();await review.getByRole('heading').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'actual-review-count-and-omissions.png')});const text=await review.innerText();assert(text.includes('未同步/待核对 '+raw.value.audit.issues.length+' 项'));assert(raw.value.audit.issues.some(i=>i.kind==='attachment'));
 await writeFile(resolve(out,'receipt.json'),JSON.stringify({recordedAt:new Date().toISOString(),frozenVerification:verification.path,sourceUnchangedFromPassedRun:true,changeId:id,auditId:raw.value.audit.id,reliable:raw.value.audit.reliable,unresolved:raw.value.audit.issues.length,phase:raw.value.change.phase,displayedReview:text},null,2));console.log(JSON.stringify({out,unresolved:raw.value.audit.issues.length,phase:raw.value.change.phase}));
}finally{await app?.close();}
