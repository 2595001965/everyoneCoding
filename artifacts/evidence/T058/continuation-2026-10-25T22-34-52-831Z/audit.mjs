import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
const {base} = JSON.parse(await readFile('artifacts/evidence/T058/active-continuation.json','utf8'));
const digest = b => createHash('sha256').update(b).digest('hex');
const before = JSON.parse(await readFile(base+'/sources-before.json','utf8'));
const allowed = new Set(['apps/desktop/src/node/main.ts','apps/desktop/src/renderer/features/importers/importers-panel.tsx','docs/architecture/importers-v1.md','tests/e2e/importers-smoke.mjs','tooling/verify-importers.mjs','docs/coding/reports/T058.md','docs/coding/tasks.json']);
const changes=[];
for (const file of before) {
  const after=digest(await readFile(file.path));
  assert.equal(digest(await readFile(resolve(base,'before',file.path))),file.sha256,'Saved original changed: '+file.path);
  if (after!==file.sha256) { assert.ok(allowed.has(file.path),'Unexpected modification: '+file.path); changes.push({...file,after}); }
}
const original=JSON.parse(await readFile(base+'/before/docs/coding/tasks.json','utf8'));
const current=JSON.parse(await readFile('docs/coding/tasks.json','utf8'));
assert.deepEqual({...current,tasks:undefined},{...original,tasks:undefined});
for (const old of original.tasks) {
  const now=current.tasks.find(t=>t.id===old.id);
  if(old.id==='T058') { assert.equal(now.status,'done'); assert.equal(now.contractReady,true); assert.equal(now.report,'docs/coding/reports/T058.md'); assert.deepEqual({...now,status:old.status,contractReady:old.contractReady,report:old.report},old); }
  else assert.deepEqual(now,old,'Other task changed: '+old.id);
}
const verification=JSON.parse(await readFile('artifacts/evidence/T058/current-verification.json','utf8'));
assert.equal(verification.localResult,'passed'); assert.equal(verification.taskAcceptanceResult,'passed'); assert.equal(verification.sourceFrozen,true); assert.equal(verification.predecessorEvidencePreserved,true); assert.equal(verification.externalResult,'incomplete'); assert.equal(verification.releaseReady,false);
assert.equal(verification.results.length,12); assert.ok(verification.results.every(r=>r.result==='passed' && r.exitCode===0));
for(const p of verification.prerequisites) assert.equal(digest(await readFile(p.report)),p.reportSha256);
const testCounts=[];
for (const stage of ['contracts-and-consumers','adapter-and-skill-consumers']) {
  const text=await readFile(resolve(verification.evidence,stage+'.log'),'utf8');
  const number=label=>Number(text.match(new RegExp('(?:#|ℹ) '+label+' (\\d+)'))?.[1]);
  const counts={stage,tests:number('tests'),passed:number('pass'),failed:number('fail'),cancelled:number('cancelled'),skipped:number('skipped')};
  assert.ok(counts.tests>0); assert.equal(counts.tests,counts.passed); assert.equal(counts.failed,0); assert.equal(counts.cancelled,0); assert.equal(counts.skipped,0); testCounts.push(counts);
}
const ui=JSON.parse(await readFile(resolve(verification.evidence,'importers-ui/importers-smoke.json'),'utf8'));
assert.equal(ui.result,'passed'); assert.equal(ui.checks.length,6); assert.ok(ui.checks.every(c=>c.result==='passed'));
const releaseGates=['T045','T066'].map(id=>{const task=current.tasks.find(t=>t.id===id);assert.equal(task.dependencyPolicy,'all_done');assert.equal(task.status,'todo'); const notDone=task.dependencies.filter(d=>current.tasks.find(t=>t.id===d).status!=='done');assert.ok(notDone.length);return {id,policy:task.dependencyPolicy,notDone};});
const report=await readFile('docs/coding/reports/T058.md','utf8');const prefix=report.split('## 2026-10-22 首次实现历史')[0];
const links=[...prefix.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map(m=>m[1]).filter(p=>!/^https?:/.test(p));
for(const link of links) if(!link.endsWith('/handoff.json')) await access(resolve(dirname('docs/coding/reports/T058.md'),link));
const artifacts=[];
async function hashTree(path) { for(const e of await readdir(path,{withFileTypes:true})){const target=path+'/'+e.name;if(e.isDirectory())await hashTree(target);else artifacts.push({path:target,sha256:digest(await readFile(target))});} }
for(const path of ['apps/desktop/dist','packages/importers/core/dist','packages/context/dist','packages/project-transfer/dist'])await hashTree(path);
const result={at:new Date().toISOString(),task:'T058',status:'done',contractReady:true,result:'passed',base,changed:changes,protectedFiles:before.length-changes.length,otherTasksPreserved:66,otherReportsPreserved:before.filter(f=>/^docs\/coding\/reports\/T\d{3}\.md$/.test(f.path)&&!f.path.endsWith('/T058.md')).length,verification:verification.evidence,testCounts,uiChecks:ui.checks.length,artifacts,reportLinks:links,releaseGates,externalResult:'incomplete',releaseReady:false};
await writeFile(base+'/handoff.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({result:result.result,changed:changes.map(c=>c.path),testCounts,uiChecks:ui.checks.length,protectedFiles:result.protectedFiles,otherReports:result.otherReportsPreserved,releaseGates:releaseGates.map(g=>({id:g.id,notDone:g.notDone.length}))}));
