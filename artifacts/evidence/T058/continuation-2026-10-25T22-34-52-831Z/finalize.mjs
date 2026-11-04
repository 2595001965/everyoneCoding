import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const {base}=JSON.parse(await readFile('artifacts/evidence/T058/active-continuation.json','utf8'));
const exitCode=Number(process.argv[2]); assert.equal(exitCode,1,'Use the observed strict external outer exit code from this Windows launch chain');
const v=JSON.parse(await readFile('artifacts/evidence/T058/current-verification.json','utf8'));
assert.equal(v.localResult,'passed'); assert.equal(v.sourceFrozen,true); assert.equal(v.predecessorEvidencePreserved,true); assert.equal(v.results.length,12); assert.ok(v.results.every(r=>r.exitCode===0));
const counts=[];
for(const stage of ['contracts-and-consumers','adapter-and-skill-consumers']) {const log=await readFile(v.evidence+'/'+stage+'.log','utf8'); const n=label=>Number(log.match(new RegExp('(?:#|ℹ) '+label+' (\\d+)'))?.[1]); assert.ok(n('tests')>0); assert.equal(n('tests'),n('pass'));assert.equal(n('fail'),0);assert.equal(n('cancelled'),0);assert.equal(n('skipped'),0);counts.push(n('tests'));}
const oldReport=await readFile(base+'/before/docs/coding/reports/T058.md'); assert.ok(oldReport.equals(await readFile('docs/coding/reports/T058.md')),'Report changed since kickoff; merge current user changes first');
let prefix=await readFile(base+'/report-prefix.md','utf8'); for(const [key,value] of Object.entries({CORE:counts[0],ADAPTERS:counts[1],TOTAL:counts.reduce((a,b)=>a+b,0),EXIT:exitCode}))prefix=prefix.replaceAll('{{'+key+'}}',String(value));assert.ok(!prefix.includes('{{'));
const tasks=await readFile('docs/coding/tasks.json','utf8'); const start=tasks.indexOf('"id": "T058"'),end=tasks.indexOf('"id": "T059"',start);assert.ok(start>0 && end>start);const selected=tasks.slice(start,end);assert.ok(selected.includes('"status": "implemented"')); const updated=tasks.slice(0,start)+selected.replace('"status": "implemented"','"status": "done"')+tasks.slice(end);
const oldIndex=JSON.parse(tasks),newIndex=JSON.parse(updated); for(const t of oldIndex.tasks){const after=newIndex.tasks.find(x=>x.id===t.id);assert.deepEqual(t.id==='T058'?{...after,status:t.status}:after,t);}assert.equal(newIndex.tasks.find(t=>t.id==='T058').contractReady,true);
await writeFile(base+'/invocation.json',JSON.stringify({command:['node','tooling/verify-task.mjs','--','T058','--strict-external'],observedOuterExitCode:exitCode,configuredStrictExitCode:2,innerNativeExitCode:'not_observed',localResult:v.localResult,externalResult:v.externalResult,releaseReady:false,evidence:v.evidence,counts},null,2)+'\n');
await writeFile('docs/coding/reports/T058.md',Buffer.concat([Buffer.from(prefix,'utf8'),oldReport])); await writeFile('docs/coding/tasks.json',updated);
console.log(JSON.stringify({task:'T058',status:'done',contractReady:true,localStages:v.results.length,tests:counts.reduce((a,b)=>a+b,0),observedStrictOuterExitCode:exitCode}));
