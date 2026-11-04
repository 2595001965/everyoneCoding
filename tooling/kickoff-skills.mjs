import { readdir, readFile, writeFile, mkdir, mkdtemp, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
const root=process.cwd(), out=resolve(root,'artifacts/evidence/T064');await mkdir(out,{recursive:true});
const backup=await mkdtemp(resolve(tmpdir(),'everyonecode-T064-'));
const files=[];async function walk(dir){for(const e of await readdir(resolve(root,dir),{withFileTypes:true})){if(['node_modules','dist','.git','build','.dart_tool'].includes(e.name)||e.isSymbolicLink())continue;const p=dir+'/'+e.name;if(e.isDirectory())await walk(p);else files.push(p);}}
for(const p of ['apps/desktop/src','packages','tests','tooling','docs'])await walk(p);
files.push('package.json','pnpm-lock.yaml','pnpm-workspace.yaml','tsconfig.base.json');
const rows=[];for(const p of files){const data=await readFile(resolve(root,p));const dest=resolve(backup,p);await mkdir(dirname(dest),{recursive:true});await copyFile(resolve(root,p),dest);rows.push({path:p,sha256:createHash('sha256').update(data).digest('hex')});}
const tasks=JSON.parse(await readFile('docs/coding/tasks.json','utf8')).tasks;
const ready=t=>t.dependencies.every(id=>{const d=tasks.find(x=>x.id===id);return d.status==='done'||t.dependencyPolicy!=='all_done'&&d.status==='implemented'&&d.contractReady;});
const reports=[];for(const p of files.filter(p=>/^docs\/coding\/reports\/T\d+\.md$/.test(p))){const body=await readFile(p,'utf8');reports.push({path:p,sha256:rows.find(r=>r.path===p).sha256,conclusions:body.split(/\r?\n/).filter(l=>/最终状态|继承|未通过|not_run|incomplete/.test(l))});}
await writeFile(resolve(out,'kickoff.json'),JSON.stringify({at:new Date().toISOString(),backup,files:rows,selected:'T064',executable:tasks.filter(t=>t.status==='todo'&&ready(t)).map(t=>t.id)},null,2));
await writeFile(resolve(out,'reports-audit.json'),JSON.stringify(reports,null,2));console.log(JSON.stringify({backup,files:rows.length,reports:reports.length}));
