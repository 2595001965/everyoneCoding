import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const file='artifacts/evidence/T057/current-verification.json',v=JSON.parse(await readFile(file,'utf8')),out={runDirectory:v.runDirectory,localResult:v.localResult,sourceFrozen:v.sourceFrozen,reportsPreserved:v.reportsPreserved,stages:v.results,ui:[]};
for(const [name,filename]of [['statistics-ui','budget-smoke.json'],['usage-ui','usage-smoke.json'],['agent-ui','agent-smoke.json'],['orchestrator-ui','orchestrator-smoke.json'],['gateway-ui','gateway-smoke.json']]){const body=JSON.parse(await readFile(resolve(v.runDirectory,name,filename),'utf8'));const checks=body.checks??body.results;out.ui.push({name,checks:checks?.map(c=>({name:c.name,result:c.result})),keys:checks?undefined:Object.keys(body)});}
await writeFile('artifacts/evidence/T057/final-summary.json',JSON.stringify(out,null,2));console.log(JSON.stringify(out,null,2));
