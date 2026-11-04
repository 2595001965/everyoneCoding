import {readFile,readdir} from 'node:fs/promises';import {resolve} from 'node:path';
import {dartAnalyze} from '../../../packages/refactor/dist/index.js';
process.env.EVERYONECODE_FLUTTER_SDK=resolve('artifacts/tools/flutter-3.47.7/flutter');
const dirs=(await readdir('artifacts/runtime',{withFileTypes:true})).filter(d=>d.name.startsWith('T046-')).map(d=>d.name);
let sources;
for(const dir of dirs){const source=resolve('artifacts/runtime',dir,'source');try{const content=await readFile(resolve(source,'lib/page.dart'),'utf8');if(content.includes('extends StatelessWidget')){sources=[{path:'lib/page.dart',content},{path:'lib/service.dart',content:await readFile(resolve(source,'lib/service.dart'),'utf8')},{path:'test/rename_test.dart',content:await readFile(resolve(source,'test/rename_test.dart'),'utf8')}];break;}}catch{/* other fixture */}}
console.log('fixture',sources?.map(f=>f.path));const a=await dartAnalyze(sources,new AbortController().signal,undefined,resolve('artifacts/runtime'),console.log);
console.log('symbols',a.symbols);console.log(await dartAnalyze(sources,new AbortController().signal,{symbol:a.symbols.find(s=>s.name==='submit'&&s.path==='lib/service.dart'),newName:'saveItem'},resolve('artifacts/runtime'),console.log));
