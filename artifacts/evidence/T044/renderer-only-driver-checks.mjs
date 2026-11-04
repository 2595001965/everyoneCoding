import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { run } from '../../../tooling/process.mjs';
const out=resolve('artifacts/evidence/T044/renderer-only-driver-checks');await mkdir(out,{recursive:true});
const commands=[['--check','tests/reliability/installed-client.mjs'],['--check','tests/reliability/installer-smoke.mjs'],['node_modules/eslint/bin/eslint.js','tests/reliability/installed-client.mjs','tests/reliability/installer-smoke.mjs']];
const results=[];for(let i=0;i<commands.length;i++){const r=await run(process.execPath,commands[i],{echo:false});await writeFile(resolve(out,`${i}.log`),r.output);results.push({...r,result:r.exitCode===0?'passed':'failed'});}
const files=[];for(const path of ['tests/reliability/installed-client.mjs','tests/reliability/installer-smoke.mjs'])files.push({path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')});
const report={recordedAt:new Date().toISOString(),scopeId:'windows-web-android-v1',result:results.every(r=>r.exitCode===0)?'passed':'failed',results,files,limitation:'Syntax and targeted lint only. Full installation regression remains awaiting current build and actual Windows UI verification.'};await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));if(report.result!=='passed')process.exitCode=1;
