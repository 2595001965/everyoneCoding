import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {refactorFixture,hash} from './refactor.mjs';
import {DocumentCenter} from '../../packages/documents/dist/index.js';
import {MemoryCenter} from '../../packages/memory/dist/index.js';
import {AnnotationCenter,annotationCommand} from '../../packages/annotations/dist/index.js';
import {StructureCenter} from '../../packages/structure-index/dist/index.js';
import {ConsistencyCenter,consistencyCommand} from '../../packages/consistency/dist/index.js';
export async function consistencyFixture({dart=false,attachment=false,unrelated=true}={}){
 const f=await refactorFixture({dart}),documents=new DocumentCenter(f.store),memories=new MemoryCenter(f.store);
 if(!dart){const frontend=`import {submit} from './backend.js';\nexport function Page(){return <button data-ec-node="${f.element.ref.stableId}" onClick={submit}>显示文字不变</button>;}\n`,backend='export function submit(){return 3;}\nexport function other(){const submit=7;return submit;}\n';await writeFile(resolve(f.source,'Page.tsx'),frontend);await writeFile(resolve(f.source,'backend.ts'),backend);await writeFile(resolve(f.source,'server.ts'),"import {submit} from './backend.js';\nexport function handle(){return submit();}\n");f.element={...f.element,ref:{...f.element.ref,version:2},source:{...f.element.source,revision:hash(frontend)}};f.store.save(f.scope,{entity:f.element,expectedVersion:1});}
 const oldName=f.element.name,link=`[${oldName}](ec://element/${f.element.ref.stableId})`;
 let doc=documents.create(f.scope,'绑定对象的需求','requirements',link+'\n\n保留无关段落','markdown');doc=documents.associate(f.scope,doc.ref.stableId,doc.ref.version,f.element.ref);doc=documents.confirm(f.scope,doc.ref.stableId,doc.ref.version);
 const memory=memories.execute(f.scope,{action:'create',category:'project',name:'操作约定',body:link,objects:[f.element.ref]}).current.memory;
 const n=await new AnnotationCenter(f.store).execute(annotationCommand(f.scope,{action:'create',id:crypto.randomUUID(),target:{ref:f.element.ref},body:link,source:'实际对象备注'}),f.scope);if(!n.ok)throw Error(JSON.stringify(n));
 const note=f.store.scan(f.scope).find(r=>r.entity.ref.kind==='annotation').entity;
 let extra,attach;if(unrelated)extra=documents.create(f.scope,'同名但无关的对象','other',oldName,'text');if(attachment){attach=documents.import(f.scope,'无法编辑.pdf','other',Buffer.from('%PDF-opaque\0').toString('base64'));attach=documents.associate(f.scope,attach.ref.stableId,attach.ref.version,f.element.ref);}
 const structures=new StructureCenter(f.store);await structures.refresh(f.scope,false,true);
 const center=new ConsistencyCenter(f.center,f.changes),call=async payload=>{const r=await center.execute(consistencyCommand(f.scope,payload),f.scope);if(!r.ok)throw Error(JSON.stringify(r.error));return r.value;};
 const prepare=async()=>{let v=await f.call({action:'scan'});v=await f.call({action:'plan',symbol:v.symbols.find(s=>s.name==='submit'&&s.path===(dart?'lib/service.dart':'backend.ts')),newName:'saveItem',object:f.element.ref});return v.plan.id;};
 const plan=async({semanticPlanId,...rest}={})=>call({action:'plan',target:f.element.ref,newName:'保存业务',mode:'business',bindings:[],checks:[],...(semanticPlanId?{semanticPlanId}:{}),...rest});
 return{...f,documents,memories,doc,memory,note,extra,attach,structures,global:center,globalCall:call,prepare,plan};
}
