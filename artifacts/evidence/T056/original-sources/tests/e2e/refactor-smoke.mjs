import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer,build,preview} from 'vite';
import {chromium,_electron} from 'playwright';
import {refactorFixture,hash} from '../fixtures/refactor.mjs';
import {previewProject} from '../fixtures/preview-project.mjs';
import {refactorCommand} from '../../packages/refactor/dist/protocol.js';
import {root} from '../../tooling/process.mjs';
const evidence=resolve(process.env.EVERYONECODE_EVIDENCE_DIR??'artifacts/evidence/T046/ui-attempt-1');await mkdir(evidence,{recursive:true});
const f=await refactorFixture(),checks=[],scope=f.scope;let app,page,browser,server,production,fixtureClosed=false;
const panel=()=>page.getByRole('region',{name:'代码语义改名',exact:true});
async function waitFor(fn,message){for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error(message);}
async function call(payload){const r=await page.evaluate(c=>window.everyonecode.refactor(c),refactorCommand(scope,payload));assert.equal(r.ok,true,JSON.stringify(r));return r.value;}
async function openTab(name){const tab=page.getByRole('tab',{name,exact:true});if(await tab.count())await tab.click();else await page.getByLabel('打开工作台标签',{exact:true}).selectOption(name);}
async function capture(name){if(name==='semantic-plan.png')await panel().getByRole('heading',{name:'submitAction → saveAction',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:resolve(evidence,name),fullPage:false});}
async function launch(){
 const env={...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:f.directory};delete env.ELECTRON_RUN_AS_NODE;
 app=await _electron.launch({args:['apps/desktop'],cwd:root,env});
 app.process().stderr.on('data',chunk=>{void appendFile(resolve(evidence,'electron.log'),String(chunk).replace(/(ws:\/\/127\.0\.0\.1:\d+)\/\S+/g,'$1/[REDACTED]'));});
 page=await app.firstWindow();page.setDefaultTimeout(30000);await page.getByRole('status').filter({hasText:'工作台已读取'}).waitFor();
 const current=(await page.evaluate(()=>window.everyonecode.storage())).scope;
 if(current.projectId!==scope.projectId){
  const c={...refactorCommand(current,{action:'read'}),name:'storage.execute',payload:{action:'select-scope',scope}};
  assert.equal((await page.evaluate(c=>window.everyonecode.storage(c),c)).ok,true);
  await page.getByRole('button',{name:'重新读取工作台',exact:true}).click();await page.getByRole('status').filter({hasText:'已重新读取工作台'}).waitFor();
 }
 await page.getByLabel('任务终端区域',{exact:true}).uncheck();await page.getByLabel('属性与上下文',{exact:true}).uncheck();await openTab('代码语义改名');
 await call({action:'read'});await panel().getByRole('button',{name:'读取语义索引与计划',exact:true}).click();await waitFor(()=>panel().getByRole('button',{name:'扫描代码符号',exact:true}).isEnabled(),'refactor read did not finish');
}
try{
 await previewProject(f.source,'http://127.0.0.1:1');
 const source=`import React,{useState} from 'react';
export function App(){const [value,setValue]=useState(0);
 function submitAction(){setValue(value+1);}
 return <main><h1>真实语义改名行为</h1><button data-ec-node="${f.element.ref.stableId}" onClick={submitAction}>submit</button><output aria-label="实际计数">{value}</output></main>;
}
`;
 await writeFile(resolve(f.source,'src/App.tsx'),source);const element={...f.element,ref:{...f.element.ref,version:2},source:{...f.element.source,path:'src/App.tsx',revision:hash(source),anchor:`src/App.tsx:App:${f.element.ref.stableId}:button`}};f.store.saveBatch(scope,[{entity:element,expectedVersion:1}]);await f.close();fixtureClosed=true;
 server=await createServer({root:f.source,configFile:false,server:{host:'127.0.0.1',port:0}});await server.listen();const address=server.resolvedUrls.local[0];browser=await chromium.launch({channel:'msedge',headless:true});const live=await browser.newPage();await live.goto(address);await live.getByRole('button',{name:'submit',exact:true}).click();await assert.doesNotReject(()=>live.getByLabel('实际计数').filter({hasText:'1'}).waitFor());
 await launch();await panel().getByRole('button',{name:'扫描代码符号',exact:true}).click();await panel().getByRole('status').filter({hasText:'语义扫描完成'}).waitFor();await panel().getByLabel('改名关联对象',{exact:true}).selectOption(element.ref.stableId);const v=await call({action:'read'}),symbol=v.symbols.find(s=>s.name==='submitAction');await panel().getByLabel('改名代码声明',{exact:true}).selectOption(symbol.id);await panel().getByLabel('新代码名称',{exact:true}).fill('saveAction');await panel().getByRole('button',{name:'生成语义改名计划',exact:true}).click();await panel().getByRole('heading',{name:'submitAction → saveAction',exact:true}).waitFor();await capture('semantic-plan.png');const planned=(await call({action:'read'})).plan;assert.equal(planned.edits.length,2);assert.equal(planned.diagnostics.some(d=>d.blocking),false,JSON.stringify(planned));if(planned.diagnostics.some(d=>!d.blocking)){assert.equal(await panel().getByRole('button',{name:'保存为可恢复变更集',exact:true}).isEnabled(),false);await panel().getByLabel('已核对动态引用与别名',{exact:true}).check();}await panel().getByRole('button',{name:'保存为可恢复变更集',exact:true}).click();await panel().getByRole('status').filter({hasText:'已保存变更集'}).waitFor();const saved=await call({action:'read'});await writeFile(resolve(evidence,'plan.json'),JSON.stringify(saved.plan,null,2));checks.push({name:'actual-renderer-object-ast-selection-reference-diff-stage',result:'passed'});
 await openTab('变更集');const changes=page.getByRole('region',{name:'变更集中心',exact:true});await changes.getByRole('button',{name:'读取变更集',exact:true}).click();await changes.getByRole('button',{name:new RegExp('语义改名 · '+saved.plan.id)}).click();await changes.getByRole('button',{name:'应用所选修改',exact:true}).click();await waitFor(async()=>/saveAction/.test(await readFile(resolve(f.source,'src/App.tsx'),'utf8')),'rename did not apply');
 await server.close();server=undefined;const outDir=resolve(f.source,'.everyonecode/rename-production');assert(outDir.startsWith(f.source+'\\'));
 await build({root:f.source,configFile:false,build:{outDir,emptyOutDir:true}});production=await preview({root:f.source,configFile:false,build:{outDir},preview:{host:'127.0.0.1',port:0}});
 await live.goto(production.resolvedUrls.local[0]);await live.getByRole('button',{name:'submit',exact:true}).click();await live.getByLabel('实际计数').filter({hasText:'1'}).waitFor();await live.screenshot({path:resolve(evidence,'real-react-after-rename.png')});await capture('changeset-applied.png');checks.push({name:'actual-changeset-ui-apply-production-build-and-real-react-button-after-rename',result:'passed'});
 await changes.getByRole('button',{name:'撤销本次变更',exact:true}).click();await waitFor(async()=>/onClick=\{submitAction\}/.test(await readFile(resolve(f.source,'src/App.tsx'),'utf8')),'undo did not restore');checks.push({name:'actual-ui-undo-original-source',result:'passed'});
 await openTab('代码语义改名');await panel().getByRole('button',{name:'扫描代码符号',exact:true}).click();await waitFor(()=>panel().getByRole('button',{name:'扫描代码符号',exact:true}).isEnabled(),'rescan');const scanned=await call({action:'read'}),same=scanned.symbols.find(s=>s.name==='submitAction');await panel().getByLabel('改名关联对象',{exact:true}).selectOption('');await panel().getByLabel('改名代码声明',{exact:true}).selectOption(same.id);await panel().getByLabel('新代码名称',{exact:true}).fill('setValue');await panel().getByRole('button',{name:'生成语义改名计划',exact:true}).click();await panel().getByText(/阻塞冲突：新符号已在项目声明/).waitFor();assert.equal(await panel().getByRole('button',{name:'保存为可恢复变更集',exact:true}).isEnabled(),false);await capture('capture-conflict.png');await panel().getByRole('button',{name:'放弃名称草稿',exact:true}).click();checks.push({name:'capture-conflict-visible-and-stage-disabled',result:'passed'});
 await writeFile(resolve(f.source,'src/App.tsx'),source+'\n// external author\n');await panel().getByRole('button',{name:'读取语义索引与计划',exact:true}).click();await waitFor(()=>panel().getByRole('button',{name:'扫描代码符号',exact:true}).isEnabled(),'stale read');const old=await page.evaluate(c=>window.everyonecode.refactor(c),refactorCommand(scope,{action:'plan',symbol:same,newName:'freshName'}));assert.equal(old.ok,false);assert.match(JSON.stringify(old),/变化/);checks.push({name:'external-edit-old-symbol-rejected',result:'passed'});
 const foreign=await page.evaluate(c=>window.everyonecode.refactor(c),{...refactorCommand(scope,{action:'read'}),identityId:'11111111-1111-4111-8111-111111111111'});assert.equal(foreign.ok,false);
 const denied=await app.evaluate(async({BrowserWindow},{preload,command})=>{const foreign=new BrowserWindow({show:false,webPreferences:{preload,contextIsolation:true,sandbox:true,nodeIntegration:false}});try{await foreign.loadURL('data:text/html,<html>foreign</html>');return await foreign.webContents.executeJavaScript(`window.everyonecode.refactor(${JSON.stringify(command)}).then(()=>({unexpectedSuccess:true}),error=>({error:String(error)}))`);}finally{foreign.destroy();}},{preload:resolve(root,'apps/desktop/dist/node/preload.cjs'),command:refactorCommand(scope,{action:'read'})});assert.match(denied.error,/Rejected IPC sender/);checks.push({name:'foreign-scope-and-unregistered-sender-refused',result:'passed'});
 const lastPlanId=(await call({action:'read'})).plan.id;await app.close();app=undefined;await launch();const reopened=await call({action:'read'});assert.equal(reopened.plan.id,lastPlanId);assert(reopened.symbols.length);await capture('reopened-plan.png');checks.push({name:'full-client-restart-preserves-index-and-plan',result:'passed'});
 await app.evaluate(({ipcMain})=>ipcMain.removeHandler('refactor:execute'));await panel().getByRole('button',{name:'读取语义索引与计划',exact:true}).click();await panel().getByRole('alert').filter({hasText:/handler|refactor:execute/}).waitFor();await capture('ipc-outage.png');checks.push({name:'actual-ipc-outage-visible-with-recovery-guidance',result:'passed'});
 await writeFile(resolve(evidence,'result.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:'passed',directory:f.directory,checks},null,2));console.log(JSON.stringify(checks));
}catch(e){if(page)await page.screenshot({path:resolve(evidence,'failure.png')}).catch(()=>{});await writeFile(resolve(evidence,'failure.txt'),String(e.stack??e));throw e;}finally{await app?.close();await browser?.close();await server?.close();if(production)await new Promise(accept=>{production.httpServer.closeAllConnections();production.httpServer.close(accept);});if(!fixtureClosed)await f.close();}
