import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
const evidence='artifacts/evidence/T010/recheck-2026-10-25'; const reportPath='docs/coding/reports/T010.md';
const baseline=JSON.parse(await readFile(evidence+'/baseline.json','utf8'));
const sha=data=>createHash('sha256').update(data).digest('hex');
const modified=[]; const missing=[];
for(const [path,hash] of Object.entries(baseline.hashes)){
  try{if(sha(await readFile(path))!==hash)modified.push(path.replace(/^\.\//,''));}catch(error){if(error.code==='ENOENT')missing.push(path);else throw error;}
}
const permitted=new Set(['.env.example','README.md','apps/platform-api/src/accounts/migrate.ts','apps/platform-api/src/accounts/migration-history.ts','apps/platform-api/src/modules/auth/providers/wechat/client.ts','apps/platform-api/src/modules/auth/providers/wechat/migration.ts','apps/platform-api/src/modules/auth/providers/wechat/service.ts','apps/platform-api/src/server.ts','apps/portal/src/wechat-panel.tsx','apps/portal/src/main.tsx','packages/contracts/src/wechat-auth.ts','tests/contracts/wechat-protocol.test.mjs','tests/integration/wechat.test.mjs','tests/integration/platform-accounts.test.mjs','tooling/verify-task.mjs','docs/coding/tasks.json',reportPath]);
assert.deepEqual(missing,[]); assert.deepEqual(modified.filter(path=>!permitted.has(path)),[],'Unexpected changes outside T010');
async function walk(dir){const files=[];for(const entry of await readdir(dir,{withFileTypes:true})){if(['node_modules','dist','.git','artifacts'].includes(entry.name))continue;const path=dir+'/'+entry.name;if(entry.isDirectory())files.push(...await walk(path));else files.push(path);}return files;}
const added=(await walk('.')).filter(path=>!(path in baseline.hashes)).map(path=>path.replace(/^\.\//,''));
assert.deepEqual(added.sort(),['docs/engineering/wechat-auth.md','tests/e2e/wechat-smoke.mjs','tests/fixtures/wechat-v4.sql','tests/integration/wechat-http.test.mjs'].sort());
const current=JSON.parse(await readFile('docs/coding/tasks.json','utf8'));
const stripTask=task=>{const clone=structuredClone(task);if(clone.id==='T010'){delete clone.status;delete clone.contractReady;delete clone.report;}return clone;};
assert.deepEqual({...current,tasks:current.tasks.map(stripTask)},{...baseline.tasks,tasks:baseline.tasks.tasks.map(stripTask)});
const task=current.tasks.find(t=>t.id==='T010'); assert.equal(task.status,'implemented');assert.equal(task.contractReady,true);assert.equal(task.report,reportPath);
assert.equal(sha(await readFile(evidence+'/previous-report.md')),baseline.hashes['./'+reportPath]);
const report=await readFile(reportPath,'utf8');assert.ok(report.endsWith(await readFile(evidence+'/previous-report.md','utf8')),'Historical report was not preserved');
const verification=JSON.parse(await readFile(evidence+'/aggregate/verification.json','utf8'));
assert.equal(verification.localResult,'passed');assert.equal(verification.externalResult,'incomplete');assert.equal(verification.releaseReady,false);assert.equal(verification.results.length,9);assert.ok(verification.results.every(x=>x.exitCode===0&&x.result==='passed'));
const logs=await readFile(evidence+'/aggregate/wechat-tests.log','utf8');assert.match(logs,/tests 45/);assert.match(logs,/fail 0/);assert.match(logs,/skipped 0/);
const ui=JSON.parse(await readFile(evidence+'/aggregate/wechat-ui/wechat-ui.json','utf8'));assert.equal(ui.checks.length,8);assert.ok(ui.checks.every(c=>c.result==='passed'));assert.equal(ui.realWechatAuthorization,'not_run');
const external=JSON.parse(await readFile(evidence+'/external-wechat.json','utf8'));assert.equal(external.realRegistration,'not_run');assert.equal(external.realRepeatLogin,'not_run');
const latest=report.split('## 2026-10-14 历史执行报告')[0];
const links=[...latest.matchAll(/\]\(([^)]+)\)/g)].map(x=>x[1]).filter(path=>!/^https?:/.test(path));
const outputPath=resolve(evidence,'handoff.json');
for(const link of links){const target=resolve(dirname(reportPath),link);if(target!==outputPath)await access(target);}
const eligible=current.tasks.filter(t=>t.status==='todo'&&t.dependencyPolicy!=='all_done'&&t.dependencies.every(id=>{const d=current.tasks.find(x=>x.id===id);return d.status==='done'||d.status==='implemented'&&d.contractReady===true;})).map(t=>t.id);
assert.ok(eligible.includes('T011'));
const result={recordedAt:new Date().toISOString(),result:'passed',scope:'T010 only',unchangedOtherTasks:66,originalFileCount:Object.keys(baseline.hashes).length,modifiedFiles:modified,addedFiles:added,missingFiles:missing,otherFilesUnchanged:true,previousReportPreserved:true,reportLinksChecked:links.length,task:{id:task.id,status:task.status,contractReady:task.contractReady,report:task.report},nextEligibleTodo:eligible,releaseReady:false,releaseGates:current.tasks.filter(t=>['T045','T066'].includes(t.id)).map(t=>({id:t.id,policy:t.dependencyPolicy,notDonePrerequisites:t.dependencies.filter(id=>current.tasks.find(x=>x.id===id).status!=='done')})),localVerification:{steps:9,tests:45,wechatBrowserChecks:8,strictExitCode:2,externalResult:'incomplete'}};
await writeFile(outputPath,JSON.stringify(result,null,2));await access(outputPath);console.log(JSON.stringify(result,null,2));
