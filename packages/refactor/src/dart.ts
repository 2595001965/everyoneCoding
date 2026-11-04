import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { sdk } from '@everyonecode/codegen-flutter/bridge';
import { array, integer, object, optional, text } from '@everyonecode/contracts';
import { digest, lineAt, type SourceFile } from './typescript.js';
import type { Diagnostic, Edit, SymbolEntry } from './protocol.js';
const outlineSchema = object({ kind:text(1,100), name:text(0,500), location:optional(object({ offset:integer(), length:integer(), startLine:integer(1) })) });
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid Dart response object');return v as Record<string,unknown>;}
function pick(v:unknown,keys:string[]){const r=record(v);return Object.fromEntries(keys.filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));}
// Source outline trees are recursive; parse each node's known fields separately.
function outlines(raw: unknown, path:string, content:string):SymbolEntry[] {
  if(!raw || typeof raw!=='object')return[];
  const element=record(record(raw).element), n=outlineSchema.parse({...pick(element,['kind','name']),...(element.location?{location:pick(element.location,['offset','length','startLine'])}:{})}), loc=n.location;
  const found:SymbolEntry[]=loc && loc.length>0 && /^[A-Za-z_$][\w$]*$/.test(n.name) && ['CLASS','FUNCTION','METHOD','FIELD','LOCAL_VARIABLE','TOP_LEVEL_VARIABLE','PARAMETER','TYPE_ALIAS','ENUM','GETTER','SETTER'].includes(n.kind) ? [{id:path+':'+loc.offset,name:content.slice(loc.offset,loc.offset+loc.length),kind:n.kind,path,offset:loc.offset,length:loc.length,line:loc.startLine,hash:digest(content)}] : [];
  const children='children' in raw && Array.isArray(raw.children)?raw.children:[];
  return [...found,...children.flatMap(c=>outlines(c,path,content))];
}
const refactoringSchema=object({ initialProblems:array(object({severity:text(1,100),message:text(1,2000)}),2000), optionsProblems:array(object({severity:text(1,100),message:text(1,2000)}),2000), finalProblems:array(object({severity:text(1,100),message:text(1,2000)}),2000),
  potentialEdits:optional(array(text(1,200),5000)), change:optional(object({edits:array(object({file:text(1,4000),edits:array(object({offset:integer(),length:integer(),replacement:text(0,500),id:optional(text(1,200))}),5000)}),1000)})) });
