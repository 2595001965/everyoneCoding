import { readFile, writeFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
const out='artifacts/evidence/release-scope-docs-2026-10-26';
const manifest=JSON.parse(await readFile(`${out}/changes.json`,'utf8'));
const scope=JSON.parse(await readFile('docs/releases/windows-web-android-scope.json','utf8'));
const text=await readFile('docs/releases/windows-web-android-scope.md','utf8');
const requirements=[...text.matchAll(/^\| ([A-Z]+-\d+) \|/gm)].map(m=>m[1]);
const tasks=[...text.matchAll(/^\| \[(T\d{3})\]\(\.\.\/coding\/tasks\//gm)].map(m=>m[1]);
const badLinks=[];
for(const {path} of manifest.changes){
 const contents=await readFile(path,'utf8');
 for(const match of contents.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)){
  const target=match[1];if(/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target)||target.includes('<'))continue;
  try{await access(resolve(dirname(path),target.split('#')[0]));}catch{badLinks.push({path,target});}
 }
}
const currentPrdSha256=createHash('sha256').update(await readFile('docs/软件需求文档.md')).digest('hex');
const checks={scopeId:scope.id==='windows-web-android-v1',scopeVersionDocument:text.includes(`范围版本：**${scope.version}**`),allTasks:tasks.length===67&&new Set(tasks).size===67&&scope.tasks.every(task=>tasks.includes(task.id)),allRequirements:requirements.length===171&&new Set(requirements).size===171&&scope.requirements.every(requirement=>requirements.includes(requirement.id)),allLinks:badLinks.length===0};
const report={recordedAt:new Date().toISOString(),result:Object.values(checks).every(Boolean)?'passed':'failed',scopeId:scope.id,scopeVersion:scope.version,checks,changedFiles:manifest.changes.length,currentPrdSha256,badLinks,limitation:'Documentation coverage/link validation only; no feature acceptance or publication is established.'};
await writeFile(`${out}/validation.json`,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
if(report.result!=='passed')process.exitCode=1;
