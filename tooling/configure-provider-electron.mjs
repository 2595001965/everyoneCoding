// Invoked by configure-default-provider.mjs. Secrets enter only over stdin.
import { app, safeStorage } from 'electron';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ProviderRepository } from '../packages/providers/dist/index.js';
import { SecretVault } from '../packages/secrets/dist/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import '../packages/providers/dist/system-trust.js';
app.setPath('userData', resolve(app.getPath('appData'),'@everyonecode/desktop'));
app.disableHardwareAcceleration();

let store, secret;
async function configure() {
try {
  console.log('System credential storage ready; receiving one-time local input.');
  const port=process.env.EVERYONECODE_PROVIDER_SETUP_PORT,token=process.env.EVERYONECODE_PROVIDER_SETUP_TOKEN;
  if(!/^\d{1,5}$/.test(port??'')||!token)throw Error('Private setup channel missing');
  const local=await fetch('http://127.0.0.1:'+port,{method:'POST',headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
  if(!local.ok)throw Error('Private setup channel refused');
  const input = await local.json(); delete process.env.EVERYONECODE_PROVIDER_SETUP_TOKEN; secret = input.key; delete input.key;
  if (typeof secret !== 'string' || !secret || /[\r\n\0]/.test(secret)) throw Error('Invalid credential input');
  const url = new URL(input.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error('HTTPS provider origin required');
  const baseUrl = url.href.replace(/\/$/,'').replace(/\/v1$/,'') + '/v1';
  const userData = resolve(app.getPath('appData'), '@everyonecode/desktop');
  await mkdir(resolve(userData,'storage'), { recursive: true });
  const vault = new SecretVault(resolve(userData,'secrets/providers'),safeStorage);
  if (!vault.available()) throw Error('Windows credential encryption unavailable');
  store = new LocalStore(resolve(userData,'storage/everyonecode.sqlite'));
  const identities = store.identities();
  let identityId = identities[0]?.id ?? store.createIdentity('本地身份').ref.stableId;
  try {
    const prefs = JSON.parse(await readFile(resolve(userData,'workbench/windows.json'),'utf8'));
    const candidate = prefs.windows?.find(w => identities.some(i => i.id === w.scope?.identityId))?.scope?.identityId;
    if (candidate) identityId = candidate;
  } catch { /* The normal desktop fallback is its first local identity. */ }
  const scope = { identityId, projectId: null }, providers = new ProviderRepository(store);
  const before = providers.view(scope), previousDefault = before.userDefault ?? null;
  let provider = before.providers.find(p => p.settings?.baseUrl === baseUrl && p.source !== 'official');
  const saved = providers.execute(scope,{ action:'save-provider', ...(provider ? {id:provider.ref.stableId}:{}), expectedVersion:provider?.ref.version ?? 0,name:'HejuAPI',source:'relay',endpointTypes:provider?.endpointTypes ?? ['openai-chat','openai-responses','anthropic-messages'],settings:{schemaVersion:1,baseUrl,authentication:'bearer',timeoutMs:120000,retries:0,parameters:{maxOutputTokens:4096}}});
  provider = saved.providers.find(p => p.settings?.baseUrl === baseUrl && p.name === 'HejuAPI');
  const credentialRef = await vault.put({identityId,providerId:provider.ref.stableId},secret);
  providers.execute(scope,{action:'attach-credential',providerId:provider.ref.stableId,expectedVersion:provider.ref.version,credentialRef});
  // Persist only the reference so later authorized acceptance can load the
  // same DPAPI-encrypted credential without a plaintext .env or command line.
  await mkdir(resolve(userData,'verification'),{recursive:true});
  const reference = {schemaVersion:1,userData,identityId,providerId:provider.ref.stableId,baseUrl};
  await writeFile(resolve(userData,'verification/authorized-provider.json'),JSON.stringify(reference,null,2));
  const response = await fetch(baseUrl+'/models',{headers:{authorization:'Bearer '+secret},redirect:'error',signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw Error('Model discovery HTTP '+response.status+'; encrypted provider saved, default selection pending');
  const body = await response.json(), models = [...new Set((body.data ?? []).map(m=>m.id).filter(id=>typeof id==='string' && id.length<=200))];
  const chosen = input.model ?? (previousDefault && models.includes(previousDefault.modelId) ? previousDefault.modelId : undefined);
  if (chosen) {
    if (!models.includes(chosen)) throw Error('Requested default model is not listed by this provider');
    provider = providers.provider(scope,provider.ref.stableId);
    const existing = providers.view(scope).models.find(m=>m.model.providerId===provider.ref.stableId&&m.model.modelId===chosen&&m.model.endpointType==='openai-chat');
    const view = providers.execute(scope,{action:'save-model',...(existing?{id:existing.ref.stableId}:{}),expectedVersion:existing?.ref.version??0,providerId:provider.ref.stableId,modelId:chosen,name:chosen,endpointType:'openai-chat',contextLimit:{status:'unknown',reason:'渠道目录未提供已核验上下文上限'},settings:existing?.settings??defaultModelSettings()});
    const model=view.models.find(m=>m.model.providerId===provider.ref.stableId&&m.model.modelId===chosen&&m.model.endpointType==='openai-chat').model;
    providers.execute(scope,{action:'set-default',layer:'user',model,expectedVersion:view.userVersion});
  }
  const output={result:chosen?'configured':'model-selection-required',...reference,encryptedCredential:true,models,defaultModel:chosen??null,previousDefault};
  const evidence=resolve('artifacts/evidence/release-scope/2026-10-26/provider-configuration.json');
  await writeFile(evidence,JSON.stringify(output,null,2));
  console.log(JSON.stringify(output));
} catch(error) { console.error(secret?String(error).replaceAll(secret,'[REDACTED]'):String(error)); process.exitCode=1; }
finally { secret=undefined; store?.close(); app.exit(process.exitCode??0); }
}
void app.whenReady().then(configure);
