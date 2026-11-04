import { commandSchema, commandResultSchema, entitySchema, fail, type Entity, type EntityRef, type SourceLocation } from '@everyonecode/contracts';
import { advanceSavedEntity, createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { RefactorCenter } from '@everyonecode/refactor';
import { ChangeSetService, proposalSchema, type Proposal } from '@everyonecode/changesets';
import { AnnotationCenter } from '@everyonecode/annotations';
import { stateSchema } from '@everyonecode/design-engine/protocol';
import { recordSchema as structureSchema } from '@everyonecode/structure-index/protocol';
import { structureFingerprint } from '@everyonecode/structure-index';
import { checkMemoryContent } from '@everyonecode/memory';
import { auditSchema, requestSchema, viewSchema, type Binding, type ConsistencyView, type Issue, type RenameAudit } from './protocol.js';
export * from './protocol.js';
const key=(r:EntityRef)=>r.kind+':'+r.stableId;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const parsed=(e:Entity)=>{if(e.ref.kind!=='document'||!('body'in e))return;try{return JSON.parse(e.body) as {format?:string};}catch{return;}};
const editable=(e:Entity)=>['document','memory','annotation'].includes(e.ref.kind)&&!parsed(e)?.format&&!(e.ref.kind==='document'&&'documentInfo'in e&&e.documentInfo?.format==='attachment');
const body=(e:Entity)=>'body'in e?e.body:'';
type Mutable<T> = T extends string|number|boolean|null|undefined ? T : T extends readonly (infer U)[] ? Mutable<U>[] : { -readonly [K in keyof T]: Mutable<T[K]> };
function clone<T>(v:T):Mutable<T>{return structuredClone(v) as Mutable<T>;}
export class ConsistencyCenter {
  constructor(readonly refactor:RefactorCenter,readonly changes:ChangeSetService){}
  get store(){return this.changes.store;}
  #catalog(scope:StorageScope){return new AnnotationCenter(this.store).catalog(scope).map(c=>c.entity).filter(e=>['element','page','feature','interface','symbol'].includes(e.ref.kind));}
  #audit(scope:StorageScope,id:string){const change=this.changes.view(scope,id);const candidates=change.items.filter(i=>i.id.startsWith('entity:document:')).flatMap(i=>{const after=JSON.parse(i.after) as {entity:Entity};const raw=parsed(after.entity);return raw?.format==='everyonecode.rename'?[auditSchema.parse(raw)]:[];});if(candidates.length!==1)fail('CONFLICT','$.audit','改名快照缺失或重复；保留日志并核对');return{audit:candidates[0]!,change};}
  view(scope:StorageScope,id?:string):ConsistencyView{scopeSchema.parse(scope);const objects=this.#catalog(scope),records=this.store.scan(scope),materials=records.map(r=>r.entity).filter(e=>editable(e)||e.ref.kind==='document'&&'documentInfo'in e&&e.documentInfo?.format==='attachment');
    const catalog=records.flatMap(r=>r.entity.ref.kind==='changeset'&&r.entity.name.startsWith('全局改名 · ')?[{id:r.entity.ref.stableId,name:r.entity.name,status:('status'in r.entity?String(r.entity.status):'unknown')}]:[]);
    return viewSchema.parse({schemaVersion:1,scope,objects,materials,catalog,...(id?this.#audit(scope,id):{}),message:'可靠引用与未同步项分别计数；历史、附件和外部数据保留，默认仅自动应用无歧义且可验证的完整修改'});}
  async plan(scope:StorageScope,request:Extract<ReturnType<typeof requestSchema.parse>,{action:'plan'}>){
    const revision=this.store.revision(scope),records=this.store.scan(scope),target=this.#catalog(scope).find(e=>same(e.ref,request.target));
    if(!target)fail('CONFLICT','$.target','对象版本或所属项目变化；读取当前对象后重新计划');
    checkMemoryContent(request);const selected=target!;
    if(request.mode==='display'&&selected.ref.kind!=='element')fail('CONFLICT','$.mode','仅元素支持单独修改显示文本');
    if(request.mode==='display'&&(request.semanticPlanId||request.bindings.length))fail('CONFLICT','$.mode','显示文本模式不能混入代码或业务资料同步');
    const oldName=request.mode==='display'&&'displayText'in selected?selected.displayText??'':selected.name;
    if(!oldName||request.newName===oldName||!request.newName.trim())fail('INVALID_VALUE','$.newName','填写不同且非空的新名称；空显示文本请在设计属性编辑');
    const issues:Issue[]=[],updates=new Map<string,Proposal['updates'][number]>(),files:Proposal['files'][number][]=[],ids:string[]=[];let reliable=0;
    const issue=(kind:Issue['kind'],reason:string,suggestion:string,material?:EntityRef)=>issues.push({kind,reason,suggestion,...(material?{material}:{})});
    const put=(entity:Entity)=>{const previous=this.store.get(scope,{kind:entity.ref.kind,stableId:entity.ref.stableId});updates.set(key(entity.ref),{entity:advanceSavedEntity(entity,(previous?.entity.ref.version??0)+1),expectedVersion:previous?.entity.ref.version??0});};
    const current=this.store.get(scope,{kind:selected.ref.kind,stableId:selected.ref.stableId});
    if(request.mode==='display'&&!records.some(r=>{if(parsed(r.entity)?.format!=='everyonecode.design')return false;return stateSchema.parse(parsed(r.entity)).design.nodes.some(n=>n.id===selected.ref.stableId);})){fail('UNSUPPORTED_FEATURE','$.mode','该源码对象没有可编辑设计定义；请通过源码/生成器变更修改显示文本，不能只改本地标签冒充运行界面变化');}
    if(current)put(entitySchema.parse({...selected,...(request.mode==='display'?{displayText:request.newName}:{name:request.newName})}));
    let semantic:Awaited<ReturnType<RefactorCenter['prepare']>>|undefined;
    if(request.semanticPlanId){semantic=await this.refactor.prepare(scope,request.semanticPlanId);
      if(!semantic.plan.object||!same(semantic.plan.object,selected.ref))fail('CONFLICT','$.semanticPlanId','代码计划必须有语言服务已验证的同一对象关联；不能用同名或同文件猜测');
      files.push(...semantic.patches);updates.set(key(semantic.indexUpdate.entity.ref),semantic.indexUpdate);reliable+=semantic.plan.edits.length;
      for(const d of semantic.plan.diagnostics)issue('ambiguous',d.message,'核对动态调用/别名及项目外消费者；不将文本替换当语义引用');
      if(/property|field|parameter/i.test(semantic.plan.symbol.kind))issue('external','代码涉及字段或参数，可能是序列化/数据库/外部消费者契约','先保留旧字段兼容读取/双写，独立编写可逆迁移及备份、分批回填与切换验证；本改名不执行SQL或远程数据操作');
    }else if(request.mode==='business'&&selected.ref.kind==='element'&&'source'in selected&&selected.source)issue('ambiguous','未合并代码语义计划；业务名与代码符号分别保留','在上方选择同一对象，生成语义改名计划后填入计划ID；显示文本保持');
    if(selected.ref.kind==='interface')issue('external','接口路径、请求/响应字段及外部消费者尚未迁移','保留旧路由/字段作为兼容入口，发布新旧契约测试，记录客户端切换与回退窗口；数据库字段需独立备份、可逆DDL/回填方案及授权；本次只更新业务名称');
    const nextTarget=updates.get(key(selected.ref))?.entity.ref??selected.ref;
    const isTarget=(r:EntityRef)=>r.identityId===selected.ref.identityId&&r.projectId===selected.ref.projectId&&key(r)===key(selected.ref);
    const advance=(r:EntityRef)=>isTarget(r)?nextTarget:r;
    const touched=new Set(files.map(f=>f.path));
    const source=(s:SourceLocation)=>touched.has(s.path)?{...s,confidence:'stale' as const,reason:'全局改名改变源码；重新分析语义/组件映射后定位'}:s;
    const bindings=new Map<string,Binding[]>();
    if(request.mode==='business')for(const b of request.bindings){const material=records.find(r=>same(r.entity.ref,b.material))?.entity;
      if(!material||!editable(material)||body(material).slice(b.offset,b.offset+b.before.length)!==b.before||b.before!==oldName)fail('CONFLICT','$.bindings','绑定必须是当前可编辑正文中所选对象旧名的精确范围；版本/偏移变化需重新选择');
      const k=key(b.material),list=bindings.get(k)??[];if(list.some(v=>v.offset<b.offset+b.before.length&&b.offset<v.offset+v.before.length))fail('CONFLICT','$.bindings','绑定范围重叠或重复');list.push(b);bindings.set(k,list);}
    for(const record of records){const original=record.entity;let entity=updates.get(key(original.ref))?.entity??original;const raw=parsed(original);
      if(raw?.format==='everyonecode.design'){
        const state=stateSchema.parse(raw),design=clone(state);let changed=false;
        if(selected.ref.kind==='element'){for(const n of design.design.nodes)if(n.id===selected.ref.stableId){if(request.mode==='display')n.props.text=request.newName;else{n.name=request.newName;for(const c of design.design.components)if(c.nodeId===n.id)c.name=request.newName;}changed=true;reliable++;}}
        if(request.mode==='business'&&selected.ref.kind==='page')for(const p of design.design.pages)if(p.id===selected.ref.stableId){p.name=request.newName;changed=true;reliable++;}
        if(request.mode==='business')for(const n of design.design.nodes)if(typeof n.props.note==='string'&&n.props.note.includes(oldName))issue('ambiguous','设计备注存在未绑定旧名：'+n.name,'核对备注实际指向，在设计属性或对象备注中显式修订；不将同名自然语言当对象引用',original.ref);
        if(changed){if(request.mode==='display'&&design.design.sources.some(s=>s.nodeId===selected.ref.stableId))issue('stale','设计显示文本需回写运行源码','在生成器预览增量差异并应用、运行验证；本次设计修改不冒充原生/浏览器界面已改变',original.ref);const ref={...original.ref,version:original.ref.version+1};design.design.ref={...design.design.ref,version:ref.version};put(entitySchema.parse({...original,ref,body:JSON.stringify(design)}));}continue;
      }
      if(request.mode==='display')continue;
      if(raw?.format==='everyonecode.structure'){
        const s=structureSchema.parse(raw),g=clone(s.generated);let changed=false;
        if(g.sources.some(s=>touched.has(s.path)))issue('stale','逻辑结构源码证据需重新定位：'+original.name,'已按对象ID同步名称；改名后的AST位置需显式重建或外部编辑触发增量扫描。主动刷新会产生后续资料版本，撤销前先核对',original.ref);
        if(isTarget(g.owner)){g.owner=advance(g.owner);g.name=request.newName;changed=true;reliable++;}
        for(const f of g.facts){if(f.object&&isTarget(f.object)){f.object=advance(f.object);
          const suffix=' 源码映射或逻辑索引待核对';
          const exactTemplate=f.kind==='unknown'&&f.label===oldName+suffix&&f.evidence==='当前源码哈希/组件范围无法可靠核对；不会按同名重绑或携带整个文件';
          const designTemplate=f.design&&f.anchor?.startsWith('node:'+selected.ref.stableId)&&f.label.startsWith(oldName)&&['element','event','constraint'].includes(f.kind);
          const moduleTemplate=f.kind==='module'&&f.evidence==='当前对象目录'&&/^(?:page|feature): /.test(f.label)&&f.label.split(': ').slice(1).join(': ')===oldName;
          if(f.label===oldName||exactTemplate||designTemplate){f.label=request.newName+f.label.slice(oldName.length);reliable++;}
          else if(moduleTemplate){f.label=f.label.slice(0,f.label.indexOf(': ')+2)+request.newName;reliable++;}
          else if(f.label.includes(oldName))issue('ambiguous','结构事实含自然语言旧名：'+f.label,'核对事实语义后在结构中心重建/修订，不按词语替换',original.ref);changed=true;
        }if(f.source&&touched.has(f.source.path)){f.source=source(f.source);changed=true;}}
        g.dependencies=g.dependencies.map(r=>{if(isTarget(r))changed=true;return advance(r);});
        g.edges=g.edges.map(e=>{if(isTarget(e.from)||isTarget(e.to))changed=true;return{...e,from:advance(e.from),to:advance(e.to),...(e.source?{source:source(e.source)}:{})};});
        g.sources=g.sources.map(s=>{if(touched.has(s.path))changed=true;return source(s);});
        if(changed){g.summary=`${g.name} · ${g.level}\n`+g.facts.map(f=>`[${f.confidence}] ${f.kind}: ${f.label}`).join('\n');put(entitySchema.parse({...original,body:JSON.stringify({...s,generated:g,generatedVersion:s.generatedVersion+1,generatedAt:new Date().toISOString(),fingerprint:structureFingerprint(g)})}));}continue;
      }
      // Other structured documents are owned by their services. They are never recursively text-replaced.
      if(raw?.format){if(['everyonecode.rename','everyonecode.semantic-refactor'].includes(raw.format))continue;if(body(original).includes(selected.ref.stableId)&&body(original).includes(oldName)||files.length&&['everyonecode.api-index','everyonecode.structure-sources','everyonecode.source-import','everyonecode.flutter-import'].includes(raw.format))issue('stale','服务索引/历史资料保留旧快照：'+original.name,'使用所属服务刷新当前索引；原历史事实和原ID保留。自动索引在源码/对象无外部变化时保留本次可撤销状态，外部编辑仍触发增量刷新',original.ref);continue;}
      let changed=updates.has(key(original.ref));
      if(entity.ref.kind==='relation'&&'from'in entity&&(isTarget(entity.from)||isTarget(entity.to))){entity=entitySchema.parse({...entity,from:advance(entity.from),to:advance(entity.to)});changed=true;reliable++;}
      if(entity.ref.kind==='element'&&'page'in entity&&isTarget(entity.page)){entity=entitySchema.parse({...entity,page:advance(entity.page)});changed=true;reliable++;}
      if('objects'in entity){const refs=entity.objects.map(advance);if(!same(refs,entity.objects)){entity=entitySchema.parse({...entity,objects:refs});changed=true;reliable++;}}
      if(entity.ref.kind==='document'&&'documentInfo'in entity&&entity.documentInfo){const objects=entity.documentInfo.objects.map(advance);if(!same(objects,entity.documentInfo.objects)){entity=entitySchema.parse({...entity,documentInfo:{...entity.documentInfo,objects}});changed=true;reliable++;}}
      if('source'in entity&&entity.ref.kind!=='memory'&&entity.source&&touched.has((entity.source as SourceLocation).path)){entity=entitySchema.parse({...entity,source:source(entity.source as SourceLocation)});changed=true;}
      if('body'in entity){
        if(entity.ref.kind==='document'&&'documentInfo'in entity)for(const note of entity.documentInfo?.notes??[])if(note.body.includes(oldName))issue('ambiguous','文档段落备注有未绑定旧名：'+entity.name,'在文档中心核对并追加修订说明；原备注的时间和历史语义保留',original.ref);
        const attachment=entity.ref.kind==='document'&&'documentInfo'in entity&&entity.documentInfo?.format==='attachment';
        const associated=('objects'in original&&original.objects.some(isTarget))||(original.ref.kind==='document'&&'documentInfo'in original&&original.documentInfo?.objects.some(isTarget));
        if(attachment){if(associated)issue('attachment','不可编辑附件：'+original.name,'生成可编辑修订版，核对对象 '+selected.ref.stableId+' 的 '+oldName+' → '+request.newName+'；原附件字节与哈希保留，未同步',original.ref);}
        else if(editable(original)){
          const text=body(entity),edits=(bindings.get(key(entity.ref))??[]).map(b=>({offset:b.offset,length:b.before.length,after:request.newName}));
          // Explicit stable-object Markdown links provide reference evidence independent of wording.
          const pattern=/\[([^\]\r\n]+)\]\(ec:\/\/(element|page|feature|interface|symbol)\/([0-9a-f-]{36})\)/g;
          for(const match of text.matchAll(pattern))if(match[2]===selected.ref.kind&&match[3]===selected.ref.stableId){if(match[1]===oldName){const offset=match.index!+1;if(!edits.some(e=>e.offset===offset))edits.push({offset,length:oldName.length,after:request.newName});}else issue('ambiguous','稳定ID链接有不同的自定义标签：'+match[1],'核对该标签是别名、描述还是当前名称；未修改自定义文本',original.ref);}
          edits.sort((a,b)=>b.offset-a.offset);for(let i=1;i<edits.length;i++)if(edits[i]!.offset+edits[i]!.length>edits[i-1]!.offset)fail('CONFLICT','$.bindings','显式链接与人工范围重叠');
          let after=text;for(const e of edits){after=after.slice(0,e.offset)+e.after+after.slice(e.offset+e.length);reliable++;}
          // Remaining same-name words are candidates, including unassociated documents; never auto-edit them.
          let remaining=text;for(const e of edits)remaining=remaining.slice(0,e.offset)+' '.repeat(e.length)+remaining.slice(e.offset+e.length);
          if(remaining.includes(oldName))issue('ambiguous',(associated?'关联资料仍含未绑定旧名：':'同名文本无引用证据：')+original.name,'选中确实引用该对象的正文范围后绑定；同名无关内容保持原样',original.ref);
          if(after!==text){entity=entitySchema.parse({...entity,body:after});changed=true;}
        }
      }
      if(changed)put(entity);
    }
    if(request.mode==='business')for(const r of this.store.scan({...scope,projectId:null})){const e=r.entity;if(e.ref.kind==='memory'&&'body'in e&&(e.body.includes(oldName)||'objects'in e&&e.objects.some(isTarget)))issue('scope','身份范围长期记忆需独立复核：'+e.name,'长期记忆可能跨项目使用；在记忆中心核对范围后显式修订，本项目变更集不跨范围覆盖',e.ref);}
    // Advance only current projection/selection metadata. Provenance and historical snapshots stay byte-for-byte facts.
    const designs=records.filter(r=>parsed(r.entity)?.format==='everyonecode.design'&&updates.has(key(r.entity.ref)));
    const designRef=(r:EntityRef)=>{const d=designs.find(d=>same(d.entity.ref,r));return d?updates.get(key(r))!.entity.ref:r;};
    for(const r of records){let e=updates.get(key(r.entity.ref))?.entity??r.entity,changed=false;
      if('designOrigin'in e&&e.designOrigin){const ref=designRef(e.designOrigin);if(!same(ref,e.designOrigin)){e=entitySchema.parse({...e,designOrigin:ref});changed=true;}}
      if(e.ref.kind==='annotation'&&'annotationInfo'in e&&e.annotationInfo){const info=e.annotationInfo,design=info.design&&designRef(info.design),selection=info.selection;
        if(design&&!same(design,info.design)||selection&&selection.sources.some(s=>touched.has(s.path))){e=entitySchema.parse({...e,annotationInfo:{...info,...(design?{design}:{}),...(selection?{selection:{...selection,page:advance(selection.page),...(selection.sources.some(s=>touched.has(s.path))?{confidence:'stale',reason:'全局改名后重新选择运行元素',sources:selection.sources.map(source)}:{})}}:{})}});changed=true;}}
      if(changed)put(e);
    }
    if(!current&&!updates.size)fail('UNSUPPORTED_FEATURE','$.target','没有可写对象或设计定义，不能创建脱离原对象的同名副本');
    const guardObjects=records.filter(r=>['page','element','feature','relation','interface'].includes(r.entity.ref.kind)||parsed(r.entity)?.format==='everyonecode.design').map(r=>(updates.get(key(r.entity.ref))?.entity??r.entity).ref);
    const sourceBaseline=semantic?.afterManifest??await this.refactor.manifest(scope);
    const audit:RenameAudit=auditSchema.parse({format:'everyonecode.rename',schemaVersion:1,id:createStableId(),target:selected.ref,oldName,newName:request.newName,mode:request.mode,...(semantic?{semanticPlanId:semantic.plan.id,oldCodeName:semantic.plan.symbol.name,newCodeName:semantic.plan.newName}:{}),issues,reliable:reliable+1,complete:issues.length===0,autoEligible:issues.length===0&&(!files.length||request.checks.length>0),timestamp:new Date().toISOString(),sourceBaseline,guardObjects,aliases:[{ref:selected.ref,name:oldName,version:selected.ref.version}]});
    const auditEntity=entitySchema.parse({schemaVersion:1,ref:{...scope,kind:'document',stableId:audit.id,version:1},name:('改名记录 · '+oldName+' → '+request.newName).slice(0,200),documentType:'other',status:'draft',body:JSON.stringify(audit)});put(auditEntity);
    for(const u of updates.values())ids.push('entity:'+key(u.entity.ref));for(const f of files)ids.push('file:'+f.path);
    if(this.store.revision(scope)!==revision)fail('CONFLICT','$.revision','计划期间资料变化；保留原资料并重新计划');
    const proposal=proposalSchema.parse({schemaVersion:1,name:('全局改名 · '+audit.id).slice(0,200),files,updates:[...updates.values()],...(semantic?{semanticBaseline:semantic.plan.files}:{}),checks:request.checks,dependencies:ids.map(item=>({item,requires:ids.filter(i=>i!==item)})),validations:issues.length?[{name:'global-reference-review',result:'not_run',reason:`仍有 ${issues.length} 项未同步/待核对；仅可人工审核后应用可靠部分`}]:[],externalEffects:[]});
    const change=await this.changes.plan(scope,proposal);return this.view(scope,change.current!.ref.stableId);
  }
  async execute(input:unknown,activeScope:StorageScope){const command=commandSchema.parse(input);try{const scope=scopeSchema.parse(activeScope);if(command.name!=='consistency.execute'||command.identityId!==scope.identityId||command.projectId!==scope.projectId)fail('CONFLICT','$.scope','全局改名须匹配当前窗口身份和项目');const request=requestSchema.parse(command.payload);let value;
    if(request.action==='plan')value=await this.plan(scope,request);
    else if(request.action==='read')value=this.view(scope,request.id);
    else{const {audit,change}=this.#audit(scope,request.id);
      if(request.action==='apply'){if(audit.issues.length&&!request.reviewedPending)fail('CONFLICT','$.issues','先逐项核对未同步项；有遗漏不能声称全量同步');if(request.policy==='safe-auto'&&!audit.autoEligible)fail('CONFLICT','$.policy','存在歧义、外部迁移或缺代码验证；仅允许预览后显式应用');}
      const payload=request.action==='apply'?{action:'apply',id:request.id,selected:change.items.map(i=>i.id),automatic:request.policy==='safe-auto'}:{action:request.action,id:request.id};
      const result=await this.changes.execute({...command,name:'changes.execute',payload},scope);if(!result.ok)return result;
      value=this.view(scope,request.id);}
    return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:true,value});
    }catch(e){return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:false,error:storageError(e)});}}
}
