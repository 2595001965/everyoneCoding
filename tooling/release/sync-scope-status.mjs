import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../process.mjs';
import { loadScope, readReceipts, evaluateGate } from './scope.mjs';
const scope=await loadScope(),receipts=await readReceipts(scope);
const path=resolve(root,'docs/coding/tasks.json'),index=JSON.parse(await readFile(path,'utf8'));
const recordedAt=new Date().toISOString();
for(const task of index.tasks){
  const gate=evaluateGate(scope,receipts,task.id);
  task.statusReference??={scopeId:['T045','T066'].includes(task.id)?scope.id:'original-task-card-v1.0',report:task.reportFile};
  task.currentScope={...task.currentScope,id:scope.id,version:scope.version,lastAuditedAt:recordedAt,result:gate.result,
    openChecks:[...new Set(gate.blockers.flatMap(item=>item.checks.filter(check=>check.result!=='passed').map(check=>check.id)))],
    suspendedAcceptance:gate.suspended.map(item=>item.id)};
}
index.currentReleaseScope={...index.currentReleaseScope,lastAuditedAt:recordedAt,
  checks:{passed:Object.values(receipts).filter(r=>r.result==='passed').length,failed:Object.values(receipts).filter(r=>r.result==='failed').length,not_run:Object.values(receipts).filter(r=>r.result==='not_run').length},
  releaseReady:evaluateGate(scope,receipts).releaseReady};
await writeFile(path,JSON.stringify(index,null,2)+'\n');
console.log(JSON.stringify(index.currentReleaseScope));
