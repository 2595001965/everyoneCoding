import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const dir=dirname(fileURLToPath(import.meta.url)),root=resolve(dir,'../../../../..');
const read=async path=>JSON.parse(await readFile(resolve(root,path),'utf8'));
const sha=async path=>createHash('sha256').update(await readFile(resolve(root,path))).digest('hex');
const externalDir='artifacts/evidence/T055/external/2026-10-20T01-48-36.806Z';
const external=await read(externalDir+'/gateway-external.json'),channel=await read(externalDir+'/channel-0.json'),transport=await read(externalDir+'/transport.json');
assert.equal(external.result,'incomplete');assert.equal(external.preflight.gatewayInvocations,1);assert.equal(external.results.find(r=>r.endpoint==='anthropic-messages').result,'not_run');
const call=channel.calls[0];assert.equal(channel.calls.length,1);assert.equal(call.outcome.state,'unknown');assert.equal(call.outcome.text,'');assert.deepEqual(call.outcome.tools,[]);assert.equal(call.outcome.usage.status,'unknown');
assert.equal(call.settlement.status,'reconciling');assert.equal(call.receipt.usage,null);assert.equal(call.receipt.quote,null);assert.equal(call.gatewayCall.usage,null);assert.deepEqual(call.reconciliation,[]);
assert.equal(call.gatewayCall.upstreamRequestId,'202610200149246475693338268d9d6aFApbaOF');assert.equal(transport.records[0].requestHeaders['x-oneapi-request-id'],call.gatewayCall.upstreamRequestId);
assert.ok(transport.records[0].frames.some(frame=>frame.errorDeclared));assert.equal(call.events.find(e=>e.kind==='error').metadata.failureCode,'UPSTREAM_ERROR_EVENT');
const prior=await read('artifacts/evidence/T055/documented-log-usage/2026-10-20T01-32-42Z/handoff.json');
const changed=new Set(['packages/providers/src/openai/index.ts','tooling/gateway-verification-input.mjs','tooling/verify-gateway-external.mjs','tests/contracts/gateway-verification.test.mjs','docs/architecture/platform-gateway-v1.md','docs/coding/reports/T055.md']);
for(const item of prior.sourceHashes.filter(item=>!changed.has(item.path)))assert.equal(await sha(item.path),item.sha256,item.path);
const tasks=await read('docs/coding/tasks.json');assert.deepEqual(tasks,await read(resolve(dir,'original/docs/coding/tasks.json')));
const task=tasks.tasks.find(item=>item.id==='T055');assert.equal(task.status,'implemented');assert.equal(task.contractReady,true);
for(const id of ['T045','T066'])assert.equal(tasks.tasks.find(item=>item.id===id).dependencyPolicy,'all_done');
const full=await read(prior.verification.fullRun),artifactHashes=[],changedArtifacts=[];
const allowedArtifacts=new Set(['packages/providers/dist/openai/index.js','packages/providers/dist/openai/parsers.js','packages/providers/dist/openai/stream-error.js','packages/providers/dist/openai/stream-error.d.ts']);
for(const item of full.artifacts){const current=await sha(item.path);artifactHashes.push({path:item.path,sha256:current});if(current!==item.sha256){assert.ok(allowedArtifacts.has(item.path),item.path);changedArtifacts.push(item.path);}}
assert.equal(changedArtifacts.length,4);
const originalHashes=await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/real-evidence-hashes.json');
const guarded=await read('artifacts/evidence/T055/responses-overload/2026-10-19T23-42-23Z/handoff.json');
for(const item of [...originalHashes,...guarded.protectedFiles,...guarded.realAcceptance.files])assert.equal(await sha(item.path),item.sha256,item.path);
const messages=await read('artifacts/evidence/T055/external/2026-10-19T12-58-38.125Z/channel-1.json');assert.equal(messages.calls.length,2);assert.ok(messages.calls.every(c=>c.outcome.state==='completed'&&c.settlement.status==='settled'&&c.receipt.quote.total.status==='calculated'));
const log=await readFile(resolve(dir,'contracts-final.log'),'utf8');assert.match(log,/tests 35/);assert.match(log,/pass 35/);assert.match(log,/fail 0/);assert.match(log,/skipped 0/);
const sources=[...new Set([...prior.sourceHashes.map(item=>item.path),'packages/providers/src/openai/parsers.ts','packages/providers/src/openai/stream-error.ts','tooling/gateway-transport-witness.mjs','tests/contracts/openai.test.mjs','tests/contracts/gateway-transport.test.mjs'])];
const observation={recordedAt:new Date().toISOString(),scope:'Read-only browser accessibility observation; not API usage, an invoice reconciliation or a zero-cost settlement',
 requestId:call.gatewayCall.upstreamRequestId,filter:'Exact Request ID, one row returned',recordTimeShanghai:'2026-10-20 09:49:45',type:'消费',
 detail:['部分用量使用本地估算，按已记录用量结算，退还未使用的预扣费','上游没有返回计费信息，无法扣费（可能是上游超时）'],displayedChargeUsd:'0.000000',recordedQuota:0,
 interpretation:'No trusted complete upstream metering obtained. Displayed zero is not a zero-token/no-cost certificate; specific cause such as timeout remains unproven.',
 screenshotAvailable:false,screenshotReason:'Authenticated browser disappeared after the detail observation; screenshot capture failed and browser inventory contained no Edge connection',
 modelInvocations:0,ledgerWrites:0,externalMessages:0};
