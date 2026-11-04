import assert from 'node:assert/strict';
import {readFile,writeFile,readdir}from'node:fs/promises';
import{resolve,relative}from'node:path';
import{createHash}from'node:crypto';
const root=process.cwd(),out=resolve('artifacts/evidence/T056'),sha=b=>createHash('sha256').update(b).digest('hex');
const v=JSON.parse(await readFile(resolve(out,'current-verification.json'),'utf8'));
assert.equal(v.localResult,'passed');assert.equal(v.results.length,12);assert.ok(v.results.every(r=>r.exitCode===0));assert.equal(v.sourceFrozen,true);assert.equal(v.reportsPreserved,true);
const repair=JSON.parse(await readFile(resolve(out,'final-ui-repair/verification.json'),'utf8'));
assert.equal(repair.result,'passed');assert.equal(repair.results.length,4);assert.ok(repair.results.every(r=>r.exitCode===0));assert.equal(repair.sourceFrozen,true);assert.equal(repair.baseRun,v.runDirectory);
for(const f of repair.sourceHashes)assert.equal(sha(await readFile(resolve(root,f.path))),f.sha256,'Final verified source changed: '+f.path);
const kickoff=JSON.parse(await readFile(resolve(out,'kickoff.json'),'utf8')),changes=[];
for(const f of kickoff.manifest){const current=await readFile(resolve(root,f.path));if(sha(current)!==f.sha256)changes.push({path:f.path,originalSha256:f.sha256,currentSha256:sha(current)});}
const oldReports=JSON.parse(await readFile(resolve(out,'reports-audit.json'),'utf8'));
for(const r of oldReports)assert.equal(sha(await readFile(resolve(root,'docs/coding/reports',r.path))),r.sha256,'Previous report changed: '+r.path);
const originalTasks=JSON.parse(await readFile(resolve(out,'original-sources/docs/coding/tasks.json'),'utf8'));
let text=await readFile('docs/coding/tasks.json','utf8');const before=JSON.parse(text),selected=before.tasks.find(t=>t.id==='T056');
const checked=structuredClone(before);checked.tasks[checked.tasks.findIndex(t=>t.id==='T056')]=originalTasks.tasks.find(t=>t.id==='T056');assert.deepEqual(checked,originalTasks);
const start=text.indexOf('"id": "T056"'),end=text.indexOf('"id": "T057"');assert.ok(start>=0&&end>start);
const chunk=text.slice(start,end).replace('"status": "in_progress"','"status": "done"').replace('"contractReady": false','"contractReady": true').replace('"report": null','"report": "docs/coding/reports/T056.md"');
text=text.slice(0,start)+chunk+text.slice(end);
const originalRaw=await readFile(resolve(out,'original-sources/docs/coding/tasks.json'),'utf8');text=text.replace(/\r?\n/g,originalRaw.includes('\r\n')?'\r\n':'\n');
const after=JSON.parse(text),task=after.tasks.find(t=>t.id==='T056');assert.equal(task.status,'done');assert.equal(task.contractReady,true);assert.equal(task.report,'docs/coding/reports/T056.md');
const normalized=structuredClone(after);normalized.tasks[normalized.tasks.findIndex(t=>t.id==='T056')]=originalTasks.tasks.find(t=>t.id==='T056');assert.deepEqual(normalized,originalTasks);
await writeFile('docs/coding/tasks.json',text);
const taskChange=changes.find(c=>c.path==='docs/coding/tasks.json');if(taskChange)taskChange.currentSha256=sha(Buffer.from(text));
const hashes=[];async function walk(dir){for(const e of await readdir(resolve(root,dir),{withFileTypes:true})){const p=resolve(root,dir,e.name);if(e.isDirectory())await walk(relative(root,p));else hashes.push({path:relative(root,p).replaceAll('\\','/'),sha256:sha(await readFile(p))});}}
for(const dir of ['apps/portal/dist','apps/platform-api/dist','apps/desktop/dist','packages/contracts/dist','packages/ui/dist'])await walk(dir);
await writeFile(resolve(out,'build-hashes.json'),JSON.stringify(hashes,null,2)+'\n');
const handoff={recordedAt:new Date().toISOString(),selected:'T056',state:task.status,contractReady:task.contractReady,reportSha256:sha(await readFile('docs/coding/reports/T056.md')),previousReportCount:oldReports.length,previousReportsPreserved:true,originalManifestCount:kickoff.manifest.length,changes,taskIndexOnlySelectedFieldsChanged:true,taskChange:{before:selected,after:task},sourceFrozen:v.sourceFrozen&&repair.sourceFrozen,runDirectory:v.runDirectory,finalRepair:'artifacts/evidence/T056/final-ui-repair/verification.json',finalChangedPaths:repair.changedSinceBase,artifacts:hashes.length,
  releaseGates:after.tasks.filter(t=>['T045','T066'].includes(t.id)).map(t=>({id:t.id,dependencyPolicy:t.dependencyPolicy,unmet:t.dependencies.filter(id=>after.tasks.find(d=>d.id===id).status!=='done')})),externalResult:'incomplete',releaseReady:false};
await writeFile(resolve(out,'handoff.json'),JSON.stringify(handoff,null,2)+'\n');console.log(JSON.stringify({runDirectory:v.runDirectory,changes:changes.map(c=>c.path),previousReportsPreserved:true,artifacts:hashes.length,task:task.status}));
