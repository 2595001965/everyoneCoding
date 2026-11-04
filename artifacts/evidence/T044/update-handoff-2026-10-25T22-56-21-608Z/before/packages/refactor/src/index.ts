import { commandSchema, commandResultSchema, entitySchema, fail, literal, object, optional, array, text, type EntityOf, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { ProjectService } from '@everyonecode/projects';
import { ChangeSetService } from '@everyonecode/changesets';
import { AnnotationCenter } from '@everyonecode/annotations';
import { ApiIndex } from '@everyonecode/api-index';
import { checkMemoryContent } from '@everyonecode/memory';
import { scan } from '@everyonecode/project-adapters/react';
import { requestSchema, viewSchema, fileSchema, symbolSchema, planSchema, type RefactorView, type SymbolEntry } from './protocol.js';
import { tsSymbols, tsRename, applyEdits, digest, type SourceFile } from './typescript.js';
import { dartAnalyze } from './dart.js';
import { sourceSpan } from './association.js';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
export * from './protocol.js';
export { tsRename, tsSymbols, applyEdits } from './typescript.js';
export { dartAnalyze } from './dart.js';
const format='everyonecode.semantic-refactor';
const indexSchema=object({format:literal(format),schemaVersion:literal(1),root:text(1,2000),files:array(fileSchema,5000),symbols:array(symbolSchema,5000),plan:optional(planSchema)});
type Index=ReturnType<typeof indexSchema.parse>;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const secretPath=(p:string)=>p.split('/').some(x=>/^(?:\.env(?:\..*)?|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(x));
export class RefactorCenter {
  #active=new Map<string,AbortController>(); #progress=new Map<string,string>(); #seen=new Map<string,StorageScope>();
  #closing=false;
  #background=new Set<string>();
  constructor(readonly projects:ProjectService,readonly changes:ChangeSetService){}
  get store(){return this.projects.local;}
  #root(scope:StorageScope){scopeSchema.parse(scope);this.store.revision(scope);const p=scope.projectId&&this.store.get(scope,{kind:'project',stableId:scope.projectId}),settings=this.projects.settings(scope);if(!p||p.archived||!settings.value||settings.value.removed)fail('CONFLICT','$.scope','先选择活动且绑定源码的项目');return settings.value!.root;}
  #read(scope:StorageScope){const root=this.#root(scope);const records=this.store.scan(scope).flatMap(r=>{if(r.entity.ref.kind!=='document'||r.archived)return[];const document=r.entity as EntityOf<'document'>;let v;try{v=JSON.parse(document.body);}catch{return[];}return v?.format===format?[{document,index:indexSchema.parse(v)}]:[];});if(records.length>1)fail('CONFLICT','$.index','重复语义索引；保留原资料并核对');const saved=records[0];if(saved&&saved.index.root!==root)fail('CONFLICT','$.root','源码绑定已变化；恢复原目录或核对资料，不接管同名符号');if(saved)checkMemoryContent(saved.index);return saved;}
  #save(scope:StorageScope,index:Index,revision:ReturnType<typeof this.store.revision>){const saved=this.#read(scope),version=saved?.document.ref.version??0,body=JSON.stringify(indexSchema.parse(index));checkMemoryContent(index);if(body.length>900000)fail('LIMIT_EXCEEDED','$.index','语义索引超过900000字符，请拆分项目；旧资料保留');this.store.saveBatchAtRevision(scope,[{entity:entitySchema.parse({schemaVersion:1,ref:{...scope,kind:'document',stableId:saved?.document.ref.stableId??createStableId(),version:version+1},name:'代码语义引用与重命名计划',documentType:'other',status:'draft',body}),expectedVersion:version}],revision);}
  async #files(scope:StorageScope,signal=new AbortController().signal){return (await scan(this.#root(scope),signal,message=>this.#progress.set(JSON.stringify(scope),message),secretPath)).filter(f=>/\.[cm]?tsx?$|\.dart$/.test(f.path)).map(f=>({path:f.path,content:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(f.bytes)}));}
  #manifest(files:SourceFile[]){return files.map(f=>({path:f.path,hash:digest(f.content)}));}
  async manifest(scope:StorageScope){return this.#manifest(await this.#files(scope));}
  async #foreground(scope:StorageScope){const key=JSON.stringify(scope);if(this.#background.has(key)){this.cancel(scope);while(this.#background.has(key))await delay(10);}}
  async refresh(scope:StorageScope,background=false){const key=JSON.stringify(scope);if(!background&&this.#background.has(key))await this.#foreground(scope);if(this.#closing||this.#active.has(key))fail('CONFLICT','$.job','语义分析正在运行或关闭；读取进度或取消');const release=this.projects.acquireSource(scope),abort=new AbortController();this.#active.set(key,abort);if(background)this.#background.add(key);this.#seen.set(key,scope);this.#progress.set(key,'读取符号与引用基线…');
    try{const revision=this.store.revision(scope),old=this.#read(scope),files=await this.#files(scope,abort.signal),manifest=this.#manifest(files);if(old&&same(old.index.files,manifest)){this.#progress.set(key,'源码哈希未变化；语义索引保持');return;}
      const symbols=[...tsSymbols(files),...(files.some(f=>f.path.endsWith('.dart'))?(await dartAnalyze(files,abort.signal,undefined,resolve(this.changes.journalRoot,'..','semantic-analysis'))).symbols:[])];abort.signal.throwIfAborted();if(!same(manifest,this.#manifest(await this.#files(scope,abort.signal))))fail('CONFLICT','$.source','分析期间源码变化；旧索引保留，重新扫描');
      this.#save(scope,{format,schemaVersion:1,root:this.#root(scope),files:manifest,symbols,...(old?.index.plan?{plan:old.index.plan}:{})},revision);this.#progress.set(key,'语义扫描完成；按声明位置区分同名符号');
    }finally{release();this.#active.delete(key);this.#background.delete(key);}}
  async autoRefresh(){if(this.#closing)return;for(const scope of this.#seen.values()){if(this.#active.has(JSON.stringify(scope)))continue;try{await this.refresh(scope,true);}catch(e){this.#progress.set(JSON.stringify(scope),'自动刷新失败，旧索引保留：'+storageError(e).message);}}}
  cancel(scope:StorageScope){this.#active.get(JSON.stringify(scope))?.abort();}
  close(){this.#closing=true;this.#seen.clear();for(const abort of this.#active.values())abort.abort();}
  #objects(scope:StorageScope){return new AnnotationCenter(this.store).catalog(scope).filter(c=>!this.store.get(scope,{kind:c.target.ref.kind,stableId:c.target.ref.stableId})?.archived).map(c=>{const source=c.entity.ref.kind==='element'?(c.entity as EntityOf<'element'>).source:undefined;return{ref:c.target.ref,name:c.entity.name,...(source?{source}:{})};});}
  async view(scope:StorageScope):Promise<RefactorView>{const saved=this.#read(scope),files=await this.#files(scope),index=saved?.index,api=await new ApiIndex(this.store).view(scope),plan=index?.plan,change=plan&&this.store.scan(scope).find(r=>r.entity.ref.kind==='changeset'&&r.entity.name==='语义改名 · '+plan.id);
    return viewSchema.parse({schemaVersion:1,scope,files:index?.files??[],symbols:index?.symbols??[],objects:this.#objects(scope),interfaces:api.entries.filter(e=>e.state==='current').map(e=>({ref:e.ref,name:e.definition.method+' '+e.definition.route,sources:[e.definition.source,...(e.definition.handler?[e.definition.handler]:[]),...api.calls.filter(c=>c.candidates.includes(e.ref.stableId)).map(c=>c.call.source)],stale:api.stale})),stale:!index||!same(index.files,this.#manifest(files)),busy:this.#active.has(JSON.stringify(scope)),message:this.#progress.get(JSON.stringify(scope))??'读取已保存语义索引；外部编辑将使旧计划失效',...(plan?{plan:{...plan,...(change?{changeId:change.entity.ref.stableId}:{})}}:{})});}
  async plan(scope:StorageScope,symbol:SymbolEntry,newName:string,target?:EntityRef){const key=JSON.stringify(scope);if(this.#background.has(key))await this.#foreground(scope);if(this.#closing||this.#active.has(key))fail('CONFLICT','$.job','等待当前分析完成或取消');const release=this.projects.acquireSource(scope),abort=new AbortController();this.#active.set(key,abort);this.#progress.set(key,'计算语义引用、捕获冲突与动态待核对项…');
    try{if(!/^[A-Za-z_$][\w$]*$/.test(newName)||newName===symbol.name)fail('INVALID_VALUE','$.newName','填写不同的有效代码标识符（ASCII字母、数字、_、$）');const revision=this.store.revision(scope),saved=this.#read(scope);if(!saved||!saved.index.symbols.some(s=>same(s,symbol)))fail('CONFLICT','$.symbol','符号或索引变化，重新扫描并选择');const files=await this.#files(scope,abort.signal);if(!same(saved.index.files,this.#manifest(files)))fail('CONFLICT','$.source','源码已变化，旧基线不能改名；重新扫描');
      const result=symbol.path.endsWith('.dart')?await dartAnalyze(files,abort.signal,{symbol,newName},resolve(this.changes.journalRoot,'..','semantic-analysis')):tsRename(files,symbol,newName);
      if(target){const obj=this.#objects(scope).find(o=>same(o.ref,target));const source=obj?.source;if(!source||source.confidence!=='exact'||!files.some(f=>f.path===source.path&&digest(f.content)===source.revision))fail('CONFLICT','$.object','对象源码映射缺失/过期；先重新分析并关联');
        // Source anchors are verified syntax spans. A function is associated only
        // when one of its semantic references occurs within that element span.
        const span=await sourceSpan(files,source);
        if(!span||!result.edits.some(e=>e.path===source.path&&e.offset>=span[0]&&e.offset+e.length<=span[1]))fail('CONFLICT','$.object','选中符号没有落在该元素可靠源码范围内的语义引用；不能按显示名建立关联');
      }
      abort.signal.throwIfAborted();if(!same(saved.index.files,this.#manifest(await this.#files(scope,abort.signal))))fail('CONFLICT','$.source','计划计算期间源码变化；保留原计划并重扫');
      const plan=planSchema.parse({id:createStableId(),symbol,newName,files:saved.index.files,edits:result.edits,diagnostics:result.diagnostics,...(target?{object:target}:{})});
      this.#save(scope,{...saved.index,plan},revision);this.#progress.set(key,'语义改名计划已保存；审核全部引用、冲突及待核对项');
    }finally{release();this.#active.delete(key);}}
  async stage(scope:StorageScope,id:string,reviewed:boolean){await this.#foreground(scope);const saved=this.#read(scope),plan=saved?.index.plan;if(!plan||plan.id!==id)fail('CONFLICT','$.plan','计划已变化；读取保存结果后核对');
    const previous=this.store.scan(scope).filter(r=>r.entity.ref.kind==='changeset'&&r.entity.name==='语义改名 · '+id);if(previous.length>1)fail('CONFLICT','$.change','同一计划存在多个变更集，核对持久记录');if(previous[0]){const view=this.changes.view(scope,previous[0].entity.ref.stableId),paths=[...new Set(plan!.edits.map(e=>e.path))];if(view.current!.filePatches.length!==paths.length||view.current!.entityUpdates.length||view.current!.externalEffects.length)fail('CONFLICT','$.change','同名变更集内容与原计划不符；不接管其他修改');for(const path of paths){const item=view.items.find(i=>i.id==='file:'+path);if(!item||digest(item.before)!==plan!.files.find(f=>f.path===path)?.hash||applyEdits([{path,content:item.before}],plan!.edits)[0]!.content!==item.after)fail('CONFLICT','$.change','同名变更集差异不匹配；保留源码并核对原计划');}return;}
    if(plan!.diagnostics.some(d=>d.blocking)||plan!.diagnostics.some(d=>!d.blocking)&&!reviewed)fail('CONFLICT','$.diagnostics','先解决阻塞冲突，并显式核对待处理项；不会执行字符串替换');
    if(plan!.object&&!this.#objects(scope).some(o=>same(o.ref,plan!.object)))fail('CONFLICT','$.object','关联对象版本变化；重新选择并生成计划');
    const files=await this.#files(scope);if(!same(plan!.files,this.#manifest(files)))fail('CONFLICT','$.source','任一源码基线发生变化；拒绝旧计划，重新扫描');const after=applyEdits(files,plan!.edits),patches=after.flatMap((f,i)=>f.content===files[i]!.content?[]:[{path:f.path,operation:'update' as const,baseHash:digest(files[i]!.content),content:f.content}]);
    const ids=patches.map(f=>'file:'+f.path);await this.changes.plan(scope,{schemaVersion:1,name:'语义改名 · '+id,files:patches,updates:[],semanticBaseline:plan!.files,dependencies:ids.map(item=>({item,requires:ids.filter(i=>i!==item)})),validations:[],externalEffects:[]});this.#progress.set(JSON.stringify(scope),'已保存原生 ChangeSet；在变更集入口核对差异、应用、验证或撤销');}
  // T047 composes these real language-service edits with material changes in ONE transaction.
  async prepare(scope:StorageScope,id:string){await this.#foreground(scope);const saved=this.#read(scope),plan=saved?.index.plan;if(!plan||plan.id!==id)fail('CONFLICT','$.plan','语义计划已变化；重新读取并生成');
    if(plan!.diagnostics.some(d=>d.blocking))fail('CONFLICT','$.diagnostics','语义计划存在阻塞冲突');
    if(plan!.object&&!this.#objects(scope).some(o=>same(o.ref,plan!.object)))fail('CONFLICT','$.object','关联对象版本变化；重新生成语义计划');
    const files=await this.#files(scope);if(!same(plan!.files,this.#manifest(files)))fail('CONFLICT','$.source','源码基线变化；重新扫描');
    const after=applyEdits(files,plan!.edits),symbols=[...tsSymbols(after),...(after.some(f=>f.path.endsWith('.dart'))?(await dartAnalyze(after,new AbortController().signal,undefined,resolve(this.changes.journalRoot,'..','semantic-analysis'))).symbols:[])];
    const index=indexSchema.parse({format,schemaVersion:1,root:saved!.index.root,files:this.#manifest(after),symbols});checkMemoryContent(index);
    const indexUpdate={entity:entitySchema.parse({...saved!.document,ref:{...saved!.document.ref,version:saved!.document.ref.version+1},body:JSON.stringify(index)}),expectedVersion:saved!.document.ref.version};
    return{plan:plan!,indexUpdate,afterManifest:this.#manifest(after),patches:after.flatMap((f,i)=>f.content===files[i]!.content?[]:[{path:f.path,operation:'update' as const,baseHash:digest(files[i]!.content),content:f.content}])};}
  async execute(input:unknown,activeScope:StorageScope){const command=commandSchema.parse(input);try{const scope=scopeSchema.parse(activeScope);if(command.name!=='refactor.execute'||command.identityId!==scope.identityId||command.projectId!==scope.projectId)fail('CONFLICT','$.scope','语义改名范围必须匹配当前窗口');this.#root(scope);const r=requestSchema.parse(command.payload);
      if(r.action==='cancel')this.cancel(scope);if(r.action==='scan')await this.refresh(scope);if(r.action==='plan')await this.plan(scope,r.symbol,r.newName,r.object);if(r.action==='stage')await this.stage(scope,r.id,r.reviewedPending);
      return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:true,value:await this.view(scope)});
    }catch(e){const converted=storageError(e);let message=e instanceof Error?e.message:'语义分析失败';try{checkMemoryContent(message);}catch{message='语义分析失败；诊断含敏感信息，已隐藏';}this.#progress.set(JSON.stringify(activeScope),('操作失败或取消；已保存源码/计划保持：'+message).slice(0,2000));return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:false,error:converted.code==='INTERNAL'?{code:e instanceof Error&&e.name==='AbortError'?'CANCELLED':'UNAVAILABLE',message:message.slice(0,2000),retryable:false}:converted});}}
}
