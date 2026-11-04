import { readFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { run } from './process.mjs';
const dir='artifacts/evidence/T054',result=JSON.parse(await readFile(dir+'/verification.json','utf8'));
if(result.localResult!=='passed'||result.results.length!==6||result.results.some(r=>r.exitCode!==0))throw new Error('T054 verification incomplete');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const artifact of result.artifacts)if(hash(await readFile(artifact.path))!==artifact.sha256)throw new Error('Verified artifact changed: '+artifact.path);
const original=JSON.parse(await readFile(dir+'/original-files.json','utf8')),allowed=new Set(['docs/coding/tasks.json','packages/contracts/src/index.ts','apps/platform-api/src/server.ts','apps/platform-api/src/accounts/migrate.ts','apps/portal/src/main.tsx','tooling/workspace.mjs','tooling/verify-task.mjs']);
const changed=[];for(const file of original){if(hash(await readFile(file.path))!==file.sha256){changed.push(file.path);if(!allowed.has(file.path))throw new Error('Unexpected preexisting file modification: '+file.path);}}
const tasks=JSON.parse(await readFile('docs/coding/tasks.json','utf8')),before=JSON.parse(await readFile(dir+'/original-sources/docs/coding/tasks.json','utf8'));
for(const t of tasks.tasks){if(t.id==='T054')continue;if(JSON.stringify(t)!==JSON.stringify(before.tasks.find(x=>x.id===t.id)))throw new Error('Other task modified: '+t.id);}
if(JSON.stringify({...tasks,tasks:[]})!==JSON.stringify({...before,tasks:[]}))throw new Error('Task metadata modified');
const own=tasks.tasks.find(t=>t.id==='T054'),baseline=before.tasks.find(t=>t.id==='T054');
for(const key of Object.keys(own).filter(k=>!['status','contractReady','report'].includes(k)))if(JSON.stringify(own[key])!==JSON.stringify(baseline[key]))throw new Error('Task scope changed');
const gates=[];for(const id of ['T045','T066']){const outcome=await run(process.execPath,['tooling/verify-task.mjs',id],{echo:false});if(outcome.exitCode!==2)throw new Error('Unexpected release verification result');gates.push({task:id,exitCode:outcome.exitCode,output:outcome.output,notDone:tasks.tasks.find(t=>t.id===id).dependencies.filter(dep=>tasks.tasks.find(t=>t.id===dep).status!=='done')});}
const billing=JSON.parse(await readFile(resolve(result.runDirectory,'contracts/ledger-tests.json'),'utf8')),ui=JSON.parse(await readFile(resolve(result.runDirectory,'ledger-ui/ledger-smoke.json'),'utf8'));
if(billing.checks.length!==11||billing.checks.some(c=>c.result!=='passed')||ui.checks.length!==8||ui.checks.some(c=>c.result!=='passed'))throw new Error('Acceptance evidence incomplete');
const report=await readFile('docs/coding/reports/T054.md','utf8');if(!report.includes(result.runDirectory))throw new Error('Report points to wrong verification run');
for(const match of report.matchAll(/\]\(([^)]+)\)/g)){if(/^https?:/.test(match[1]))continue;await readFile(resolve('docs/coding/reports',match[1]));}
own.status='done';own.contractReady=true;own.report='docs/coding/reports/T054.md';await writeFile('docs/coding/tasks.json',JSON.stringify(tasks,null,2)+'\n');
await writeFile(dir+'/handoff.json',JSON.stringify({recordedAt:new Date().toISOString(),task:'T054',status:own.status,contractReady:own.contractReady,protectedOriginalFiles:original.length,changedOriginalFiles:changed,otherTasksUnchanged:66,verifiedArtifacts:result.artifacts.length,billingChecks:billing.checks.length,uiChecks:ui.checks.length,gates,externalResult:'incomplete',releaseReady:false},null,2)+'\n');
console.log('T054 done; 66 other tasks unchanged; verified artifacts and report links preserved; releaseReady=false');
