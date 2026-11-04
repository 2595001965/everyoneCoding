import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from '../../../../tooling/process.mjs';
const original=resolve(root,'tooling/android/verify-api-authoring-current.mjs');
const target='artifacts/evidence/current/continuation-20261028-model/api-native-owned-lifecycle.mjs';
let text=await readFile(original,'utf8');
text=text.replace(/from\s*(['"])(\.\.?\/[^'"]+)\1/g,(_,quote,path)=>'from '+quote+pathToFileURL(resolve(dirname(original),path)).href+quote);
const anchor='async function nativePhase(phase,revision,onlyError=false){';assert.equal(text.split(anchor).length,2);
text=text.replace(anchor,`async function nativePhase(phase,revision,onlyError=false){
    // Match the other successful native drivers: wake the owned read-only AVD,
    // dismiss its default test keyguard and stop only this fixture's app before
    // starting a fresh Flutter integration-test process. No test is retried.
    const gradle=resolve(mobile,'android/app/build.gradle.kts'),previous=await readFile(gradle,'utf8');
    const configured=previous.replace('applicationId = "com.example.everyonecode_mobile"','applicationId = "com.everyonecode.apiacceptance"');
    assert.ok(configured.includes('applicationId = "com.everyonecode.apiacceptance"'));
    if(configured!==previous)await writeFile(gradle,configured);
    for(const [name,args] of [['wake',['shell','input','keyevent','224']],['unlock',['shell','input','keyevent','82']],['stop',['shell','am','force-stop','com.everyonecode.apiacceptance']]]){
      const lifecycle=await run(environment.adb,['-s',serial,...args],{echo:false,timeout:30000,env:generatedProcessEnvironment(process.env)});
      await save(phase+'-owned-'+name+'.json',{command:lifecycle.command,exitCode:lifecycle.exitCode,output:lifecycle.output,serial,fixtureApplicationId:'com.everyonecode.apiacceptance'});
      assert.equal(lifecycle.exitCode,0);
    }
`);
const command="command:[process.execPath,'tooling/android/verify-api-authoring-current.mjs',productPath]";assert.ok(text.includes(command));text=text.replace(command,`command:[process.execPath,'${target}',productPath]`);
const hashes='const hashes=await Promise.all([...files]';assert.ok(text.includes(hashes));text=text.replace(hashes,`files.add(resolve(root,'${target}'));const hashes=await Promise.all([...files]`);
await writeFile(resolve(root,target),text,{flag:'wx'});
console.log(JSON.stringify({result:'prepared',original:original,runner:target,changes:['explicit owned AVD wake/unlock','unique fixture application ID','stop only fixture app before each original phase','actual runner command and hash retained'],assertionsRemoved:0,automaticRetries:0}));
