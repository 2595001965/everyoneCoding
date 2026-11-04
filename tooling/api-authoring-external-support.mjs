import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdir, writeFile, realpath, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { viewSchema as providersViewSchema } from '../packages/providers/dist/protocol.js';
import { apiCommand } from '../packages/api-index/dist/protocol.js';
import { contextCommand } from '../packages/context/dist/protocol.js';
import { authoringCommand } from '../packages/api-authoring/dist/protocol.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { generatedProcessEnvironment } from './acceptance-environment.mjs';
import { root } from './process.mjs';

export function currentAuthoringModel(raw, configured) {
  const view=providersViewSchema.parse(raw.view??raw),provider=view.providers.find(item=>item.ref.stableId===configured.providerId);
  assert.ok(provider?.credentialRef,'The actual credential write must be visible before model/context preparation');
  const models=view.models.filter(item=>item.model.providerId===provider.ref.stableId&&item.model.modelId===configured.modelId&&item.model.endpointType===configured.endpoint);
  assert.equal(models.length,1,'Read exactly the configured real model after credential write');assert.equal(models[0].model.configVersion,provider.configVersion,'Model/config version must come from the actual saved provider view');return models[0].model;
}
export async function prepareAuthoringAfterCredential(page,scope,feature,model,overrides) {
  const idleDeadline=Date.now()+120000;let idle=false;while(Date.now()<idleDeadline){const current=await page.evaluate(command=>window.everyonecode.api(command),apiCommand(scope,{action:'read'}));assert.equal(current.ok,true,JSON.stringify(current.error));if(!current.value.busy){idle=true;break;}await new Promise(accept=>setTimeout(accept,100));}assert.ok(idle,'Actual background source scan must settle');
  const refresh=await page.evaluate(command=>window.everyonecode.api(command),apiCommand(scope,{action:'refresh',force:true}));assert.ok(refresh.ok||refresh.error?.code==='CONFLICT'&&refresh.error.issues?.some(issue=>issue.path==='$.job'&&issue.message==='接口扫描已在运行，读取进度或取消'),JSON.stringify(refresh.error));
  let indexed;const deadline=Date.now()+120000;while(Date.now()<deadline){const result=await page.evaluate(command=>window.everyonecode.api(command),apiCommand(scope,{action:'read'}));assert.equal(result.ok,true,JSON.stringify(result.error));if(!result.value.busy&&!result.value.stale){indexed=result.value;break;}await new Promise(accept=>setTimeout(accept,100));}assert.ok(indexed,'Actual source indexing must settle before freezing context');
  const anchor=indexed.entries.find(entry=>entry.state==='current'&&entry.definition.method==='GET'&&entry.definition.route==='/api/health');assert.ok(anchor,'Actual original route anchor must exist');
  const options={instruction:'按照明确业务规则实现Web/Android接口和调用界面，保留原有事项查询与健康检查',target:feature,query:'',budget:190000,reservedOutput:24000,add:[],pin:[],exclude:[],decisions:[]};
  const context=async payload=>{const result=await page.evaluate(command=>window.everyonecode.context(command),contextCommand(scope,payload));assert.equal(result.ok,true,JSON.stringify(result.error));return result.value.current;};
  let fixed=await context({action:'prepare',id:createStableId(),options});if(fixed.status!=='ready')fixed=await context({action:'prepare',id:createStableId(),options:{...options,decisions:fixed.decisions.map(decision=>({source:decision.source,choice:'keep-source'}))}});assert.equal(fixed.status,'ready');
  const intent={operation:'add',location:'group',anchorId:anchor.ref.stableId,position:'after',prefix:'/api',method:'POST',route:'/api/items',feature,targets:[],rules:'标题trim长度2到80；POST写入既有SQLite items表，返回201及id/title。其他原路由语句保留。',auth:'x-test-user=acceptance，否则403',data:'复用独立本地SQLite items表；禁止删除数据，无生产操作',compatibility:'保留全部原路由/类型/排序；无项目外用户，外部迁移由后续独立审核',files:['server.mjs'],materials:[],resolutions:[],...overrides};
  const id=createStableId(),result=await page.evaluate(command=>window.everyonecode.apiAuthoring(command),authoringCommand(scope,{action:'prepare',id,intent,contextId:fixed.id,model}));assert.equal(result.ok,true,JSON.stringify(result.error));assert.equal(result.value.current.state,'prepared');assert.deepEqual(result.value.current.model,model);return {prepared:result.value,contextId:fixed.id,contextHash:fixed.hash,apiGeneration:indexed.generation};
}

