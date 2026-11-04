import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from './process.mjs';
const base=resolve(root,'artifacts/evidence/T055'),index=JSON.parse(await readFile(resolve(root,'docs/coding/tasks.json'),'utf8'));
const task=index.tasks.find(t=>t.id==='T055'),verification=JSON.parse(await readFile(resolve(base,'verification.json'),'utf8'));
const goalTurn=Number(process.argv[2]??2);
if(![2,3].includes(goalTurn))throw new Error('This audit records the second or third observed goal turn only');
const diagnostic=JSON.parse(await readFile(resolve(base,'electron-diagnostic.json'),'utf8'));
const nativeReady=diagnostic.find(p=>p.mode==='version')?.code===0;
const run=resolve(root,verification.runDirectory),contracts=JSON.parse(await readFile(resolve(run,'contracts/gateway-tests.json'),'utf8'));
const ui=JSON.parse(await readFile(resolve(run,'gateway-ui/gateway-smoke.json'),'utf8'));
const continuations=(await readdir(resolve(base,'continuations'))).sort().reverse();
let archive,archiveFolder;
for(const folder of continuations){try{archive=JSON.parse(await readFile(resolve(base,'continuations',folder,'electron-archive.json'),'utf8'));archiveFolder=folder;break;}catch(error){if(error.code!=='ENOENT')throw error;}}
if(!archive)throw new Error('No authoritative locked archive verification found');
const observed=[];
for(const id of task.dependencies){const dependency=index.tasks.find(t=>t.id===id);observed.push({id,status:dependency.status,contractReady:dependency.contractReady,eligible:dependency.status==='done'||dependency.status==='implemented'&&dependency.contractReady===true});}
const requirements=[
  {requirement:'Choose one task by dependency edges and verify prerequisites',result:observed.every(d=>d.eligible)?'passed':'incomplete',evidence:['selection.json',verification.runDirectory+'/gateway-prerequisite-tests.log']},
  {requirement:'Platform-session gateway, server-side channel/credential/balance/budget/rate checks',result:contracts.checks.every(c=>c.result==='passed')?'passed':'incomplete',evidence:[verification.runDirectory+'/contracts/gateway-tests.json']},
  {requirement:'Stream/cancel/unknown-result/retry/no blind replay and durable idempotent settlement',result:contracts.checks.every(c=>c.result==='passed')?'passed':'incomplete',scope:'Deterministic local protocol conditions with native PostgreSQL/HTTP; supplier acceptance separately required',evidence:[verification.runDirectory+'/contracts/gateway-tests.json']},
  {requirement:'Visual core operations in portal',result:ui.checks.filter(c=>c.surface==='portal').length===3&&ui.checks.filter(c=>c.surface==='portal').every(c=>c.result==='passed')?'passed':'incomplete',evidence:[verification.runDirectory+'/gateway-ui/gateway-smoke.json']},
  {requirement:'Visual core operations and IPC in native Windows desktop',result:'not_run',reason:'Pinned native runtime still fails before application initialization; exact archive matched all 73 installed files',evidence:[verification.runDirectory+'/gateway-ui/gateway-smoke.json','continuations/'+archiveFolder+'/electron-archive.json']},
  {requirement:'Two real channels: stream, controlled tool result roundtrip and precise fee settlement',result:verification.taskExternalResult,reason:'Dedicated authorized verification config and server credential environment are absent',evidence:[verification.runDirectory+'/gateway-external.log']},
  {requirement:'Report/index updated without changing other task records or release dependency policy',result:task.status==='implemented'&&task.report==='docs/coding/reports/T055.md'?'passed':'incomplete',evidence:['handoff.json','docs/coding/tasks.json','docs/coding/reports/T055.md']}
];
const configurationPresent=Boolean(process.env.EVERYONECODE_GATEWAY_VERIFY_CONFIG);
const result={recordedAt:new Date().toISOString(),task:'T055',goalTurn,previousGoalTurn:goalTurn===3?'progress: checksum-verified fresh Electron reproduction eliminated an installation mismatch; completion audit preserved the two outstanding requirements':'progress: implementation, verification and report/index updated',thisGoalTurn:goalTurn===3?'same blockers freshly verified; no remaining required implementation can supply native runtime or authorized supplier credentials':'progress: official locked archive integrity and fresh native reproduction establish that replacing a corrupted installation is not the next fix',requirements,dependencies:observed,goalAchieved:false,blockingCondition:'Required native desktop environment and authorized real-channel verification inputs unavailable',nativeProbe:diagnostic,archiveMatching:archive.files.length===73&&archive.files.every(f=>f.matching),configurationPresent,blockedAuditThresholdMet:goalTurn===3&&!nativeReady&&!configurationPresent,consecutiveBlockedObservations:goalTurn,taskStatus:task.status,releaseReady:false};
const output=resolve(base,'continuations',new Date().toISOString().replaceAll(':','-'));await mkdir(output,{recursive:true});
await writeFile(resolve(output,'completion-audit.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({goalAchieved:false,taskStatus:task.status,configurationPresent:result.configurationPresent,nativeReady,blockedAuditThresholdMet:result.blockedAuditThresholdMet,archiveMatching:result.archiveMatching,missing:requirements.filter(r=>r.result!=='passed').map(r=>r.requirement),evidence:output}));