await writeFile(resolve(dir,'provider-observation.json'),JSON.stringify(observation,null,2)+'\n');
const out={recordedAt:new Date().toISOString(),task:'T055',status:task.status,contractReady:task.contractReady,
 previousGoalTurn:'progress: real failure was received, exact supplier log read, diagnostic classification repaired and tests executed',
 realRun:{directory:externalDir,result:external.result,modelInvocations:1,logicalId:call.logicalRequestId,attemptId:call.attemptId,physicalId:call.gatewayCall.attempts[0].id,requestId:call.gatewayCall.upstreamRequestId,outcome:call.outcome.state,settlement:call.settlement.status,consumptionLogFallbackReached:false,
  files:await Promise.all(['gateway-external.json','channel-0.json','transport.json'].map(async name=>({path:externalDir+'/'+name,sha256:await sha(externalDir+'/'+name)})))},
 observation:'provider-observation.json',
 delivered:'Explicit upstream error classification, independent closed code/type metadata, safe New API declared status, no raw message/metadata/parameter leakage; non-completed billing stage identified before quote parsing',
 verification:{targetedPassed:35,targetedFailed:0,targetedSkipped:0,targetedCancelled:0,eslint:'passed',providerCompile:'passed',platformApiNoEmit:'passed',desktopMainNoEmit:'passed',priorFull:prior.verification.fullRun,priorFullNodePassed:96,priorPortalPassed:4,priorDesktopPassed:4,newFullSuiteOrUiRun:false,
  artifactCount:artifactHashes.length,deliberatelyUpdatedArtifacts:changedArtifacts,otherArtifactsMatched:artifactHashes.length-changedArtifacts.length},
 sourceHashes:await Promise.all(sources.map(async path=>({path,sha256:await sha(path)}))),artifactHashes,
 other66TasksUnchanged:true,originalPriceUsageReceiptAndRealEvidenceUnchanged:true,noNewSupplierModelRequests:true,noNewSupportMessages:true,noNewCredentialQuestion:true,
 realChannelsPassed:1,realChatAfterFix:'failed-upstream-error-before-metering',exactSupplierErrorCode:'not recoverable from the sanitized old evidence; do not infer it from the new whitelist',
 remaining:'A second real channel still needs complete stream, actual tool-result roundtrip and precise settlement. Existing completed Messages is preserved; all Responses and inherited external failures remain.',
 nextAction:'Require a successful real response from the explicitly selected route, or an explicitly selected authorized alternative. Do not blind-replay unknown calls, silently switch model, send tickets, repeatedly request key entry or count fixtures as acceptance.',
 releaseReady:false,goalAchieved:false};
await writeFile(resolve(dir,'handoff.json'),JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({task:'T055',status:task.status,realChannelsPassed:1,latestChat:'failed-before-metering',targetedPassed:35,changedArtifacts,unchangedArtifacts:out.verification.otherArtifactsMatched,noNewModelRequests:true,noNewSupportMessages:true}));
