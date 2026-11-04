import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const dir=dirname(fileURLToPath(import.meta.url)),root=resolve(dir,'../../../../..');
const read=async path=>JSON.parse(await readFile(resolve(root,path),'utf8'));
const sha=async path=>createHash('sha256').update(await readFile(resolve(root,path))).digest('hex');
const fullPath='artifacts/evidence/T055/runs/2026-10-20T01-39-39.368Z/verification.json';
const full=await read(fullPath),ui=await read(full.runDirectory+'/gateway-ui/gateway-smoke.json');
assert.equal(full.localResult,'passed');assert.equal(full.taskExternalResult,'not_run');
assert.ok(full.results.every(r=>r.exitCode===0));
for(const artifact of full.artifacts)assert.equal(await sha(artifact.path),artifact.sha256,artifact.path);
const nodeLog=await readFile(resolve(root,full.runDirectory+'/gateway-prerequisite-tests.log'),'utf8');
assert.match(nodeLog,/tests 96/);assert.match(nodeLog,/pass 96/);assert.match(nodeLog,/fail 0/);
assert.equal(ui.checks.length,8);assert.ok(ui.checks.every(c=>c.result==='passed'));
assert.equal(ui.nativeRuntime[0].noSandbox,false);
assert.ok(ui.nativeRuntime[0].windows.every(w=>w.sandbox&&w.contextIsolation&&w.webSecurity&&!w.nodeIntegration));
const tasks=await read('docs/coding/tasks.json');assert.deepEqual(tasks,await read(resolve(dir,'original/docs/coding/tasks.json')));
const task=tasks.tasks.find(t=>t.id==='T055');assert.equal(task.status,'implemented');assert.equal(task.contractReady,true);
for(const id of ['T045','T066'])assert.equal(tasks.tasks.find(t=>t.id===id).dependencyPolicy,'all_done');
const hashes=await read('artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z/real-evidence-hashes.json');
const previous=await read('artifacts/evidence/T055/responses-overload/2026-10-19T23-42-23Z/handoff.json');
for(const item of [...hashes,...previous.protectedFiles,...previous.realAcceptance.files])assert.equal(await sha(item.path),item.sha256,item.path);
const priorReview=await read('artifacts/evidence/T055/provider-log-review/2026-10-20T01-23-13Z/handoff.json');
assert.equal(await sha(priorReview.lookup.path),priorReview.lookup.sha256);
const derived=await read(resolve(dir,'derived-billing-audit.json'));assert.equal(derived.acceptancePassed,false);assert.equal(derived.ledgerWrites,0);
const sourcePaths=[
 'packages/contracts/src/models.ts','packages/usage/src/index.ts','packages/pricing/src/index.ts','packages/providers/src/openai/index.ts',
 'apps/platform-api/src/modules/gateway/heju-usage.ts','apps/platform-api/src/modules/gateway/invoke.ts','apps/platform-api/src/modules/gateway/service.ts','apps/platform-api/src/modules/gateway/migration.ts',
 'packages/ui/src/gateway-panel.tsx','tooling/gateway-verification-input.mjs','tooling/verify-gateway-external.mjs','tooling/verify-gateway.mjs',
 'tests/contracts/heju-consumption.test.mjs','tests/contracts/gateway-verification.test.mjs','tests/fixtures/heju-log.mjs','tests/fixtures/gateway.mjs','tests/integration/billing/gateway.test.mjs','tests/e2e/gateway-smoke.mjs',
 'docs/architecture/platform-gateway-v1.md','docs/coding/reports/T055.md','docs/coding/tasks.json','artifacts/evidence/T055/authorized-channels.platform-chat.json'
];
const credentials={};for(const scope of ['Process','User','Machine'])credentials[scope]=false;
const out={recordedAt:new Date().toISOString(),task:'T055',status:task.status,contractReady:task.contractReady,
 userConstraint:'No new ticket, reply or other external message. Public documentation and source reviewed; no support contact is a prerequisite.',
 implementation:'Server-only exact Heju consumption-log fallback, real x-oneapi-request-id capture, separately frozen supplierUsage, exact existing price and idempotent settlement, safe recovery and visible source',
 convention:{source:'New API positive-only cache-write log serialization',scope:'Heju HTTPS v1 Chat consumption logs only',notGlobalMissingToZero:true,notAClaimOfExplicitUpstreamZero:true,hejuDeployedSourceVersionNotEstablished:true,
  urls:['https://www.hejuapi.com/docs/quickstart/codex-token-saving','https://docs.newapi.pro/zh/docs/guide/feature-guide/user/log','https://github.com/QuantumNous/new-api/blob/main/service/text_quota.go','https://github.com/QuantumNous/new-api/blob/main/service/log_info_generate.go','https://developers.openai.com/api/docs/models/gpt-6-luna']},
 verification:{fullRun:fullPath,nodePassed:96,nodeFailed:0,nodeSkipped:0,nodeCancelled:0,portalPassed:4,desktopPassed:4,artifactsMatched:full.artifacts.length,
  nativeRuntime:ui.nativeRuntime,postFullVerifierIncrement:{nodePassed:20,eslint:'passed',cliSyntax:'passed',fullSuiteRerun:false},
  strictNodeExpectedExit:2,observedPowerShellWrapperExit:1,standardModelInvocations:0,standardExternal:'not_run'},
 failedIncrementalEvidence:['initial-fixture-version-failure/gateway-tests.json','contracts-rerun/gateway-tests.json'],
 derivedEvidence:'derived-billing-audit.json',derivedAmount:'0.0000305',derivedScope:derived.scope,oldReceiptAndUnknownFeeUnchanged:true,
 sourceHashes:await Promise.all(sourcePaths.map(async path=>({path,sha256:await sha(path)}))),
 other66TasksUnchanged:true,originalRealEvidenceHashesPreserved:true,originalPricesAndConfigUnchanged:true,
 noNewSupportMessages:true,liveSupplierCallsThisTurn:0,originalLedgerWritesThisTurn:0,
 realChannelsPassed:1,realChatAfterFix:'not_run',credentialPresence:credentials,
 nextAction:'Await the already requested local hidden-key Chat-only external verifier run. This is the first real run of the documented production fix; no Claude, old-log reread or support ticket requested.',
 pendingAcceptance:'Second real channel complete live stream, actual tool-result roundtrip and precise settlement; original Responses and all inherited external checks remain',
 inheritedExternalChecks:full.inheritedExternalChecks,releaseReady:false,goalAchieved:false};
await writeFile(resolve(dir,'handoff.json'),JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({task:'T055',status:task.status,nodePassed:96,verifierIncrementPassed:20,portalPassed:4,desktopPassed:4,artifactsMatched:full.artifacts.length,realChannelsPassed:1,realChatAfterFix:'not_run',noNewSupportMessages:true}));
