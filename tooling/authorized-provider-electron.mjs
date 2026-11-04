import { app, safeStorage } from 'electron';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ProviderRepository } from '../packages/providers/dist/index.js';
import { SecretVault } from '../packages/secrets/dist/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { diagnoseProvider } from '../packages/providers/dist/diagnostics.js';
// Electron's encrypted store is profile-bound. Use the product's exact profile
// without copying or replacing its Local State encryption material.
app.setPath('userData', resolve(app.getPath('appData'),'@everyonecode/desktop'));
app.disableHardwareAcceleration();

void app.whenReady().then(async()=>{
  let store, secret;
  try {
    const userData=resolve(app.getPath('appData'),'@everyonecode/desktop');
    const ref=JSON.parse(await readFile(resolve(userData,'verification/authorized-provider.json'),'utf8'));
    if(resolve(ref.userData)!==userData)throw Error('Authorized provider profile mismatch');
    store=new LocalStore(resolve(userData,'storage/everyonecode.sqlite'));
    const repo=new ProviderRepository(store),scope={identityId:ref.identityId,projectId:null};
    const provider=repo.provider(scope,ref.providerId);
    const modelId=process.env.EVERYONECODE_SETUP_DEFAULT_MODEL;
    if(process.env.EVERYONECODE_SETUP_DIAGNOSE==='1'){
      secret=await new SecretVault(resolve(userData,'secrets/providers'),safeStorage).read({identityId:ref.identityId,providerId:ref.providerId},provider.credentialRef);
      const diagnostic=await diagnoseProvider(provider,secret,new AbortController().signal);
      console.log(JSON.stringify({result:diagnostic.result??'observed',diagnostic,defaultModel:repo.resolve(scope)?.model.model,capabilities:repo.resolve(scope)?.model.settings.capabilities,encryptedCredential:true}));
    }else if(modelId){
      const existing=repo.view(scope).models.find(m=>m.model.providerId===provider.ref.stableId&&m.model.modelId===modelId&&m.model.endpointType==='openai-chat');
      const settings=structuredClone(existing?.settings??defaultModelSettings());
      if(process.env.EVERYONECODE_SETUP_VERIFIED_CHAT==='1')settings.capabilities={streaming:'supported',tools:'supported',usage:'supported',cache:'unknown',source:'user-declared'};
      const view=repo.execute(scope,{action:'save-model',...(existing?{id:existing.ref.stableId}:{}),expectedVersion:existing?.ref.version??0,providerId:provider.ref.stableId,modelId,name:modelId,endpointType:'openai-chat',contextLimit:{status:'unknown',reason:'渠道未提供核验上限'},settings});
      const model=view.models.find(m=>m.model.providerId===provider.ref.stableId&&m.model.modelId===modelId&&m.model.endpointType==='openai-chat').model;
      repo.execute(scope,{action:'set-default',layer:'user',model,expectedVersion:view.userVersion});
      console.log(JSON.stringify({result:'passed',userData,providerId:provider.ref.stableId,model:repo.resolve(scope).model.model,encryptedCredential:true}));
    }else{
      secret=await new SecretVault(resolve(userData,'secrets/providers'),safeStorage).read({identityId:ref.identityId,providerId:ref.providerId},provider.credentialRef);
      const port=process.env.EVERYONECODE_PROVIDER_SETUP_PORT,token=process.env.EVERYONECODE_PROVIDER_SETUP_TOKEN;
      if(!/^\d{1,5}$/.test(port??'')||!token)throw Error('Private acceptance channel missing');
      const response=await fetch('http://127.0.0.1:'+port,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({key:secret,baseUrl:provider.settings.baseUrl,userData,providerId:ref.providerId,userDefault:repo.view(scope).userDefault??null}),signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw Error('Private acceptance channel refused');
    }
  }catch(error){console.error(secret?String(error).replaceAll(secret,'[REDACTED]'):String(error));process.exitCode=1;}
  finally{secret=undefined;store?.close();app.exit(process.exitCode??0);}
});
