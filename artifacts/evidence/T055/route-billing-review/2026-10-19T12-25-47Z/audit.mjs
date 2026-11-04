import { readFile, writeFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const root=process.cwd(),base='artifacts/evidence/T055/route-billing-review/2026-10-19T12-25-47Z';
const previous='artifacts/evidence/T055/transport-witness/2026-10-19T11-53-38.019Z/handoff.json';
const json=async path=>JSON.parse(await readFile(resolve(root,path),'utf8'));
const hash=async path=>createHash('sha256').update(await readFile(resolve(root,path))).digest('hex');
const current=await json('docs/coding/tasks.json'),before=await json(base+'/original/tasks.json');
assert.deepEqual(current,before);
const task=current.tasks.find(t=>t.id==='T055');
assert.equal(task.status,'implemented');assert.equal(task.contractReady,true);
const old=await json(previous),source=[];
for(const f of old.files.filter(f=>f.path!=='docs/coding/reports/T055.md')){const actual=await hash(f.path);source.push({path:f.path,sha256:actual});assert.equal(actual,f.sha256);}
const verification=await json(old.verification.run+'/verification.json');
let artifacts=0;for(const a of verification.artifacts){assert.equal(await hash(a.path),a.sha256);artifacts++;}
assert.equal(artifacts,131);
const config=await json('artifacts/evidence/T055/authorized-channels.official.json');assert.ok(config.every(c=>c.price.verified===false));
const token=await json(base+'/default-token-metadata.json');assert.equal(token.displayedGroup,'智能熔断');
const processes=await json(base+'/process-state.json');assert.equal(processes.count,0);
const start=await json(base+'/start.json');assert.equal(start.resumedGoalTurn,2);assert.equal(start.processCredentialPresent,false);assert.equal(start.userCredentialPresent,false);assert.equal(start.machineCredentialPresent,false);
const report='docs/coding/reports/T055.md',text=await readFile(resolve(root,report),'utf8');
const newest=text.slice(text.indexOf('## 2026-10-19 分组元数据与计费单位复核'));
const links=[...newest.matchAll(/\]\(([^)]+)\)/g)].map(m=>m[1]).filter(p=>!p.startsWith('https:')&&!p.endsWith('/completion-audit.json'));
for(const p of links)await access(resolve(root,dirname(report),p));
const gates=['T045','T066'].map(id=>{const t=current.tasks.find(t=>t.id===id);const unmet=t.dependencies.map(id=>current.tasks.find(t=>t.id===id)).filter(t=>t.status!=='done').map(t=>({id:t.id,status:t.status}));assert.equal(t.dependencyPolicy,'all_done');assert.ok(unmet.length);return{id,dependencyPolicy:t.dependencyPolicy,unmet,passed:false};});
const facts={
  recordedAt:new Date().toISOString(),sources:[
    {url:'https://www.hejuapi.com/docs/quickstart/api-key-management',observed:'Supplier distinguishes model API keys from account-management tokens; list/detail is masked. Approximately 500000 quota corresponds to $1 platform credit, not cash. No precise rounding algorithm is specified.'},
    {url:'https://www.hejuapi.com/docs/quickstart/token-api-config',observed:'Model families have token-group selection guidance. Claude SDK root URL guidance is client-specific and cannot directly replace the adapter base-path contract.'},
    {url:'https://www.hejuapi.com/docs/quickstart/faq-errors',observed:'Only generic stream-disconnection guidance found; no actual first frame or request-specific 503 diagnosis. No retry was issued.'}
  ],tokenMetadata:base+'/default-token-metadata.json',observedTokenGroup:'智能熔断',observedLastUsed:'2026-10-19 09:23:29',
  limitations:['Token metadata does not prove which credential was entered into the exited CLI','Consumption group GPT K12 is not proof of a fixed default-token group','Raw routing/cross-group policy is not verified','237 quota is consistent with displayed $0.000474 at the documented approximate unit; exact rounding and cash costs remain unverified','No exact local/supplier request association or original SSE reconstructed'],
  actualAdapter:{source:'packages/providers/src/anthropic/index.ts',sha256:await hash('packages/providers/src/anthropic/index.ts'),baseUrl:'https://www.hejuapi.com/v1',appendedPath:'/messages',effectivePath:'/v1/messages',changed:false},
  fullKeyRead:false,keyVisibilityOrCopyInvoked:false,credentialRecovered:false,tokenOrAccountMutated:false,supplierModelInvocations:0,oldCallsReplayed:false,ledgerMutated:false
};
await writeFile(resolve(root,base,'supplier-rules-review.json'),JSON.stringify(facts,null,2)+'\n');
const evidence={
  recordedAt:new Date().toISOString(),task:'T055',resumedGoalTurn:2,previousGoalTurnClassification:'progress',currentGoalTurnClassification:'progress',
  progress:'Observed authoritative default-token group differs from consumption group; reviewed supplier quota-unit and client-specific path rules, narrowing the next input without guessing a fix.',
  status:task.status,contractReady:task.contractReady,taskIndexMutated:false,otherTaskRecordsPreserved:66,sourceIntegrity:source,verifiedBuildArtifactCount:artifacts,artifactMismatches:[],
  report:{path:report,beforeSha256:await hash(base+'/original/T055.md'),sha256:await hash(report),latestLocalLinksChecked:links.length},
  completionRequirements:[
    {requirement:'One task selected by dependency graph and actual contracts',result:'preserved',evidence:'artifacts/evidence/T055/selection.json'},
    {requirement:'Implementation, gateway security, budgets, retry/unknown settlement, visible portal/native desktop',result:'implemented-and-locally-verified',evidence:old.verification.run+'/verification.json'},
    {requirement:'Two real channels streaming, unpredictable tool result receipt and precise settlement',result:'incomplete',evidence:'artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/gateway-external.json'},
    {requirement:'Current supplier pricing and exact request correlation',result:'incomplete',evidence:base+'/supplier-rules-review.json'},
    {requirement:'T055 report/state and preservation of other tasks',result:'verified',evidence:'docs/coding/reports/T055.md'},
    {requirement:'Inherited external checks and three-platform strict gates',result:'incomplete-preserved',evidence:old.verification.run+'/verification.json'}
  ],
  testsRunThisTurn:false,previousActualTests:{run:old.verification.run,node:84,portal:3,nativeDesktop:3,providerRegression:6},
  currentCredentialsAvailable:false,liveVerificationProcess:processes,awaitedUserInput:'Whether Claude used the same default token or an independent Claude-group token; exact group pricing/rounding and a fresh hidden credential process are still needed before real acceptance.',
  gates,productCodeEdited:false,newSupplierRequests:0,newPriceOrFeeVersionCreated:false,goalAchieved:false,releaseReady:false,goalStatus:'active',blockedAuditThresholdMet:false,reason:'Same external input boundary persists across two resumed goal turns; current turn still produced route/unit evidence. Three-turn blocked threshold not met.'
};
await writeFile(resolve(root,base,'completion-audit.json'),JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify({task:task.id,status:task.status,currentTurn:'progress',unchangedSourceFiles:source.length,buildArtifacts:artifacts,otherTaskRecordsPreserved:66,observedDefaultGroup:token.displayedGroup,goalAchieved:false}));
