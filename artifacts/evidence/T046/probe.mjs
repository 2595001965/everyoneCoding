import {language} from '../../../packages/refactor/dist/typescript.js';
import {refactorFixture,tsSource} from '../../../tests/fixtures/refactor.mjs';
const files=[{path:'logic.ts',content:tsSource},{path:'use.ts',content:"import {submit as alias} from './logic.js'; export const result=alias(2);"}];
const l=language(files);console.log(l.service.findRenameLocations('/__everyonecode__/logic.ts',16,false,false,true));l.close();
process.env.EVERYONECODE_FLUTTER_SDK=process.cwd()+'/artifacts/tools/flutter-3.47.7/flutter';const f=await refactorFixture({dart:true});try{await f.center.refresh(f.scope);let v=await f.center.view(f.scope);await f.center.plan(f.scope,v.symbols.find(s=>s.path==='lib/service.dart'&&s.name==='submit'),'saveItem',f.element.ref);console.log((await f.center.view(f.scope)).plan);}finally{await f.close();}
