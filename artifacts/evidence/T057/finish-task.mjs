import {readFile,writeFile} from 'node:fs/promises';
const p='docs/coding/tasks.json',index=JSON.parse(await readFile(p,'utf8')),task=index.tasks.find(t=>t.id==='T057');
if(task.status!=='in_progress')throw Error('Unexpected T057 state; preserve task index');
const v=JSON.parse(await readFile('artifacts/evidence/T057/current-verification.json','utf8'));if(v.localResult!=='passed'||!v.sourceFrozen||!v.reportsPreserved)throw Error('Verification incomplete');
task.status='implemented';task.contractReady=true;task.report='docs/coding/reports/T057.md';await writeFile(p,JSON.stringify(index,null,2)+'\n');
