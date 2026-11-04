import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T056');
import { mkdir,readFile,writeFile,readdir } from 'node:fs/promises';
import { resolve,relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root,run } from './process.mjs';
const args=process.argv.slice(2).filter(a=>a!=='--');
if(args[0]!=='T056'||args.slice(1).some(a=>a!=='--strict-external'))throw new Error('Usage: pnpm verify:task -- T056 [--strict-external]');
const evidence=resolve(root,'artifacts/evidence/T056'),attempt=resolve(evidence,'runs',new Date().toISOString().replaceAll(':','-'));await mkdir(attempt,{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function tree(paths){const files=[];async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){if(['node_modules','dist','build','.dart_tool'].includes(entry.name))continue;const p=resolve(dir,entry.name);if(entry.isDirectory())await walk(p);else if(/\.(ts|tsx|json|mjs|css|yaml)$/.test(entry.name))files.push({path:relative(root,p).replaceAll('\\','/'),sha256:sha(await readFile(p))});}}for(const dir of paths)await walk(resolve(root,dir));return files.sort((a,b)=>a.path.localeCompare(b.path));}
const sourceBefore=await tree(['apps','packages','tooling','tests']);
const tasks=JSON.parse(await readFile(resolve(root,'docs/coding/tasks.json'),'utf8')),task=tasks.tasks.find(t=>t.id==='T056');
const dependencies=await Promise.all(task.dependencies.map(async id=>{const t=tasks.tasks.find(t=>t.id===id);return{id,status:t.status,contractReady:t.contractReady,report:t.report,reportSha256:sha(await readFile(resolve(root,t.report)))};}));
if(dependencies.some(t=>t.status!=='done'&&!(t.status==='implemented'&&t.contractReady)))throw Error('Task prerequisites are not ready');
const stages=[['lint',['tooling/workspace.mjs','lint']],['typecheck',['tooling/workspace.mjs','typecheck']],['build',['tooling/workspace.mjs','build']],
  ['contracts-and-services',['--test','--test-concurrency=1','tests/integration/portal-operations.test.mjs','tests/integration/platform-accounts.test.mjs','tests/integration/catalog.test.mjs','tests/integration/pricing.test.mjs','tests/integration/billing/ledger.test.mjs','tests/integration/billing/gateway.test.mjs','tests/contracts/pricing.test.mjs','tests/contracts/core.test.mjs']],
  ['portal-ui',['tests/e2e/portal-smoke.mjs']],['email-ui',['tests/e2e/email-auth-smoke.mjs']],['oauth-session-ui',['tests/e2e/oauth-session-smoke.mjs']],['wechat-ui',['tests/e2e/wechat-smoke.mjs']],
  ['accounts-ui',['tests/e2e/platform-accounts-smoke.mjs']],['ledger-ui',['tests/e2e/ledger-smoke.mjs']],['catalog-desktop-ui',['tests/e2e/catalog-smoke.mjs']],['gateway-desktop-ui',['tests/e2e/gateway-smoke.mjs']]];
const results=[];
for(const[name,command]of stages){const result=await run(process.execPath,command,{echo:false,timeout:600000,env:{...process.env,EVERYONECODE_EVIDENCE_DIR:resolve(attempt,name),EVERYONECODE_TEST_EVIDENCE_DIR:resolve(attempt,'contracts')}});await writeFile(resolve(attempt,name+'.log'),result.output);results.push({name,command:result.command,exitCode:result.exitCode,result:result.exitCode===0?'passed':'failed'});console.log(name+': '+results.at(-1).result);if(result.exitCode!==0){process.exitCode=1;break;}}
const sourceAfter=await tree(['apps','packages','tooling','tests']),sourceFrozen=JSON.stringify(sourceBefore)===JSON.stringify(sourceAfter);
if(!sourceFrozen)process.exitCode=1;
const releaseGates=tasks.tasks.filter(t=>['T045','T066'].includes(t.id)).map(t=>({id:t.id,dependencyPolicy:t.dependencyPolicy,unmet:t.dependencies.filter(id=>tasks.tasks.find(d=>d.id===id).status!=='done')}));
const reportsPreserved=(await Promise.all(dependencies.map(async t=>sha(await readFile(resolve(root,t.report)))===t.reportSha256))).every(Boolean);
if(!reportsPreserved)process.exitCode=1;
const result={recordedAt:new Date().toISOString(),task:'T056',node:process.version,localResult:results.length===stages.length&&results.every(r=>r.exitCode===0)&&sourceFrozen&&reportsPreserved?'passed':'failed',
  externalResult:'incomplete',releaseReady:false,dependencies,releaseGates,sourceFrozen,reportsPreserved,results,sourceHashes:sourceAfter,
  inheritedExternalChecks:[{result:'not_run',reports:['T008','T009','T010','T011'],detail:'Real mail, Google/GitHub/WeChat identities and public HTTPS callbacks remain inherited; protocol fixtures do not satisfy these.'},
    {result:'incomplete',reports:['T052','T054','T055'],detail:'Inherit all remaining external checks in these versioned reports. Existing Android/PostgreSQL and T055 two-channel live acceptance retain their original scope; no production deployment/payment/disaster recovery or three-platform release claimed.'}],runDirectory:relative(root,attempt).replaceAll('\\','/')};
await writeFile(resolve(attempt,'verification.json'),JSON.stringify(result,null,2)+'\n');await writeFile(resolve(evidence,'current-verification.json'),JSON.stringify(result,null,2)+'\n');
if(!process.exitCode&&args.includes('--strict-external'))process.exitCode=2;
console.log(`T056 localResult=${result.localResult}; inherited externalResult=incomplete; releaseReady=false`);
