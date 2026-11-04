import {mkdir,readdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),out=resolve(root,'artifacts/evidence/T057');await mkdir(out,{recursive:true});
const sha=b=>createHash('sha256').update(b).digest('hex'),files=[];
async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){if(['node_modules','dist','build','.dart_tool','.git','runtime','evidence'].includes(e.name))continue;const p=resolve(dir,e.name);if(e.isDirectory())await walk(p);else if(!e.name.startsWith('.env'))files.push(p);}}
for(const d of ['apps','packages','tooling','tests','docs'])await walk(resolve(root,d));
for(const p of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','README.md'])files.push(resolve(root,p));
const manifest=[];for(const p of files){const path=relative(root,p).replaceAll('\\','/'),bytes=await readFile(p),dest=resolve(out,'original-sources',path);await mkdir(resolve(dest,'..'),{recursive:true});await copyFile(p,dest);manifest.push({path,sha256:sha(bytes)});}
const index=JSON.parse(await readFile('docs/coding/tasks.json','utf8')),eligible=t=>t.dependencies.every(id=>{const d=index.tasks.find(t=>t.id===id);return t.dependencyPolicy==='all_done'?d.status==='done':d.status==='done'||d.status==='implemented'&&d.contractReady;});
await writeFile(resolve(out,'kickoff.json'),JSON.stringify({task:'T057',recordedAt:new Date().toISOString(),candidates:index.tasks.filter(t=>t.status==='todo'&&eligible(t)).map(t=>t.id),selected:'T057',reason:'Reuse verified usage, pricing, ledger and Agent contracts; preserve all incomplete external checks',files:manifest},null,2));
const task=index.tasks.find(t=>t.id==='T057');task.status='in_progress';task.report='docs/coding/reports/T057.md';await writeFile('docs/coding/tasks.json',JSON.stringify(index,null,2)+'\n');console.log({saved:manifest.length,candidates:index.tasks.filter(t=>t.status==='todo'&&eligible(t)).map(t=>t.id)});