const runner=`import {pathToFileURL} from 'node:url';
const[source,database,port]=process.argv.slice(2);let app,db;
process.on('message',async message=>{if(message?.action==='close'){try{await app?.close();db?.close();process.exit(0);}catch{process.exit(1);}}});
try{const generated=await import(pathToFileURL(source).href);({app,db}=generated.build(database));await app.listen({port:Number(port),host:'127.0.0.1'});process.send?.({type:'ready',pid:process.pid,port:app.server.address().port});}catch(error){console.error(String(error));process.exit(1);}
`;
export async function startGeneratedAuthoringBackend({source,database,evidence,port=43148,environment=process.env,timeout=30000}) {
  await mkdir(evidence,{recursive:true});await mkdir(resolve(source,'node_modules'),{recursive:true});
  const dependency=await realpath(resolve(root,'apps/platform-api/node_modules/fastify')),link=resolve(source,'node_modules/fastify');
  try{await symlink(dependency,link,'junction');}catch(error){if(error.code!=='EEXIST')throw error;assert.equal((await realpath(link)).toLowerCase(),dependency.toLowerCase(),'Existing generated dependency must not be overwritten');}
  const runnerPath=resolve(evidence,'generated-backend-runner-'+randomUUID()+'.mjs');await writeFile(runnerPath,runner,{flag:'wx'});
  const child=fork(runnerPath,[resolve(source,'server.mjs'),database,String(port)],{cwd:source,env:generatedProcessEnvironment(environment),execArgv:[],silent:true,windowsHide:true});
  let stdout='',stderr='',exit;child.stdout.on('data',part=>stdout+=part);child.stderr.on('data',part=>stderr+=part);
  const exited=new Promise(accept=>child.once('exit',(code,signal)=>{exit={code,signal};accept(exit);}));
  const close=async()=>{
    if(!exit){if(child.connected)child.send({action:'close'});let timer;try{await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Generated backend did not close normally')),10000)})]);}catch(error){child.kill();await exited;throw error;}finally{clearTimeout(timer);}}
    assert.equal(exit.code,0,'Generated backend must exit normally');assert.equal(exit.signal,null);return exit;
  };
  try{
    const ready=await new Promise((accept,reject)=>{const timer=setTimeout(()=>reject(Error('Generated backend readiness timed out')),timeout);child.once('error',error=>{clearTimeout(timer);reject(error)});child.once('exit',code=>{clearTimeout(timer);reject(Error('Generated backend exited before listen: '+code))});child.on('message',message=>{if(message?.type==='ready'){clearTimeout(timer);if(message.pid!==child.pid||!Number.isInteger(message.port)||message.port<1)reject(Error('Invalid generated backend readiness identity'));else accept(message);}});});
    return {origin:'http://127.0.0.1:'+ready.port,pid:child.pid,child,close,logs:()=>({stdout,stderr}),runner:runnerPath,environmentKeys:Object.keys(generatedProcessEnvironment(environment)).sort(),database};
  }catch(error){if(!exit)child.kill();await exited;await writeFile(resolve(evidence,'backend-start-failure.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:'failed',error:error.message,pid:child.pid,exit,environmentKeys:Object.keys(generatedProcessEnvironment(environment)).sort()},null,2));throw error;}
}
export function readIndependentItems(database,title) {
  const reader=new DatabaseSync(database,{readOnly:true});try{return {count:reader.prepare('SELECT count(*) AS n FROM items WHERE title=?').get(title).n,rows:reader.prepare('SELECT id,title FROM items WHERE title=? ORDER BY id').all(title)};}finally{reader.close();}
}
