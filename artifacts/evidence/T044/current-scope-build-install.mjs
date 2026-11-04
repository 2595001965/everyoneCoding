import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from '../../../tooling/process.mjs';
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const packagesOnly=process.argv.slice(2).includes('--packages-only');
const outputIndex=process.argv.indexOf('--output-root'),outputArgs=outputIndex<0?[]:['--output-root',process.argv[outputIndex+1]];
const out=resolve(root,'artifacts/evidence/T044','current-scope-native-'+stamp);await mkdir(out,{recursive:true});
const results=[];const env={...process.env};
console.log('CURRENT_SCOPE_NATIVE_EVIDENCE '+out);
async function stage(name,args,extra={}){
 const r=await run(process.execPath,args,{env:{...env,...extra},echo:true,timeout:1800000});
 await writeFile(resolve(out,name+'.log'),r.output);results.push({name,command:r.command,exitCode:r.exitCode,result:r.exitCode===0?'passed':'failed'});
 await writeFile(resolve(out,'progress.json'),JSON.stringify({scopeId:'windows-web-android-v1',recordedAt:new Date().toISOString(),results,publication:'not_run'},null,2));
 if(r.exitCode!==0)throw Error(`${name} failed with exit ${r.exitCode}; original output retained`);
}
try{
 await stage('package-initial',['--use-system-ca','--use-env-proxy','tooling/release/package-windows.mjs',...outputArgs]);
 const initial=JSON.parse(await readFile(resolve(root,'artifacts/evidence/T044/latest-package.json'),'utf8'));if(initial.manifest.version!=='0.1.0')throw Error('Expected internal initial 0.1.0');
 await writeFile(resolve(out,'initial-package.json'),JSON.stringify(initial,null,2));
 await stage('package-upgrade',['--use-system-ca','--use-env-proxy','tooling/release/package-windows.mjs','--version','0.1.1',...outputArgs]);
 const upgrade=JSON.parse(await readFile(resolve(root,'artifacts/evidence/T044/latest-package.json'),'utf8'));if(upgrade.manifest.version!=='0.1.1')throw Error('Expected internal upgrade 0.1.1');
 await writeFile(resolve(out,'upgrade-package.json'),JSON.stringify(upgrade,null,2));
 if(!packagesOnly){const runtime=resolve(process.env.LOCALAPPDATA,'EveryoneCode-Acceptance');await mkdir(runtime,{recursive:true});await stage('installer',['tests/reliability/installer-smoke.mjs'],{T044_INITIAL_PACKAGE:resolve(out,'initial-package.json'),T044_UPGRADE_PACKAGE:resolve(out,'upgrade-package.json'),EVERYONECODE_EVIDENCE_DIR:resolve(out,'installer'),EVERYONECODE_TEST_RUNTIME_ROOT:await realpath(runtime)});}
 await writeFile(resolve(out,'verification.json'),JSON.stringify({scopeId:'windows-web-android-v1',recordedAt:new Date().toISOString(),result:'passed',results,initial,upgrade,installationAcceptance:packagesOnly?'not_run':'passed',publication:'not_run',signing:'unsigned-internal',limitation:packagesOnly?'Internal packages generated only; native installation/upgrade/uninstall and publication remain separate.':'Internal current-host install/upgrade/uninstall only; final release and remaining external acceptance are separate.'},null,2));
}catch(error){await writeFile(resolve(out,'verification.json'),JSON.stringify({scopeId:'windows-web-android-v1',recordedAt:new Date().toISOString(),result:'failed',error:String(error),results,publication:'not_run'},null,2));throw error;}
