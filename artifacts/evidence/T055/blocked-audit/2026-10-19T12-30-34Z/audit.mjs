import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd(),base='artifacts/evidence/T055/blocked-audit/2026-10-19T12-30-34Z';
const json=async path=>JSON.parse(await readFile(resolve(root,path),'utf8'));
const hash=async path=>createHash('sha256').update(await readFile(resolve(root,path))).digest('hex');
const state=await json(base+'/current-state.json');
assert.equal(state.resumedGoalTurn,3);
assert.equal(state.processCredentialPresent,false);assert.equal(state.userCredentialPresent,false);assert.equal(state.machineCredentialPresent,false);
assert.deepEqual(state.activeVerificationProcesses,[]);
const second=await json('artifacts/evidence/T055/route-billing-review/2026-10-19T12-25-47Z/completion-audit.json');
assert.equal(second.resumedGoalTurn,2);assert.equal(second.currentCredentialsAvailable,false);
const first=await json('artifacts/evidence/T055/transport-witness/2026-10-19T11-53-38.019Z/handoff.json');
assert.equal(first.resumedGoalTurn,1);assert.equal(first.verification.actualSupplierInvocations,0);assert.equal(first.verification.taskExternalResult,'not_run');
const currentTasks=await json('docs/coding/tasks.json');assert.deepEqual(currentTasks,await json(base+'/original/tasks.json'));
const selected=currentTasks.tasks.find(t=>t.id==='T055');assert.equal(selected.status,'implemented');assert.equal(selected.contractReady,true);
const source=[];for(const file of second.sourceIntegrity){const actual=await hash(file.path);assert.equal(actual,file.sha256);source.push({path:file.path,sha256:actual});}
const config=await json('artifacts/evidence/T055/authorized-channels.official.json');assert.ok(config.every(c=>c.price.verified===false));
const verification=await json(first.verification.run+'/verification.json');let artifacts=0;
for(const file of verification.artifacts){assert.equal(await hash(file.path),file.sha256);artifacts++;}assert.equal(artifacts,131);
const externalNames=(await readdir(resolve(root,'artifacts/evidence/T055/external'),{withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
assert.equal(externalNames.at(-1),'2026-10-19T01-22-40.317Z');
const actual=await json('artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/gateway-external.json');assert.equal(actual.result,'incomplete');
const gates=['T045','T066'].map(id=>{const task=currentTasks.tasks.find(t=>t.id===id);assert.equal(task.dependencyPolicy,'all_done');const unmet=task.dependencies.map(id=>currentTasks.tasks.find(t=>t.id===id)).filter(t=>t.status!=='done').map(t=>({id:t.id,status:t.status}));assert.ok(unmet.length);return{id,dependencyPolicy:task.dependencyPolicy,unmet,passed:false};});
const report='docs/coding/reports/T055.md';
for(const path of [selected.report,'artifacts/evidence/T055/selection.json','artifacts/evidence/T055/route-billing-review/2026-10-19T12-25-47Z/default-token-metadata.json'])await access(resolve(root,path));
const audit={
  recordedAt:new Date().toISOString(),task:'T055',resumedGoalTurn:3,previousGoalTurnClassification:'progress',currentGoalTurnClassification:'no progress',
  recurringBlocker:'Authorized real-channel acceptance requires a fresh dedicated credential process plus verified actual route/group/pricing. Credentials remain unavailable, no real validation process is live, and no new real success evidence exists. Bounded diagnostics, secure desktop verification and read-only supplier metadata work have been exhausted; the remaining two-channel acceptance cannot be replaced by those results.',
  consecutiveResumedTurns:[
    {turn:1,classification:'progress',evidence:'artifacts/evidence/T055/transport-witness/2026-10-19T11-53-38.019Z/handoff.json',sameCredentialBoundary:true},
    {turn:2,classification:'progress',evidence:'artifacts/evidence/T055/route-billing-review/2026-10-19T12-25-47Z/completion-audit.json',sameCredentialBoundary:true},
    {turn:3,classification:'no progress',evidence:base+'/current-state.json',sameCredentialBoundary:true}
  ],
  liveState:state,latestRealExternalDirectory:externalNames.at(-1),latestRealExternalResult:actual.result,
  completionRequirements:[
    {requirement:'Exactly one task selected by dependency graph and implemented predecessor contracts',result:'verified/preserved',evidence:'artifacts/evidence/T055/selection.json'},
    {requirement:'Gateway implementation, visible portal/native desktop, failure/unknown settlement',result:'implemented and locally verified',evidence:first.verification.run+'/verification.json'},
    {requirement:'Two real channels streaming, tool result roundtrip, actual usage and precise settlement',result:'incomplete',evidence:'artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/gateway-external.json'},
    {requirement:'Current route/group/pricing and exact supplier/local request correlation',result:'incomplete',evidence:'artifacts/evidence/T055/route-billing-review/2026-10-19T12-25-47Z/supplier-rules-review.json'},
    {requirement:'Report, correct task state, user changes and other task preservation',result:'verified',evidence:report},
    {requirement:'Inherited external checks and Web/Android/iOS launch gates',result:'incomplete preserved',evidence:first.verification.run+'/verification.json'}
  ],
  preservedTaskState:{status:selected.status,contractReady:selected.contractReady,report:selected.report},taskIndexMutated:false,otherTaskRecordsPreserved:66,sourceIntegrity:source,verifiedBuildArtifactCount:artifacts,artifactMismatches:[],
  report:{path:report,beforeSha256:await hash(base+'/original/T055.md'),sha256:await hash(report)},
  testsRunThisTurn:false,newSupplierRequests:0,historicalCallsReplayed:false,ledgerMutated:false,productCodeEdited:false,
  previousActualLocalChecks:{run:first.verification.run,node:84,portal:3,nativeDesktop:3,providerRegression:6},gates,
  blockedAuditThresholdMet:true,meaningfulIndependentWorkRemaining:false,goalAchieved:false,releaseReady:false,recommendedGoalStatus:'blocked',
  resumption:['Confirm which token/group was used for Claude without disclosing the key','Verify actual route/group prices, quota rounding and precise request association','Use a new hidden-input validation process with verified fixed prices to prove both channels streaming/tool result/usage/settlement; preserve all old unknown charges','Start a fresh blocked audit if the goal is resumed']
};
await writeFile(resolve(root,base,'blocked-audit.json'),JSON.stringify(audit,null,2)+'\n');
console.log(JSON.stringify({task:selected.id,status:selected.status,contractReady:selected.contractReady,goalAchieved:false,blockedAuditThresholdMet:true,matchingSources:source.length,buildArtifacts:artifacts,otherTaskRecordsPreserved:66,audit:base+'/blocked-audit.json'}));
