import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { launchInstalledClient, resumeInstalledClient } from './installed-client.mjs';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { run } from '../../tooling/process.mjs';

const args=process.argv.slice(2);assert.equal(args.length,3,'Usage: resume-installed-ui.mjs original-evidence-directory initial-package.json upgrade-package.json');
const original=resolve(args[0]), failure=JSON.parse(await readFile(resolve(original,'installer-failure.json')));
const initial=JSON.parse(await readFile(resolve(args[1]))),upgrade=JSON.parse(await readFile(resolve(args[2])));
const sourceBuild=JSON.parse(await readFile(resolve(initial.output,'source-build.json')));
assert.equal(JSON.parse(await readFile(resolve(upgrade.output,'source-build.json'))).sourceHash,sourceBuild.sourceHash);
const out=resolve(original,'ui-resume-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(out,{recursive:true});
const {install,directory}=failure,data=resolve(directory,'userData'),exe=resolve(install,'EveryoneCode.exe');
assert.equal(JSON.parse(await readFile(resolve(install,'resources/app/package.json'),'utf8')).version,initial.manifest.version);
async function absent(path){try{await access(path);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}}
assert.equal(await absent(resolve(data,'release/update-attempt.json')),true,'Never replay a dispatched or unknown update');
const env={...process.env,EVERYONECODE_USER_DATA:data};delete env.ELECTRON_RUN_AS_NODE;delete env.EVERYONECODE_AUTOMATED;
const ps=resolve(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
async function registration(){const r=await run(ps,['-NoProfile','-NonInteractive','-Command',"$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\EveryoneCode\\Internal';$u=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EveryoneCodeInternal';[pscustomobject]@{dir=$p.InstallDir;version=$u.DisplayVersion;shortcut=(Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'EveryoneCode Internal.lnk'))}|ConvertTo-Json -Compress"],{cwd:process.env.SystemRoot,echo:false});assert.equal(r.exitCode,0);return JSON.parse(r.output.trim());}
const before=await registration();assert.equal(before.dir.toLowerCase(),install.toLowerCase());assert.equal(before.version,initial.manifest.version);assert.equal(before.shortcut,true);
assert.equal(await readFile(resolve(install,'user-project/keep.txt'),'utf8'),'user-owned nested file');assert.equal(await readFile(resolve(install,'user-note.txt'),'utf8'),'user-owned root file');
assert.equal(await readFile(resolve(directory,'source-project/keep.ts'),'utf8'),'export const userSource = "preserve";\n');
let app,page;const results=[];
try{
 app=await resumeInstalledClient({executablePath:exe,env,cwd:dirname(install),evidence:out,label:'resumed-initial'});page=app.page;
 console.log('NATIVE_REOPENED_FIXTURE '+JSON.stringify({evidence:out,pid:app.process().pid,install,userData:data,originalFailurePreserved:true}));
 let view=await page.evaluate(()=>window.everyonecode.storage());const project=view.projects.find(p=>p.name==='安装升级保留项目');assert.ok(project,'Reuse original project, never reseed');
 const scope={identityId:view.scope.identityId,projectId:project.id};
 if(view.scope.projectId!==project.id){assert.equal((await page.evaluate(c=>window.everyonecode.storage(c),storageCommand(view.scope,{action:'select-scope',scope}))).ok,true);view=await page.evaluate(()=>window.everyonecode.storage());}
 assert.ok(view.records.some(r=>r.entity.name==='安装升级记忆'&&r.entity.body==='原安装的真实持久记忆'));assert.equal(view.snapshots.length,1);
 const snapshots=view.snapshots,backupsBefore=await readdir(resolve(data,'release/backups')).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
 results.push({name:'exact-existing-install-project-memory-snapshot-and-user-files-reused-without-reinstallation-or-reseeding',result:'passed'});
 console.log('NATIVE_PICKER_READY '+JSON.stringify({pid:app.process().pid,install,manifest:resolve(upgrade.output,'update.json')}));
 const staged=await page.evaluate(()=>window.everyonecode.release({action:'select-update'}));
 assert.ok(staged.update,'Native selection was cancelled; preserved fixture remains resumable');assert.equal(staged.update.version,upgrade.manifest.version);
 console.log('NATIVE_CANCEL_CONFIRMATION_READY '+JSON.stringify({pid:app.process().pid,install}));
 const cancelled=await page.evaluate(()=>window.everyonecode.release({action:'install-update'}));assert.match(cancelled.message,/已取消更新/);assert.equal(await absent(resolve(data,'release/update-attempt.json')),true);
 await writeFile(resolve(out,'actual-stage-and-cancel.json'),JSON.stringify({result:'passed',stagedVersion:staged.update.version,message:cancelled.message,dispatched:false,dialogOverrides:false,mainDebugger:false},null,2));
 await app.close();app=undefined;assert.equal(JSON.parse(await readFile(resolve(data,'release/session.json'))).clean,true);
 const native=await run(resolve(upgrade.output,upgrade.manifest.file),['/S','/D='+install],{cwd:dirname(install),env,echo:false,timeout:180000});await writeFile(resolve(out,'native-direct-upgrade.json'),JSON.stringify(native,null,2));assert.equal(native.exitCode,0);
 const registered=await registration();assert.equal(registered.version,upgrade.manifest.version);assert.equal(registered.dir.toLowerCase(),install.toLowerCase());
 app=await launchInstalledClient({executablePath:exe,env,cwd:dirname(install),evidence:out,label:'resumed-upgrade'});page=app.page;assert.equal((await page.evaluate(()=>window.everyonecode.release({action:'status'}))).version,upgrade.manifest.version);
 const currentScope=(await page.evaluate(()=>window.everyonecode.storage())).scope;assert.equal((await page.evaluate(c=>window.everyonecode.storage(c),storageCommand(currentScope,{action:'select-scope',scope}))).ok,true);
 const restored=await page.evaluate(()=>window.everyonecode.storage());assert.ok(restored.records.some(r=>r.entity.name==='安装升级记忆'&&r.entity.body==='原安装的真实持久记忆'));assert.deepEqual(restored.snapshots,snapshots);
 const backups=await readdir(resolve(data,'release/backups'));assert.ok(backups.length>backupsBefore.length);for(const b of backups)assert.ok(JSON.parse(await readFile(resolve(data,'release/backups',b,'backup.json'))).files.some(f=>f.path==='storage/everyonecode.sqlite'));
 await page.screenshot({path:resolve(out,'installed-upgraded.png')});await app.close();app=undefined;
 const uninstalled=await run(resolve(install,'Uninstall EveryoneCode.exe'),['/S','_?='+install],{cwd:dirname(install),env,echo:false,timeout:180000});await writeFile(resolve(out,'native-uninstall.json'),JSON.stringify(uninstalled,null,2));assert.equal(uninstalled.exitCode,0);
 assert.equal(await absent(exe),true);await access(resolve(data,'storage/everyonecode.sqlite'));assert.equal(await readFile(resolve(install,'user-project/keep.txt'),'utf8'),'user-owned nested file');assert.equal(await readFile(resolve(install,'user-note.txt'),'utf8'),'user-owned root file');assert.equal(await readFile(resolve(directory,'source-project/keep.ts'),'utf8'),'export const userSource = "preserve";\n');
 const cleanup=await run(ps,['-NoProfile','-NonInteractive','-Command',"if((Test-Path -LiteralPath 'HKCU:\\Software\\EveryoneCode\\Internal') -or (Test-Path -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EveryoneCodeInternal') -or (Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'EveryoneCode Internal.lnk'))){exit 1}"],{cwd:process.env.SystemRoot,echo:false});assert.equal(cleanup.exitCode,0);
 results.push({name:'real-picker-cancel-normal-exit-direct-upgrade-same-path-reopen-backup-and-original-data-native-uninstall',result:'passed'});
 await writeFile(resolve(out,'verification.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:'passed',originalEvidence:original,originalFailure:failure.message,results,publication:'not_run',signing:'unsigned-internal',sourceSnapshot:sourceBuild.sourceHash,limitation:'Resumed the exact recorded internal build after a cancelled picker; original failed run remains failed. Later source changes require final recalibration.'},null,2));
}catch(error){await writeFile(resolve(out,'failure.json'),JSON.stringify({recordedAt:new Date().toISOString(),error:String(error),install,directory,results},null,2));throw error;}
finally{await app?.close().catch(()=>{});}
