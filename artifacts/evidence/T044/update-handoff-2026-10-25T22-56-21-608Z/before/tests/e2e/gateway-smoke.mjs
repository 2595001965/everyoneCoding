import assert from 'node:assert/strict';
import { mkdir,mkdtemp,readFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { chromium,_electron } from 'playwright';
import { preview } from 'vite';
import { gatewayFixture } from '../fixtures/gateway.mjs';
import { hejuLogFixture } from '../fixtures/heju-log.mjs';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { createRequire } from 'node:module';
import { run } from '../../tooling/process.mjs';
const evidence=resolve(process.env.EVERYONECODE_EVIDENCE_DIR||'artifacts/evidence/current/gateway-ui');await mkdir(evidence,{recursive:true});
const g=await gatewayFixture(),checks=[],nativeRuntime=[];let api,portal,browser,app,page,heju;
const previousKey=process.env.PLATFORM_GATEWAY_KEY;process.env.PLATFORM_GATEWAY_KEY=g.masterKey;
async function check(surface,name,run){try{await run();checks.push({surface,name,result:'passed'});}catch(error){checks.push({surface,name,result:'failed',reason:String(error)});throw error;}}
async function pollCall(logicalId,predicate){for(let n=0;n<150;n++){const row=await g.gateway.calls(g.principal,undefined,logicalId).catch(()=>undefined);if(row&&predicate(row))return row;await new Promise(r=>setTimeout(r,30));}throw new Error('Persistent call did not reach expected state');}
try {
  heju=await hejuLogFixture(g);
  api=createServer(g.db.url);const address=await api.listen({host:'127.0.0.1',port:0});
  portal=await preview({root:resolve('apps/portal'),configFile:false,preview:{host:'127.0.0.1',port:0,proxy:{'/api':{target:address,rewrite:p=>p.replace(/^\/api/,'')}}}});
  for(const surface of ['portal','desktop']) {
    if(surface==='portal'){browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1380,height:1000}});await page.goto(portal.resolvedUrls.local[0]);}
    else {
      // Probe the actual pinned binary before Playwright's launch code. A native
      // crash otherwise rejects several internal launch promises and can prevent
      // cleanup/evidence. This never turns an unavailable desktop into a pass.
      const require=createRequire(import.meta.url),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
      const probe=await run(require('electron'),['--version'],{echo:false,env,timeout:15000});
      if(probe.exitCode!==0){checks.push({surface,name:'pinned-Electron-startup',result:'not_run',reason:'Native Electron exits before app initialization',exitCode:probe.exitCode});process.exitCode=2;continue;}
      const userData=await mkdtemp(resolve('artifacts/runtime/T055-desktop-'));
      app=await _electron.launch({args:['apps/desktop'],cwd:resolve('.'),env:{...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:userData}});page=await app.firstWindow();
      const runtime=await app.evaluate(({app,BrowserWindow})=>({executable:process.execPath,electron:process.versions.electron,noSandbox:app.commandLine.hasSwitch('no-sandbox'),windows:BrowserWindow.getAllWindows().map(window=>{const p=window.webContents.getLastWebPreferences();return{sandbox:p.sandbox,contextIsolation:p.contextIsolation,nodeIntegration:p.nodeIntegration,webSecurity:p.webSecurity};})}));
      runtime.executableSha256=createHash('sha256').update(await readFile(runtime.executable)).digest('hex');nativeRuntime.push(runtime);
      assert.equal(runtime.electron,JSON.parse(await readFile('package.json','utf8')).devDependencies.electron);assert.equal(runtime.noSandbox,false);assert.ok(runtime.windows.length>0);assert.ok(runtime.windows.every(p=>p.sandbox&&p.contextIsolation&&!p.nodeIntegration&&p.webSecurity));
      await page.getByRole('status').filter({hasText:'工作台已读取'}).waitFor();await page.getByLabel('任务终端区域',{exact:true}).uncheck();await page.getByLabel('属性与上下文',{exact:true}).uncheck();
      const tab=page.getByRole('tab',{name:'模型与渠道',exact:true});if(await tab.count())await tab.click();else await page.getByLabel('打开工作台标签',{exact:true}).selectOption('模型与渠道');
    }
    const panel=page.getByRole('region',{name:'平台模型网关',exact:true});page.setDefaultTimeout(20000);
    await panel.getByLabel('平台网关地址',{exact:true}).fill(surface==='portal'?'/api':address);await panel.getByLabel('平台网关会话',{exact:true}).fill(g.user.accessToken);
    await panel.getByRole('button',{name:'读取网关渠道',exact:true}).click();await panel.getByLabel('网关渠道 / 模型',{exact:true}).selectOption(g.f.models[1].id);
    await panel.getByLabel('网关输入',{exact:true}).fill('仅发送本次输入，不上传项目');
    await panel.getByLabel('网关预占上限',{exact:true}).fill('0.1');
    await check(surface,'real stream visible before upstream completion; settled raw usage and receipt; no upstream key',async()=>{
      g.setMode('wait');const entered=g.waitForRequest();await panel.getByRole('button',{name:'发送平台模型请求',exact:true}).click();await entered;
      await panel.getByLabel('网关流式输出',{exact:true}).filter({hasText:'你好'}).waitFor();assert.ok(await panel.getByRole('button',{name:'取消网关调用',exact:true}).isVisible());
      await panel.getByLabel('网关流式输出',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:resolve(evidence,surface+'-streaming.png')});g.release();
      await panel.getByRole('status').filter({hasText:'调用结束'}).waitFor();await panel.getByLabel('网关完整结果',{exact:true}).filter({hasText:'"charged": "0.032"'}).waitFor();
      const content=await page.content();assert.ok(!content.includes(g.credential));assert.ok(!content.includes(g.masterKey));
      await panel.getByRole('button',{name:'查询原网关请求',exact:true}).click();await panel.getByLabel('网关查询结果',{exact:true}).filter({hasText:'settled'}).waitFor();await page.screenshot({path:resolve(evidence,surface+'-settled.png')});
    });
    await check(surface,'same ID rejected without replay, draft preserved, server query and reconciliation remain available',async()=>{
      const original=await panel.getByLabel('网关逻辑请求',{exact:true}).inputValue(),before=g.seen.length;
      await panel.getByRole('button',{name:'发送平台模型请求',exact:true}).click();await panel.getByRole('status').filter({hasText:'禁止重放'}).waitFor();assert.equal(g.seen.length,before);
      assert.equal(await panel.getByLabel('网关逻辑请求',{exact:true}).inputValue(),original);assert.equal(await panel.getByLabel('网关输入',{exact:true}).inputValue(),'仅发送本次输入，不上传项目');
      await panel.getByRole('button',{name:'查询原网关请求',exact:true}).click();await panel.getByRole('button',{name:'恢复网关结算',exact:true}).click();await panel.getByLabel('网关查询结果',{exact:true}).filter({hasText:'settled'}).waitFor();assert.equal(g.seen.length,before);
      await page.screenshot({path:resolve(evidence,surface+'-duplicate-recovery.png')});
    });
    await check(surface,'supplier log source, cache fields and original raw stream are visible after real HTTP settlement',async()=>{
      await panel.getByRole('button',{name:'开始新的逻辑请求',exact:true}).click();await panel.getByLabel('网关预算标识',{exact:true}).fill(randomUUID());
      await panel.getByLabel('网关渠道 / 模型',{exact:true}).selectOption(g.f.models[0].id);g.setMode('heju-missing-cache');
      await panel.getByRole('button',{name:'发送平台模型请求',exact:true}).click();await panel.getByRole('status').filter({hasText:'调用结束'}).waitFor();
      await panel.getByRole('button',{name:'查询原网关请求',exact:true}).click();
      await panel.getByLabel('网关计量来源',{exact:true}).filter({hasText:'供应商逐笔消费日志'}).waitFor();
      const logical=await panel.getByLabel('网关逻辑请求',{exact:true}).inputValue(),call=await pollCall(logical,r=>r.state==='settled');
      assert.match(call.settlement.charged,/^0\.000004840*$/);assert.equal(call.usage.rawUsage.prompt_tokens_details,undefined);assert.equal(call.usage.supplierUsage.cacheReadTokens,4);assert.equal(call.usage.supplierUsage.cacheWriteTokens,0);
      assert.ok(!(await page.content()).includes(g.credential));await panel.getByLabel('网关计量来源',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:resolve(evidence,surface+'-supplier-usage.png')});
    });
    await check(surface,'cancel real stream; held funds are reconciling, query does not retry; session clears on reload',async()=>{
      await panel.getByRole('button',{name:'开始新的逻辑请求',exact:true}).click();await panel.getByLabel('网关预算标识',{exact:true}).fill(randomUUID());
      g.setMode('wait');const entered=g.waitForRequest();await panel.getByRole('button',{name:'发送平台模型请求',exact:true}).click();await entered;
      await panel.getByLabel('网关流式输出',{exact:true}).filter({hasText:'你好'}).waitFor();const original=await panel.getByLabel('网关逻辑请求',{exact:true}).inputValue();
      await panel.getByRole('button',{name:'取消网关调用',exact:true}).click();await panel.getByRole('status').filter({hasText:'已取消'}).waitFor();g.release();
      const call=await pollCall(original,r=>r.state==='reconciling');assert.equal(call.settlement.charged,null);const before=g.seen.length;
      await panel.getByRole('button',{name:'查询原网关请求',exact:true}).click();await panel.getByLabel('网关查询结果',{exact:true}).filter({hasText:'reconciling'}).waitFor();assert.equal(g.seen.length,before);
      await page.screenshot({path:resolve(evidence,surface+'-cancelled-unknown.png')});
      if(surface==='portal')assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      await page.reload();assert.equal(await panel.getByLabel('平台网关会话',{exact:true}).inputValue(),'');
    });
    if(surface==='portal'){await browser.close();browser=undefined;}else{await app.close();app=undefined;}
  }
  console.log('T055 UI passed='+checks.filter(c=>c.result==='passed').length+'; not_run='+checks.filter(c=>c.result==='not_run').length);
} catch(error){process.exitCode=1;console.error(error);await page?.screenshot({path:resolve(evidence,'gateway-failure.png')}).catch(()=>{});}
finally {g.release();await browser?.close();await app?.close();await api?.close();await new Promise(r=>portal?portal.httpServer.close(r):r());await heju?.close();await g.close();if(previousKey===undefined)delete process.env.PLATFORM_GATEWAY_KEY;else process.env.PLATFORM_GATEWAY_KEY=previousKey;await writeFile(resolve(evidence,'gateway-smoke.json'),JSON.stringify({recordedAt:new Date().toISOString(),checks,result:process.exitCode===2?'incomplete':process.exitCode?'failed':'passed',nativeRuntime,nativeProcesses:g.db.log,inputs:'Explicit protocol fixtures; actual API, DB, adapters, portal. Electron IPC counted only if its actual UI groups passed. No external supplier acceptance claim.',releaseReady:false},null,2)+'\n');}
