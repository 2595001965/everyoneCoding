import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const directory=dirname(fileURLToPath(import.meta.url)),root=resolve(directory,'../../../../..');
const read=path=>JSON.parse(readFileSync(resolve(root,path),'utf8'));
const hash=path=>createHash('sha256').update(readFileSync(resolve(root,path))).digest('hex');
const casePath='artifacts/evidence/T055/route-repair/2026-10-20T05-10Z';
const original=read(`${casePath}/original/docs/coding/tasks.json`),tasks=read('docs/coding/tasks.json');
original.tasks.find(item=>item.id==='T055').status='done';assert.deepEqual(tasks,original);
assert.equal(tasks.tasks.find(item=>item.id==='T055').contractReady,true);
for(const id of ['T045','T066'])assert.equal(tasks.tasks.find(item=>item.id===id).dependencyPolicy,'all_done');
assert.equal(hash('docs/软件需求文档.md'),'672aa39151fdd34789fec44a430f66abc9469578d5148a8578f52c34ea3e41ff');
assert.equal(hash('artifacts/evidence/T055/authorized-channels.platform-official.json'),'4b2969d4a6e97b27850a78bcf4405a5636147d78118562ba8cef40c884113eee');
const old=read('artifacts/evidence/T055/chat-upstream-error/2026-10-20T01-48-36Z/handoff.json');
const modified=new Set(['packages/providers/src/openai/index.ts','packages/providers/src/openai/parsers.ts','packages/providers/src/openai/stream-error.ts','tooling/gateway-verification-input.mjs','tooling/verify-gateway-external.mjs','tooling/gateway-transport-witness.mjs','tests/contracts/openai.test.mjs','tests/contracts/gateway-verification.test.mjs','docs/architecture/platform-gateway-v1.md','docs/coding/reports/T055.md','docs/coding/tasks.json']);
for(const item of old.sourceHashes){
  if(!modified.has(item.path))assert.equal(hash(item.path),item.sha256,item.path);
  else if(!['docs/coding/reports/T055.md','docs/coding/tasks.json'].includes(item.path))assert.equal(hash(`${casePath}/original/${item.path}`),item.sha256,item.path+' original');
}
for(const item of old.realRun.files)assert.equal(hash(item.path),item.sha256,item.path);
const fullPath='artifacts/evidence/T055/runs/2026-10-20T05-19-34.507Z',full=read(`${fullPath}/verification.json`);
assert.equal(full.localResult,'passed');assert.equal(full.externalResult,'incomplete');assert.equal(full.taskExternalResult,'not_run');
assert.ok(full.results.every(item=>item.result==='passed'));assert.equal(full.artifacts.length,132);
for(const item of full.artifacts)assert.equal(hash(item.path),item.sha256,item.path);
assert.match(readFileSync(resolve(root,`${fullPath}/gateway-prerequisite-tests.log`),'utf8'),/\bpass 104\b/);
assert.match(readFileSync(resolve(directory,'contracts-final.log'),'utf8'),/\bpass 39\b/);
const ui=read(`${fullPath}/gateway-ui/gateway-smoke.json`);
assert.equal(ui.result,'passed');assert.equal(ui.checks.length,8);assert.ok(ui.checks.every(item=>item.result==='passed'));
assert.ok(ui.nativeRuntime.every(runtime=>runtime.noSandbox===false&&runtime.windows.every(window=>window.sandbox&&window.contextIsolation&&window.webSecurity&&!window.nodeIntegration)));
const acceptance=read(`${casePath}/acceptance.json`);assert.equal(acceptance.result,'passed');assert.equal(acceptance.channels.length,2);
for(const channel of acceptance.channels)for(const item of channel.evidence)assert.equal(hash(item.path),item.sha256,item.path);
const checks=read(`${casePath}/checks.json`);assert.ok(checks.checks.every(check=>check.exitCode===0));
const privacy=read(`${casePath}/privacy.json`);assert.deepEqual(privacy.credentialMatches,[]);
const runs=readdirSync(resolve(root,'artifacts/evidence/T055/external')).filter(name=>name>='2026-10-20T05-00').map(name=>{
  const path=`artifacts/evidence/T055/external/${name}`,result=read(`${path}/gateway-external.json`);
  return {directory:path,gatewayInvocations:result.preflight.gatewayInvocations,selection:result.selection,result:result.result,files:readdirSync(resolve(root,path)).filter(file=>file.endsWith('.json')).map(file=>({path:`${path}/${file}`,sha256:hash(`${path}/${file}`)}))};
});
const handoff={recordedAt:new Date().toISOString(),task:'T055',status:'done',contractReady:true,localResult:'passed',taskExternalResult:'passed',inheritedExternalResult:'incomplete',releaseReady:false,goalAchieved:true,
  delivered:'Responses ignores only identified Codex sideband metadata without weakening lifecycle/tool/usage checks; bounded HTTP error tags and closed connection causes; preflight catalog check; explicit new Sol route and prices; real two-channel acceptance aggregated with provenance.',
  verification:{full:fullPath,nodePassed:104,portalPassed:4,nativeDesktopPassed:4,finalTargetedPassed:39,artifactsMatched:132,finalLintAndSyntax:'checks.json',realChannels:'acceptance.json',newModelCallsDuringFinalAudit:0},
  privacy:{evidence:'privacy.json',filesChecked:privacy.filesChecked,credentialMatches:0,persistedCredential:false,supportMessages:0},
  sourceHashes:[...old.sourceHashes.map(item=>item.path),'artifacts/evidence/T055/authorized-channels.platform-sol.json',`${casePath}/acceptance.mjs`,`${casePath}/finalize.mjs`].map(path=>({path,sha256:hash(path)})),
  artifactHashes:full.artifacts,realRuns:runs,realGatewayInvocationsThisTurn:runs.reduce((total,run)=>total+run.gatewayInvocations,0),
  separateProtocolInspectionCalls:2,protocolInspectionCountsAsAcceptance:false,
  taskIndexChange:'Only T055.status changed from implemented to done; all other task fields, other 66 tasks, global metadata and gates match the pre-edit snapshot.',
  inherited:'T013/T014 and every prerequisite external validation remain at their recorded statuses. Old Luna Chat/Responses and all prior unknown reservations remain unchanged. Supplier cash-cost reconciliation, platform deployment and Web/Android/iOS release are not claimed.',
  localStandardExternalStage:'Original not_run/incomplete and nonzero strict exit retained; dedicated successful real run plus prior Messages are independently revalidated, not imported or counted as the same CLI run.'
};
writeFileSync(resolve(directory,'handoff.json'),JSON.stringify(handoff,null,2)+'\n');
console.log(JSON.stringify({task:'T055',status:'done',taskExternalResult:'passed',nodePassed:104,portalPassed:4,desktopPassed:4,artifactHashesMatched:132,otherTasksUnchanged:66,releaseReady:false}));
