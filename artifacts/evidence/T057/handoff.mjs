import {readFile,readdir,writeFile} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),evidence=resolve(root,'artifacts/evidence/T057'),sha=b=>createHash('sha256').update(b).digest('hex');
const kickoff=JSON.parse(await readFile(resolve(evidence,'kickoff.json'),'utf8')),changes=[],unchanged=[];
for(const f of kickoff.files){const original=await readFile(resolve(evidence,'original-sources',f.path));if(sha(original)!==f.sha256)throw Error('Snapshot changed '+f.path);const after=await readFile(resolve(root,f.path));(sha(after)===f.sha256?unchanged:changes).push(f.path);}
const before=JSON.parse(await readFile(resolve(evidence,'original-sources/docs/coding/tasks.json'),'utf8')),after=JSON.parse(await readFile(resolve(root,'docs/coding/tasks.json'),'utf8'));
for(const t of before.tasks){const next=after.tasks.find(v=>v.id===t.id);if(t.id!=='T057'&&JSON.stringify(t)!==JSON.stringify(next))throw Error('Another task changed '+t.id);}
const normalize=index=>({...index,tasks:index.tasks.map(t=>t.id==='T057'?{...t,status:'todo',contractReady:false,report:null}:t)});if(JSON.stringify(normalize(before))!==JSON.stringify(normalize(after)))throw Error('Task graph or metadata changed');
if(sha(await readFile('docs/软件需求文档.md')).toUpperCase()!==before.source.sha256)throw Error('PRD changed');
const reports=kickoff.files.filter(f=>/^docs\/coding\/reports\/T\d{3}\.md$/.test(f.path));if(reports.some(f=>changes.includes(f.path)))throw Error('Prior report changed');
const artifacts=[];async function walk(dir){for(const f of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,f.name);if(f.isDirectory())await walk(path);else artifacts.push({path:relative(root,path).replaceAll('\\','/'),sha256:sha(await readFile(path))});}}
for(const d of ['packages/budget/dist','packages/usage/dist','packages/providers/dist','packages/pricing/dist','packages/ui/dist','apps/desktop/dist','apps/platform-api/dist','apps/portal/dist'])await walk(resolve(root,d));
const verification=JSON.parse(await readFile(resolve(evidence,'current-verification.json'),'utf8'));if(verification.localResult!=='passed')throw Error('Local verification did not pass');
const result={task:'T057',recordedAt:new Date().toISOString(),status:after.tasks.find(t=>t.id==='T057'),sourceSnapshotCount:kickoff.files.length,changedExistingFiles:changes,unchangedExistingCount:unchanged.length,predecessorReportsPreserved:reports.length,otherTasksPreserved:66,PRDPreserved:true,verification:verification.runDirectory,localResult:verification.localResult,externalResult:verification.externalResult,releaseReady:false,releaseGates:after.tasks.filter(t=>['T045','T066'].includes(t.id)).map(t=>({id:t.id,policy:t.dependencyPolicy,unmet:t.dependencies.filter(id=>after.tasks.find(v=>v.id===id).status!=='done')})),artifacts};
await writeFile(resolve(evidence,'handoff.json'),JSON.stringify(result,null,2));console.log({changedExisting:changes.length,preservedReports:reports.length,artifacts:artifacts.length,status:result.status.status});
