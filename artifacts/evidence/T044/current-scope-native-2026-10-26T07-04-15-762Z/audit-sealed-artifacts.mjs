import { readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
const out=resolve('artifacts/evidence/T044/current-scope-native-2026-10-26T07-04-15-762Z');
const hash=data=>createHash('sha256').update(data).digest('hex');
const packages=[];
for(const name of ['initial','upgrade']){
 const record=JSON.parse(await readFile(resolve(out,name+'-package.json')));
 const exe=await readFile(resolve(record.output,record.manifest.file));
 const payload=JSON.parse(await readFile(resolve(record.output,'payload-sha256.json')));
 const differences=[];
 for(const item of payload){const target=resolve(record.stage,item.path);if(relative(record.stage,target).startsWith('..'))throw Error('Invalid package path');try{if(hash(await readFile(target))!==item.sha256)differences.push({path:item.path,result:'hash-mismatch'});}catch(error){differences.push({path:item.path,result:'missing-or-unreadable',code:error.code});}}
 const privacy=JSON.parse(await readFile(resolve(record.output,'public-payload-check.json')));
 const scope=JSON.parse(await readFile(resolve(record.output,'release-scope.json')));
 const source=JSON.parse(await readFile(resolve(record.output,'source-build.json')));
 packages.push({name,version:record.manifest.version,installer:resolve(record.output,record.manifest.file),installerSha256:hash(exe),installerBytes:exe.length,installerMatchesManifest:hash(exe)===record.manifest.sha256&&exe.length===record.manifest.bytes,payloadFiles:payload.length,differences,privacyResult:privacy.result,scope,sourceHash:source.sourceHash,buildEvidence:source.buildEvidence,payload});
}
const first=new Map(packages[0].payload.map(item=>[item.path,item.sha256]));
const delta=packages[1].payload.filter(item=>first.get(item.path)!==item.sha256).map(item=>item.path);
const checks={installerHashes:packages.every(p=>p.installerMatchesManifest),allSealedPayloadFiles:packages.every(p=>!p.differences.length),publicPayloadChecks:packages.every(p=>p.privacyResult==='passed'),scopeDeclared:packages.every(p=>p.scope.id==='windows-web-android-v1'&&p.scope.suspendedPlatforms.includes('ios')&&p.scope.suspendedPlatforms.includes('macos')),sameBuildSnapshot:packages[0].sourceHash===packages[1].sourceHash};
const report={recordedAt:new Date().toISOString(),scopeId:'windows-web-android-v1',result:Object.values(checks).every(Boolean)?'passed':'failed',checks,packages:packages.map(({payload,...p})=>p),payloadDelta:delta,publication:'not_run',signing:'unsigned-internal',limitation:'Confirms sealed internal artifacts at the recorded source snapshot. Final internal packaging snapshot only; actual native installation/upgrade/uninstall of these specific binaries is not_run and publication is not_run.'};
await writeFile(resolve(out,'sealed-artifacts-audit.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,packages:report.packages.map(({scope,...p})=>p)},null,2));if(report.result!=='passed')process.exitCode=1;
