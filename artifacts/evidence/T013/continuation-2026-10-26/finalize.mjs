import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),evidence=resolve('artifacts/evidence/T013/continuation-2026-10-26');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const pointer=JSON.parse(await readFile('artifacts/evidence/T013/current-verification.json','utf8'));
const verification=JSON.parse(await readFile(resolve(root,pointer.path),'utf8'));
assert.equal(verification.localResult,'passed');assert.equal(verification.results.length,8);assert.ok(verification.results.every(stage=>stage.exitCode===0));assert.deepEqual(verification.changed,[]);
const oldTasks=JSON.parse(await readFile(resolve(evidence,'before/originals/docs/coding/tasks.json'),'utf8'));
const bytes=await readFile('docs/coding/tasks.json');const tasks=JSON.parse(bytes);
const selected=tasks.tasks.find(task=>task.id==='T013');selected.status='implemented';selected.contractReady=true;selected.report='docs/coding/reports/T013.md';
// These already are the correct status fields. Avoid an artificial whole-file
// rewrite; only save if one of this task's three authorized fields changed.
const allowedTasks=structuredClone(oldTasks);const allowed=allowedTasks.tasks.find(task=>task.id==='T013');allowed.status=selected.status;allowed.contractReady=selected.contractReady;allowed.report=selected.report;
assert.deepEqual(tasks,allowedTasks);
const actual=JSON.parse(bytes);if(JSON.stringify(tasks)!==JSON.stringify(actual))await writeFile('docs/coding/tasks.json',JSON.stringify(tasks,null,2)+'\n');
const allowedChanges=new Set(['packages/providers/src/openai/parsers.ts','apps/desktop/src/renderer/features/models/openai-panel.tsx','tooling/verify-task.mjs','tooling/verify-openai-external.mjs','tests/contracts/openai.test.mjs','tests/e2e/openai-smoke.mjs','docs/architecture/openai-v1.md','docs/coding/reports/T013.md','docs/coding/tasks.json']);
const before=JSON.parse(await readFile(resolve(evidence,'before/sources.json'),'utf8'));const changed=[],unchanged=[];
for(const f of before){const current=hash(await readFile(resolve(root,f.path)));if(current!==f.sha256){assert.ok(allowedChanges.has(f.path),'Unexpected existing file changed: '+f.path);changed.push({...f,currentSha256:current});}else unchanged.push(f.path);}
const frozenChanges=[];for(const f of verification.frozen){const current=hash(await readFile(resolve(root,f.path)));if(current!==f.sha256){assert.equal(f.path,'docs/coding/reports/T013.md');frozenChanges.push(f.path);}}
for(const f of verification.artifacts)assert.equal(hash(await readFile(resolve(root,f.path))),f.sha256,'Compiled artifact changed: '+f.path);
const report=await readFile('docs/coding/reports/T013.md');const original=await readFile(resolve(evidence,'before/originals/docs/coding/reports/T013.md'));assert.ok(report.subarray(0,original.length).equals(original),'Original report must remain a byte-preserved prefix');
const appendix=report.subarray(original.length).toString('utf8');const links=[];for(const m of appendix.matchAll(/\]\(([^)]+)\)/g)){if(/^https?:/.test(m[1]))continue;const p=resolve('docs/coding/reports',m[1]);if(p!==resolve(evidence,'handoff.json'))await readFile(p);links.push(m[1]);}
assert.equal(hash(await readFile('docs/软件需求文档.md')).toUpperCase(),'672AA39151FDD34789FEC44A430F66ABC9469578D5148A8578F52C34EA3E41FF');
const gates=JSON.parse(await readFile(resolve(evidence,'release-gates.json'),'utf8'));assert.ok(gates.every(g=>g.policy==='all_done'&&g.notDone.length&&g.exitCode===2));
const result={recordedAt:new Date().toISOString(),task:'T013',status:selected.status,contractReady:selected.contractReady,report:selected.report,verification:pointer.path,strictNativeExit:Number((await readFile(resolve(evidence,'native-exit-3.txt'),'utf8')).trim()),localResult:'passed',taskExternalResult:verification.taskExternalResult,externalResult:'incomplete',releaseReady:false,sourceProtection:{originalFiles:before.length,unchangedCount:unchanged.length,changed,newFiles:['tests/contracts/openai-verification.test.mjs','tooling/verify-openai-task.mjs'],originalReportPreserved:true,otherReportsUnchanged:unchanged.filter(p=>/^docs\/coding\/reports\/T\d{3}\.md$/.test(p)).length,postVerificationMetadataChanges:frozenChanges},taskIndex:{unchanged:JSON.stringify(oldTasks)===JSON.stringify(tasks),other66TasksUnchanged:true,dependenciesAndRequirementsUnchanged:true},checkedArtifacts:verification.artifacts.length,checkedReportLinks:links,gates:gates.map(({id,policy,notDone,exitCode})=>({id,policy,notDoneCount:notDone.length,exitCode}))};
await writeFile(resolve(evidence,'handoff.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({status:result.status,originalFiles:before.length,unchanged:unchanged.length,changed:changed.map(f=>f.path),checkedArtifacts:result.checkedArtifacts,otherReportsUnchanged:result.sourceProtection.otherReportsUnchanged,strictNativeExit:result.strictNativeExit}));
