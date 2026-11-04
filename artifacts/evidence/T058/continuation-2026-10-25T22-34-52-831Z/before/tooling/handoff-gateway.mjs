import { readFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence=resolve(root,'artifacts/evidence/T055');
const before=JSON.parse(await readFile(resolve(evidence,'original-tasks.json'),'utf8'));
const now=JSON.parse(await readFile(resolve(root,'docs/coding/tasks.json'),'utf8'));
const changes=[],unrelatedSourceChanges=[];
for(const task of before.tasks) {
  const current=now.tasks.find(t=>t.id===task.id);
  if(task.id!=='T055'&&JSON.stringify(task)!==JSON.stringify(current))throw new Error('Other task changed: '+task.id);
  if(task.id==='T055')for(const key of Object.keys(task))if(!['status','contractReady','report'].includes(key)&&JSON.stringify(task[key])!==JSON.stringify(current[key]))throw new Error('Task requirement/dependency changed');
}
const allowed=new Set(['apps/platform-api/src/modules/gateway/invoke.ts','apps/platform-api/src/modules/gateway/service.ts','apps/platform-api/src/modules/gateway/migration.ts',
  'apps/platform-api/src/modules/ledger/service.ts','apps/platform-api/src/server.ts','apps/portal/src/main.tsx',
  'apps/desktop/src/node/main.ts','apps/desktop/src/renderer/features/models/models-panel.tsx','packages/providers/package.json',
  'packages/contracts/src/models.ts','packages/pricing/src/index.ts',
  'docs/architecture/platform-ledger-v1.md',
  'packages/ui/package.json','packages/ui/src/index.tsx','packages/ui/src/style.css','pnpm-lock.yaml',
  'tests/integration/platform-accounts.test.mjs','tooling/verify-gateway.mjs','tooling/workspace.mjs','docs/coding/tasks.json','README.md','.env.example']);
const digest=async path=>createHash('sha256').update(await readFile(resolve(root,path))).digest('hex');
const original=JSON.parse(await readFile(resolve(evidence,'original-files.json'),'utf8'));
for(const file of original){const hash=await digest(file.path);if(hash!==file.sha256){(allowed.has(file.path)?changes:unrelatedSourceChanges).push({path:file.path,before:file.sha256,after:hash});}}
const prior=JSON.parse(await readFile(resolve(evidence,'previous-evidence.json'),'utf8'));
const unrelatedEvidenceChanges=[];
for(const file of prior)if(await digest(file.path)!==file.sha256)unrelatedEvidenceChanges.push({path:file.path,before:file.sha256,after:await digest(file.path)});
const verification=JSON.parse(await readFile(resolve(evidence,'verification.json'),'utf8'));
for(const artifact of verification.artifacts)if(await digest(artifact.path)!==artifact.sha256)throw new Error('Build artifact changed after verification: '+artifact.path);
const gates=['T045','T066'].map(id=>{const task=now.tasks.find(t=>t.id===id);if(task.dependencyPolicy!=='all_done')throw new Error('Release gate changed');return {id,policy:task.dependencyPolicy,result:task.dependencies.every(dep=>now.tasks.find(t=>t.id===dep)?.status==='done')?'ready':'not_passed',notDone:task.dependencies.filter(dep=>now.tasks.find(t=>t.id===dep)?.status!=='done')};});
const report=await readFile(resolve(root,'docs/coding/reports/T055.md'),'utf8');
for(const [,target] of report.matchAll(/\]\(([^)]+)\)/g))if(!target.startsWith('http')&&!target.endsWith('/handoff.json'))await readFile(resolve(root,'docs/coding/reports',target));
const result={recordedAt:new Date().toISOString(),task:now.tasks.find(t=>t.id==='T055'),otherTaskRecordsUnchanged:true,originalSourceFiles:original.length,changes,unrelatedSourceChanges,unrelatedEvidenceChanges,scopeNote:'Changes outside T055 were detected during this run and preserved. This agent did not edit or restore those files; do not attribute them to T055.',previousEvidenceUnchanged:prior.length-unrelatedEvidenceChanges.length,verifiedBuildArtifacts:verification.artifacts.length,gates,localResult:verification.localResult,taskExternalResult:verification.taskExternalResult,externalResult:'incomplete',releaseReady:false};
await writeFile(resolve(evidence,'handoff.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({task:'T055',status:result.task.status,otherTaskRecordsUnchanged:true,changedOriginalFiles:changes.length,unrelatedSourceChanges:unrelatedSourceChanges.map(f=>f.path),unrelatedEvidenceChanges:unrelatedEvidenceChanges.length,previousEvidenceUnchanged:result.previousEvidenceUnchanged,gates:gates.map(g=>({id:g.id,result:g.result})),localResult:result.localResult,taskExternalResult:result.taskExternalResult}));