export async function dartAnalyze(files:SourceFile[], signal:AbortSignal, rename?:{symbol:SymbolEntry;newName:string}, cacheRoot=tmpdir(), trace:(message:string)=>void=()=>{}):Promise<{symbols:SymbolEntry[];edits:Edit[];diagnostics:Diagnostic[]}> {
  const {dart}=await sdk(), snapshot=resolve(cacheRoot,'everyonecode-refactor'); await mkdir(snapshot,{recursive:true});
  const folder=await mkdtemp(resolve(snapshot,'analysis-'));
  const project=resolve(folder,'project'),state=resolve(folder,'state');await mkdir(project);await mkdir(state);
  let child:ReturnType<typeof spawn>|undefined;
  const pending=new Map<string,{resolve:(v:unknown)=>void;reject:(e:Error)=>void}>(), received=new Map<string,unknown>();
  let sequence=0, failure:Error|undefined;
  let analyzing=true; const idleWaiters:(()=>void)[]=[];
  const idle=()=>analyzing?new Promise<void>(accept=>idleWaiters.push(accept)):Promise.resolve();
  const rejectAll=(e:Error)=>{failure=e;for(const p of pending.values())p.reject(e);pending.clear();for(const accept of idleWaiters.splice(0))accept();};
  const stop=()=>{rejectAll(new Error('Dart 分析已取消；原源码保持'));child?.kill();};
  try {
    signal.throwIfAborted(); const sources=files.filter(f=>f.path.endsWith('.dart'));
    for(const f of sources){const p=resolve(project,f.path), rel=relative(project,p);if(isAbsolute(rel)||rel.startsWith('..'))throw Error('Dart snapshot path escapes');await mkdir(dirname(p),{recursive:true});await writeFile(p,f.content);}
    // No user analysis_options, package configs or plugins are loaded. Flutter
    // package links point exclusively at the pinned SDK, never a project script.
    const sdkRoot=resolve(dart,'../../../../../');
    const {pathToFileURL}=await import('node:url');
    await mkdir(resolve(project,'.dart_tool'),{recursive:true});
    await writeFile(resolve(project,'.dart_tool/package_config.json'),JSON.stringify({configVersion:2,packages:[{name:'flutter',rootUri:pathToFileURL(resolve(sdkRoot,'packages/flutter')).href+'/',packageUri:'lib/',languageVersion:'3.13'}]}));
    child=spawn(dart,[resolve(dart,'../snapshots/analysis_server.dart.snapshot'),'--protocol=analyzer','--cache='+resolve(state,'cache'),'--client-id=everyonecode'],{cwd:project,shell:false,windowsHide:true,env:{SystemRoot:process.env.SystemRoot,TEMP:state,TMP:state,USERPROFILE:state,APPDATA:state,LOCALAPPDATA:state,DART_SUPPRESS_ANALYTICS:'true',PATH:dirname(dart)}});
    signal.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(()=>{rejectAll(new Error('Dart 分析超过60秒；检查SDK后重试'));child?.kill();},60000);
    const lines=createInterface({input:child.stdout!});let outputSize=0;
    lines.on('line',line=>{try{outputSize+=line.length;if(outputSize>16000000)throw Error('Dart response limit exceeded');const v=JSON.parse(line);trace(JSON.stringify({id:v.id,event:v.event,error:v.error,analysis:v.params?.analysis}));if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);if(v.error)p.reject(new Error('Dart '+v.error.code+': '+v.error.message));else p.resolve(v.result);}}else if(v.event==='analysis.outline')received.set(v.params.file,v.params.outline);else if(v.event==='server.status'&&v.params.analysis){analyzing=v.params.analysis.isAnalyzing;if(!analyzing)for(const accept of idleWaiters.splice(0))accept();}}catch(e){rejectAll(e instanceof Error?e:Error(String(e)));child?.kill();}});
    let stderr='';child.on('error',rejectAll);child.on('close',code=>{clearTimeout(timer);rejectAll(new Error('Dart 分析服务器已退出 '+code+': '+stderr.slice(0,2000)));});child.stderr!.on('data',d=>{stderr+=d;if(stderr.length>16000)child?.kill();});
    async function request(method:string,params:Record<string,unknown>={}){if(failure)throw failure;signal.throwIfAborted();const id=String(++sequence);return new Promise<unknown>((accept,reject)=>{pending.set(id,{resolve:accept,reject});child!.stdin!.write(JSON.stringify({id,method,params})+'\n');});}
    await request('server.setSubscriptions',{subscriptions:['STATUS']});
    await request('analysis.setAnalysisRoots',{included:[project],excluded:[state]});
    const paths=sources.map(f=>resolve(project,f.path));await request('analysis.setSubscriptions',{subscriptions:{OUTLINE:paths}});
    await request('analysis.getErrors',{file:paths[0]});
    const symbols:SymbolEntry[]=[];
    // getNavigation forces current resolved analysis; outline notifications arrive
    // before/alongside it, without using an arbitrary startup delay.
    for(const f of sources)await request('analysis.getNavigation',{file:resolve(project,f.path),offset:0,length:f.content.length});
    await idle(); if(failure)throw failure;
    for(const f of sources)symbols.push(...outlines(received.get(resolve(project,f.path)),f.path,f.content));
    const edits:Edit[]=[], diagnostics:Diagnostic[]=[];
    if(rename){const {symbol,newName}=rename, file=sources.find(f=>f.path===symbol.path);if(!file||digest(file.content)!==symbol.hash)throw Error('Dart 符号基线变化；重新扫描');
      let response:unknown;
      for(let attempt=0;attempt<3;attempt++){try{response=await request('edit.getRefactoring',{kind:'RENAME',file:resolve(project,symbol.path),offset:symbol.offset,length:0,validateOnly:false,options:{newName}});break;}catch(e){if(attempt===2||!String(e).includes('REFACTORING_REQUEST_CANCELLED'))throw e;await request('analysis.getErrors',{file:resolve(project,symbol.path)});await idle();}}
      const raw=record(response);
      const problems=(key:string)=>{if(!Array.isArray(raw[key]))throw Error('Invalid Dart refactoring problems');return raw[key].map(v=>pick(v,['severity','message']));};
      const change=raw.change?record(raw.change):undefined;
      const r=refactoringSchema.parse({initialProblems:problems('initialProblems'),optionsProblems:problems('optionsProblems'),finalProblems:problems('finalProblems'),...(raw.potentialEdits?{potentialEdits:raw.potentialEdits}:{}),...(change?{change:{edits:(change.edits as unknown[]).map(v=>{const e=record(v);return{file:e.file,edits:(e.edits as unknown[]).map(edit=>pick(edit,['offset','length','replacement','id']))};})}}:{})});
      for(const p of [...r.initialProblems,...r.optionsProblems,...r.finalProblems])diagnostics.push({blocking:['ERROR','FATAL'].includes(p.severity),message:'Dart '+p.severity+': '+p.message});
      const potential=new Set(r.potentialEdits??[]);
      for(const entry of r.change?.edits??[]){const path=relative(project,entry.file).replaceAll('\\','/'), f=sources.find(f=>f.path===path);if(!f){diagnostics.push({blocking:true,message:'Dart 引用超出已授权快照：'+path});continue;}for(const e of entry.edits){if(e.id&&potential.has(e.id)){diagnostics.push({blocking:false,message:`动态引用待核对 ${path}:${lineAt(f.content,e.offset)}；未纳入可靠编辑`});continue;}if(e.length<1||e.offset+e.length>f.content.length)throw Error('Invalid Dart source edit');edits.push({path,offset:e.offset,length:e.length,before:f.content.slice(e.offset,e.offset+e.length),after:e.replacement,line:lineAt(f.content,e.offset)});}}
      if(!edits.length)diagnostics.push({blocking:true,message:'Dart 未返回可靠重命名位置；检查选中声明及缺失依赖'});
      if(symbols.some(s=>s.name===newName))diagnostics.push({blocking:true,message:'Dart 新名称已有声明，可能捕获引用；请更换名称后重新计划'});
      for(const f of sources)if(f.content.includes('dynamic ')||f.content.includes("'"+symbol.name+"'")||f.content.includes('"'+symbol.name+'"'))diagnostics.push({blocking:false,message:'Dart 动态接收者/同名字符串保留并待核对：'+f.path});
    }
    await request('server.shutdown').catch(()=>{});return {symbols,edits,diagnostics};
  } finally {signal.removeEventListener('abort',stop);if(child&&child.exitCode===null){const exited=new Promise<void>(accept=>child!.once('close',()=>accept()));child.kill();await exited;}const rel=relative(snapshot,folder);if(!isAbsolute(rel)&&rel.startsWith('analysis-')&&!rel.includes('..'))await rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
