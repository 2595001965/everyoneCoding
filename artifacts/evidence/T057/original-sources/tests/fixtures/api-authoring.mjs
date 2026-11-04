import {mkdir,mkdtemp,writeFile,symlink,realpath} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {LocalStore} from '../../packages/storage/dist/index.js';
import {JobRunner} from '../../packages/runtime/dist/index.js';
import {ProjectService} from '../../packages/projects/dist/index.js';
import {ChangeSetService} from '../../packages/changesets/dist/index.js';
import {ApiIndex} from '../../packages/api-index/dist/index.js';
import {ContextCenter,contextCommand} from '../../packages/context/dist/index.js';
import {ApiAuthoring,authoringCommand} from '../../packages/api-authoring/dist/index.js';
import {entitySchema} from '../../packages/contracts/dist/index.js';
import {createStableId} from '../../packages/domain/dist/index.js';
import {root} from '../../tooling/process.mjs';
export const original=`import Fastify from 'fastify';
import {DatabaseSync} from 'node:sqlite';
export function build(filename=':memory:'){
 const app=Fastify(); const db=new DatabaseSync(filename);
 db.exec('CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY,title TEXT NOT NULL)');
 app.get('/api/health',async()=>({ok:true}));
 app.get('/api/items/:id',async request=>db.prepare('SELECT * FROM items WHERE id=?').get(request.params.id)??{missing:true});
 app.get('/api/items/summary',async()=>({count:db.prepare('SELECT count(*) AS n FROM items').get().n}));
 return {app,db};
}
`;
export const addition=` app.post('/api/items',{schema:{body:{type:'object',required:['title'],additionalProperties:false,properties:{title:{type:'string',minLength:2,maxLength:80}}}},preHandler:async(request,reply)=>{if(request.headers['x-test-user']!=='acceptance')return reply.code(403).send({error:'denied'});}},async(request,reply)=>{const title=request.body.title.trim();if(title.length<2)return reply.code(422).send({error:'title too short'});const row=db.prepare('INSERT INTO items(title) VALUES(?)').run(title);return reply.code(201).send({id:Number(row.lastInsertRowid),title});});\n`;
export const added=original.replace(' return {app,db};',addition+' return {app,db};');
export const web=`import React,{useState} from 'react';
export default function App(){const[title,setTitle]=useState(''),[result,setResult]=useState(''),[busy,setBusy]=useState(false);async function submit(){setBusy(true);try{const r=await fetch('http://127.0.0.1:43148/api/items',{method:'POST',headers:{'content-type':'application/json','x-test-user':'acceptance'},body:JSON.stringify({title})});const data=await r.json();if(!r.ok)throw Error('HTTP '+r.status+' '+JSON.stringify(data));setResult(data.title);}catch(e){setResult('错误 '+String(e));}finally{setBusy(false);}}return <main><label>标题<input aria-label="标题" value={title} onChange={e=>setTitle(e.target.value)}/></label><button disabled={busy} onClick={submit}>{busy?'正在提交':'创建事项'}</button><p role="status">{result}</p></main>;}
`;
export const mobile=`import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
class SubmissionApp extends StatefulWidget { const SubmissionApp({super.key}); @override State<SubmissionApp> createState()=>_SubmissionState(); }
class _SubmissionState extends State<SubmissionApp> {
 final title=TextEditingController(); String result=''; bool busy=false;
 @override void dispose(){title.dispose();super.dispose();}
 Future<void> submit() async {setState(()=>busy=true);try{final body=jsonEncode({'title':title.text});final headers={'content-type':'application/json','x-test-user':'acceptance'};final response=const bool.fromEnvironment('NATIVE_ANDROID') ? await http.post(Uri.parse('http://10.0.2.2:43148/api/items'),headers:headers,body:body) : await http.post(Uri.parse('http://127.0.0.1:43148/api/items'),headers:headers,body:body);if(response.statusCode!=201)throw Exception('HTTP \${response.statusCode}');final value=jsonDecode(response.body) as Map<String,dynamic>;if(mounted)setState(()=>result=value['title'] as String);}catch(e){if(mounted)setState(()=>result='错误 $e');}finally{if(mounted)setState(()=>busy=false);}}
 @override Widget build(BuildContext context)=>MaterialApp(home:Scaffold(body:Column(children:[TextField(key:const Key('title'),controller:title),ElevatedButton(key:const Key('submit'),onPressed:busy?null:submit,child:Text(busy?'正在提交':'创建事项')),Text(result,key:const Key('result'))])));
}
`;
export async function authoringFixture(){
 await mkdir(resolve(root,'artifacts/runtime'),{recursive:true});const directory=await mkdtemp(resolve(root,'artifacts/runtime/T048-')),source=resolve(directory,'source');await mkdir(source);await writeFile(resolve(source,'server.mjs'),original);
 const database=resolve(directory,'storage/everyonecode.sqlite'),store=new LocalStore(database),identity=store.createIdentity('接口变更验收'),project=store.createProject(identity.ref.stableId,'独立事项业务',{schemaVersion:1,root:source,removed:false,lastOpenedAt:new Date().toISOString(),config:{schemaVersion:1,services:[]}}),scope={identityId:identity.ref.stableId,projectId:project.ref.stableId};
 const feature=entitySchema.parse({schemaVersion:1,ref:{...scope,kind:'feature',stableId:createStableId(),version:1},name:'事项管理',description:'隔离本地业务，真实SQLite事项'});store.save(scope,{entity:feature,expectedVersion:0});
 const runner=new JobRunner(database,{roots:[source],tools:{node:process.execPath}}),projects=new ProjectService(database,runner),changes=new ChangeSetService(projects,resolve(directory,'changesets')),apis=new ApiIndex(store),contexts=new ContextCenter(store,resolve(directory,'storage/contexts')),center=new ApiAuthoring(changes,contexts,resolve(directory,'storage/api-authoring'),apis);
 await apis.refresh(scope);const api=await apis.view(scope);await apis.execute({...authoringCommand(scope,{action:'read'}),name:'api.execute',payload:{action:'settings',expectedGeneration:api.generation,settings:{backendOrigin:'http://127.0.0.1:43148',backendFile:'server.mjs',frontendOrigin:'http://127.0.0.1:43148'}}},scope);
 const call=async(payload,trusted=false)=>{const r=await center.execute({...authoringCommand(scope,{action:'read'}),payload},scope,trusted);if(!r.ok)throw Error(JSON.stringify(r.error));return r.value;};
  const prepare=async(options={},modelOverride)=>{const api=await apis.view(scope),anchor=api.entries.find(e=>e.state==='current'&&(options.anchorId?e.ref.stableId===options.anchorId:e.definition.method===(options.operation&&options.operation!=='add'?'POST':'GET')&&e.definition.route===(options.operation&&options.operation!=='add'?'/api/items':'/api/health')));const contextId=createStableId(),result=await contexts.execute(contextCommand(scope,{action:'prepare',id:contextId,options:{instruction:'按照明确业务规则实现接口和调用界面，保留原有事项查询与健康检查',target:feature.ref,query:'',budget:190000,reservedOutput:24000,add:[],pin:[],exclude:[],decisions:[]}}),scope);if(!result.ok)throw Error(JSON.stringify(result));
 const intent={operation:'add',location:'group',anchorId:anchor.ref.stableId,position:'after',prefix:'/api',method:'POST',route:'/api/items',feature:feature.ref,targets:[],rules:'标题trim长度2到80；POST写入既有SQLite items表，返回201及id/title。其他原路由语句保留。',auth:'x-test-user=acceptance，否则403',data:'复用独立本地SQLite items表；禁止删除数据，无生产操作',compatibility:'保留全部原路由/类型/排序；无项目外用户，外部迁移由后续独立审核',files:['server.mjs'],materials:[],resolutions:[],...options};return call({action:'prepare',id:createStableId(),intent,contextId,model:modelOverride??{providerId:createStableId(),modelId:'protocol-fixture',endpointType:'openai-chat',configVersion:1}});};
 const output=async(r,{content=added,extra=[],updates=[],bindings=[],questions=[],...rest}={})=>({schemaVersion:1,summary:'在指定Fastify服务新增真实持久接口，保留既有查询',questions,impacts:{types:'JSON title string，id number',auth:'显式x-test-user验收身份头；403错误可见',data:'真实SQLite INSERT；没有执行迁移或删除数据',compatibility:'保留原路由及其顺序',structure:'接口索引/功能分类更新，源码结构需重建可靠映射'},bindings,proposal:{schemaVersion:1,name:'指定路由组接口变更',files:[{path:'server.mjs',operation:'update',baseHash:r.files.find(f=>f.path==='server.mjs').hash,content},...extra],updates,dependencies:[],validations:[],externalEffects:[]},...rest});
 const accept=async(r,o)=>{await call({action:'generate',id:r.id,expectedVersion:r.version});return call({action:'receive',id:r.id,state:'completed',raw:JSON.stringify(o),reason:'明确协议契约测试输出，不是真实模型'},true);};
 const listen=async(port=0,configure=()=>{})=>{await mkdir(resolve(source,'node_modules'),{recursive:true});try{await symlink(await realpath(resolve(root,'apps/platform-api/node_modules/fastify')),resolve(source,'node_modules/fastify'),'junction');}catch(e){if(e.code!=='EEXIST')throw e;}const {build}=await import(pathToFileURL(resolve(source,'server.mjs')).href+'?'+Date.now());const {app,db}=build(resolve(directory,'business.sqlite'));configure(app);await app.listen({port,host:'127.0.0.1'});return{app,db,origin:'http://127.0.0.1:'+app.server.address().port,close:async()=>{await app.close();db.close();}};};
 const close=async()=>{await projects.close();await runner.close();store.close();};return{directory,source,database,store,scope,feature,runner,projects,changes,apis,contexts,center,call,prepare,output,accept,listen,close};
}
