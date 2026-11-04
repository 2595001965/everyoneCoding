import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { root } from '../../../tooling/process.mjs';
import { loadScope, automaticScenarios } from '../../../tooling/release/scope.mjs';
import { validateAgentsReport, agentScenarios } from '../../../tooling/agents-real-proof.mjs';

const out=resolve(root,'artifacts/evidence/current/agents-verifier-qa',new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const sourcePaths=['tooling/agents-external-core.mjs','tooling/agents-real-proof.mjs','tooling/verify-agents-external.mjs','tests/integration/real-agents-verifier.test.mjs'];
const hash=data=>createHash('sha256').update(data).digest('hex');
const sources=async()=>Promise.all(sourcePaths.map(async path=>({path,sha256:hash(await readFile(resolve(root,path)))})));
const before=await sources(),steps=[];
async function command(name,args,{env=process.env,timeout=600000,expected=0}={}){
 const startedAt=new Date().toISOString(),child=spawn(process.execPath,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
 child.stdout.on('data',part=>stdout+=part);child.stderr.on('data',part=>stderr+=part);
 const timer=setTimeout(()=>child.kill(),timeout);
 const code=await new Promise((accept,reject)=>{child.on('error',reject);child.on('close',accept);}).finally(()=>clearTimeout(timer));
 await writeFile(resolve(out,name+'.log'),stdout+stderr);const entry={name,command:['node',...args],startedAt,finishedAt:new Date().toISOString(),exitCode:code,expectedExitCode:expected,result:code===expected?'passed':'failed',log:relative(root,resolve(out,name+'.log')).replaceAll('\\','/')};steps.push(entry);assert.equal(code,expected,name+': '+stderr);return stdout;
}
let failure;
try{
 await command('lint',['node_modules/eslint/bin/eslint.js',...sourcePaths,'tooling/release/scope.mjs'],{timeout:60000});
 const check=(await loadScope()).checks.find(check=>check.id==='agents.real');assert.deepEqual(check.command,['tooling/verify-agents-external.mjs']);assert.deepEqual(check.requiredScenarios,agentScenarios);assert.deepEqual(check.report,{file:'agents-real.json',array:'results'});
 const latestProtocol=JSON.parse(await readFile(resolve(root,'artifacts/evidence/current/agents-verifier-contract/2026-10-26T11-07-55-768Z/agents-real.json'),'utf8'));
 await validateAgentsReport(latestProtocol,{protocolContract:true});await assert.rejects(validateAgentsReport(latestProtocol),/protocol-only|incomplete/);await assert.rejects(automaticScenarios(check,latestProtocol,'unused-protocol.json'),/protocol-only|incomplete/);
 steps.push({name:'strict-gate-rejects-protocol',result:'passed',sevenContractScenarios:latestProtocol.results.length,realModelAccepted:false});
 const cleanEnv={...process.env,EVERYONECODE_EVIDENCE_DIR:resolve(out,'missing-config')};for(const key of Object.keys(cleanEnv))if(key.startsWith('EVERYONECODE_OPENAI_CHAT_'))delete cleanEnv[key];
 await command('missing-config',['tooling/verify-agents-external.mjs'],{env:cleanEnv,timeout:30000,expected:2});const absent=JSON.parse(await readFile(resolve(out,'missing-config/agents-real.json'),'utf8'));assert.equal(absent.result,'not_run');assert.ok(absent.results.length===7&&absent.results.every(row=>row.result==='not_run'&&row.mock===false));
 await command('protocol-contract',['--test','--test-concurrency=1','tests/integration/real-agents-verifier.test.mjs']);
}catch(error){failure=error.message;}
const after=await sources(),sourceFrozen=JSON.stringify(before)===JSON.stringify(after),result=!failure&&sourceFrozen?'passed':'failed';
await writeFile(resolve(out,'verification.json'),JSON.stringify({recordedAt:new Date().toISOString(),result,steps,sourceFrozen,before,after,failure,externalAcceptance:'not_run',publication:'not_run'},null,2)+'\n');
console.log(JSON.stringify({result,evidence:relative(root,out).replaceAll('\\','/'),sourceFrozen,steps:steps.map(({name,result,exitCode})=>({name,result,exitCode})),failure}));process.exitCode=result==='passed'?0:1;
