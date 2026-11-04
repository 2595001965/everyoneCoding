import { mkdtemp,mkdir,writeFile } from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {LocalStore} from '../../packages/storage/dist/index.js';
import {JobRunner} from '../../packages/runtime/dist/index.js';
import {ProjectService} from '../../packages/projects/dist/index.js';
import {ChangeSetService} from '../../packages/changesets/dist/index.js';
import {RefactorCenter,refactorCommand} from '../../packages/refactor/dist/index.js';
import {createStableId} from '../../packages/domain/dist/index.js';
import {entitySchema} from '../../packages/contracts/dist/index.js';
import {root} from '../../tooling/process.mjs';
export const hash=s=>createHash('sha256').update(s).digest('hex');
export const tsSource=`export function submit(value:number):number;\nexport function submit(value:number){return value+1;}\nexport function unrelated(){const submit=7;return submit;}\nexport const label='submit';\n`;
export const pageSource=id=>`import {submit as save} from './logic.js';\nexport function onSubmit(){return save(2);}\nexport function Page(){return <button data-ec-node="${id}" onClick={onSubmit}>submit</button>;}\n`;
export const dartSource=`int submit(int value) => value + 1;\nint unrelated() { int submit = 7; return submit; }\nconst label = 'submit';\n`;
export const dartPage=`import 'service.dart';\nclass ActionButton { int press() => submit(2); }\nvoid main() { print(ActionButton().press()); print(unrelated()); print(label); }\n`;
export async function refactorFixture({dart=false}={}){
  await mkdir(resolve(root,'artifacts/runtime'),{recursive:true});const directory=await mkdtemp(resolve(root,'artifacts/runtime/T046-')),source=resolve(directory,'source');await mkdir(source);
  const database=resolve(directory,'storage/everyonecode.sqlite'),store=new LocalStore(database),identity=store.createIdentity('语义改名验收'),project=store.createProject(identity.ref.stableId,'引用隔离样本',{schemaVersion:1,root:source,removed:false,lastOpenedAt:new Date().toISOString(),config:{schemaVersion:1,services:[]}}),scope={identityId:identity.ref.stableId,projectId:project.ref.stableId};
  const pageId=createStableId(),elementId=createStableId(),page=entitySchema.parse({schemaVersion:1,ref:{...scope,kind:'page',stableId:pageId,version:1},name:'表单',target:dart?'android':'web',route:'/form'}),path=dart?'lib/page.dart':'Page.tsx',content=dart?dartPage:pageSource(elementId);
  await mkdir(resolve(source,'lib'),{recursive:true});await writeFile(resolve(source,dart?'lib/service.dart':'logic.ts'),dart?dartSource:tsSource);await writeFile(resolve(source,path),content);
  const element=entitySchema.parse({schemaVersion:1,ref:{...scope,kind:'element',stableId:elementId,version:1},name:'提交按钮业务名称',displayText:'submit',page:page.ref,source:{adapter:dart?'flutter-source':'react-source',adapterVersion:'1',path,revision:hash(content),anchor:dart?'lib/page.dart:ActionButton':`Page.tsx:Page:${elementId}:button`,symbolId:elementId,confidence:'exact',displayLine:dart?2:3}});store.saveBatch(scope,[{entity:page,expectedVersion:0},{entity:element,expectedVersion:0}]);
  const runner=new JobRunner(database,{roots:[source],tools:{node:process.execPath}}),projects=new ProjectService(database,runner),changes=new ChangeSetService(projects,resolve(directory,'changesets')),center=new RefactorCenter(projects,changes);
  const call=async payload=>{const r=await center.execute(refactorCommand(scope,payload),scope);if(!r.ok)throw Error(JSON.stringify(r.error));return r.value;};
  const close=async()=>{await projects.close();await runner.close();store.close();};return{directory,source,database,store,scope,runner,projects,changes,center,element,call,close};
}
