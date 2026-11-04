import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root } from 'file:///F:/code/program/everyonecode/tooling/process.mjs';
import { navigationFixture } from 'file:///F:/code/program/everyonecode/tests/fixtures/navigation.mjs';
import { apiCommand } from 'file:///F:/code/program/everyonecode/packages/api-index/dist/protocol.js';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T034/orphan-draft-before'); await mkdir(evidence, {recursive:true});
const f = await navigationFixture(), scope = f.scope; f.store.close(); let app, page; const checks = [];
async function waitFor(fn, message) { for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error(message); }
try {
  const env = {...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:f.directory}; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({args:['apps/desktop'],cwd:root,env}); page = await app.firstWindow(); page.setDefaultTimeout(10000); await page.getByRole('status').filter({hasText:'工作台已读取'}).waitFor();
  const s = (await page.evaluate(()=>window.everyonecode.storage())).scope;
  if(s.projectId!==scope.projectId){assert.equal((await page.evaluate(c=>window.everyonecode.storage(c),{...apiCommand(s,{action:'read'}),name:'storage.execute',payload:{action:'select-scope',scope}})).ok,true); await page.getByRole('button',{name:'重新读取工作台',exact:true}).click(); await page.getByRole('status').filter({hasText:'已重新读取工作台'}).waitFor();}
  await page.getByLabel('任务终端区域',{exact:true}).uncheck(); await page.getByLabel('属性与上下文',{exact:true}).uncheck(); await page.getByRole('tab',{name:'接口索引',exact:true}).click();
  const panel = page.getByRole('region',{name:'接口中心与后端导航',exact:true}); await panel.getByRole('button',{name:'刷新接口中心',exact:true}).click(); await waitFor(()=>panel.getByRole('button',{name:'刷新接口中心',exact:true}).isEnabled(),'initial read not complete');
  await panel.getByLabel('后端导航对象目录',{exact:true}).getByRole('button').filter({hasText:f.page.ref.stableId.slice(0,8)}).click();
  await panel.getByLabel('关联界面事件',{exact:true}).fill('尚未保存的 submit'); await panel.getByLabel('关联核对依据',{exact:true}).fill('目标删除后仍可复制的原始核对草稿');
  const archived = await page.evaluate(c=>window.everyonecode.storage(c),{...apiCommand(scope,{action:'read'}),name:'storage.execute',payload:{action:'archive',key:{kind:'page',stableId:f.page.ref.stableId},expectedVersion:f.page.ref.version,archived:true}}); assert.equal(archived.ok,true,JSON.stringify(archived));
  await panel.getByRole('button',{name:'刷新接口中心',exact:true}).click();
  const draft = panel.getByRole('group',{name:'原对象不可用，关联草稿保留',exact:true}); await draft.waitFor();
  assert.equal(await draft.getByLabel('失效关联事件草稿',{exact:true}).inputValue(),'尚未保存的 submit'); assert.equal(await draft.getByLabel('失效关联依据草稿',{exact:true}).inputValue(),'目标删除后仍可复制的原始核对草稿');
  await draft.scrollIntoViewIfNeeded(); await page.screenshot({path:resolve(evidence,'orphan-link-draft-retained.png')});
  await draft.getByRole('button',{name:'放弃失效关联草稿',exact:true}).click(); await waitFor(()=>page.getByRole('button',{name:'打开项目窗口',exact:true}).isEnabled(),'discard did not release workbench draft lock');
  checks.push({name:'real-page-archive-during-link-edit-retains-readable-draft-and-explicit-discard-releases-lock',result:'passed'});
} catch(error) { checks.push({name:'orphan-draft-regression',result:'failed',reason:String(error)}); console.error(error); process.exitCode=1; await page?.screenshot({path:resolve(evidence,'orphan-link-failure.png')}).catch(()=>{}); }
finally { await app?.close(); await writeFile(resolve(evidence,'navigation-orphan-draft.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:process.exitCode?'failed':'passed',directory:f.directory,checks},null,2)); }
