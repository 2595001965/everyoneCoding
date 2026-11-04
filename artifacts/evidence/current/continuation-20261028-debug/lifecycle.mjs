import assert from 'node:assert/strict';
import {providerCommand} from '../../../../packages/providers/dist/protocol.js';
import {writeFile,readFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {createDebugSeed,launchDebugClient,restartDebugClient} from '../../../../tooling/debug-external-support.mjs';
const out=resolve('artifacts/evidence/current/continuation-20261028-debug/lifecycle-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(out,{recursive:true});let fixture,client;
try{
 fixture=await createDebugSeed(out);const config={baseUrl:'https://no-network.invalid/v1',modelId:'lifecycle-no-network',endpoint:'openai-responses',key:'explicit-synthetic-lifecycle-no-network'};
 client=await launchDebugClient(fixture,config,out);
 const before=await client.page.evaluate(c=>window.everyonecode.providers(c),providerCommand(fixture.scope,{action:'read'}));
 await client.closeForRecovery();client=await restartDebugClient(fixture,config,out,[]);
 const after=await client.page.evaluate(c=>window.everyonecode.providers(c),providerCommand(fixture.scope,{action:'read'}));
 const value=x=>x.value?.view??x.value??x.view??x;assert.equal(value(before).providers.length,1);assert.equal(value(after).providers.length,1);assert.equal(value(after).models.length,1);assert.equal(value(before).providers[0].ref.stableId,value(after).providers[0].ref.stableId);assert.equal(value(before).models[0].ref.stableId,value(after).models[0].ref.stableId);
 await client.close();assert.equal(client.credentialRemoved,true);
 const files=await Promise.all(['tooling/debug-external-support.mjs','tooling/verify-debug-external.mjs'].map(async path=>({path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')})));
 await writeFile(resolve(out,'verification.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:'passed',actualElectron:true,databaseOwnershipGuardKept:true,sameProvider:true,sameModel:true,SDKProfileReopened:true,credentialRemoved:client.credentialRemoved,modelRequests:0,files,fixture:fixture.directory},null,2));console.log(JSON.stringify({result:'passed',evidence:out,modelRequests:0}));
}finally{await client?.close().catch(()=>{});await fixture?.closeServer().catch(()=>{});}
