import { readFile,mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes,randomUUID } from 'node:crypto';
import { parseGatewayVerificationConfig,parseGatewayVerificationOptions,gatewayVerificationInput,gatewayVerificationFollowup,readGatewayCredential,verifyGatewayPlatformSettlement,gatewayVerificationBillingDiagnostics,recoverGatewayVerificationSettlement,gatewayVerificationModelAvailability } from './gateway-verification-input.mjs';
import { installGatewayTransportWitness } from './gateway-transport-witness.mjs';
import { startTestDatabase } from '../tests/fixtures/platform-database.mjs';
import { seedCatalog } from '../tests/fixtures/catalog.mjs';
import { migrateLedger } from '../apps/platform-api/dist/modules/ledger/migration.js';
import { migrateGateway } from '../apps/platform-api/dist/modules/gateway/migration.js';
import { migrateBudget } from '../apps/platform-api/dist/modules/budget/migration.js';
import { LedgerService } from '../apps/platform-api/dist/modules/ledger/service.js';
import { GatewayService } from '../apps/platform-api/dist/modules/gateway/service.js';
import { createServer } from '../apps/platform-api/dist/server.js';
import { readSSE } from '../packages/providers/dist/openai/sse.js';
const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR||'artifacts/evidence/T055/external',new Date().toISOString().replaceAll(':','-'));await mkdir(evidence,{recursive:true});
const args=process.argv.slice(2),results=[];
let file=process.env.EVERYONECODE_GATEWAY_VERIFY_CONFIG,options,selectedEndpoints=[];
const credentials=new Map();
const safeDiagnostic = error => ({ name: error?.name ?? 'Error', code: typeof error?.code === 'string' ? error.code.slice(0,100) : undefined,
  message: [...credentials.values(), process.env.PLATFORM_GATEWAY_KEY].filter(Boolean).reduce((message, secret) => message.replaceAll(secret, '[REDACTED]'), String(error?.message ?? error)).slice(0,1000) });
const modelAvailability=[];
let phase='configuration',credentialPrompts=0,gatewayInvocations=0;
let db,api,witness;const previous=process.env.PLATFORM_GATEWAY_KEY;
try {
  options=parseGatewayVerificationOptions(args);file=options.config??file;
  if(!file)for(const endpoint of ['openai-chat','anthropic-messages'])results.push({endpoint,result:'not_run',reason:'No authorized gateway verification config. Needs real endpoint, model, tool/stream declaration, server-only credential environment and verified same-currency price. Protocol fixtures do not satisfy this check.'});
  else {
    const config=parseGatewayVerificationConfig(JSON.parse(await readFile(resolve(file),'utf8')));
    if(options.endpoint&&!config.some(c=>c.endpointType===options.endpoint))throw new Error('Selected endpoint is not configured');
    const selected=config.filter(c=>!options.endpoint||c.endpointType===options.endpoint);selectedEndpoints=selected.map(c=>c.endpointType);
    phase='credential-input';
    for(const name of new Set(selected.map(c=>c.keyEnvironment))) {
      let secret=process.env[name];
      if(!secret&&options.stdinKey){credentialPrompts++;secret=await readGatewayCredential(name);}
      if(secret)credentials.set(name,secret);
    }
    phase='model-catalog-preflight';
    for(const channel of selected){const secret=credentials.get(channel.keyEnvironment);if(secret)modelAvailability.push({endpoint:channel.endpointType,...await gatewayVerificationModelAvailability(channel,secret)});}
    const unavailable=modelAvailability.filter(item=>['not_listed','unavailable'].includes(item.status));
    if(unavailable.length){for(const channel of config)results.push({endpoint:channel.endpointType,result:'not_run',reason:unavailable.some(item=>item.endpoint===channel.endpointType)?'Provider model catalog did not confirm the configured model; refused before database startup, model calls or holds':'Preflight refused the selected configuration; no model invoked'});}
    else {
    witness=installGatewayTransportWitness(selected,()=>credentials.values());
    phase='database-runtime';
    db=await startTestDatabase();const f=await seedCatalog(db);await migrateLedger(db.pool);await migrateGateway(db.pool);await migrateBudget(db.pool);
    const master=randomBytes(32).toString('hex');process.env.PLATFORM_GATEWAY_KEY=master;
    const gateway=new GatewayService(db.pool,master),ledger=new LedgerService(db.pool);
    const user=await f.accounts.acceptVerifiedLogin({provider:'github',subject:'authorized-gateway-verification',displayName:'External gateway verification'});
    await ledger.adjust({schemaVersion:1,idempotencyKey:randomUUID(),userId:user.account.userId,currency:'USD',action:'credit',amount:'10',evidence:'Isolated validation wallet; no payment claim'},f.principal,randomUUID());
    api=createServer(db.url);const address=await api.listen({host:'127.0.0.1',port:0});
    phase='channel-verification';
    for(const [i,c] of config.entries()) {
      if(!selectedEndpoints.includes(c.endpointType)){results.push({endpoint:c.endpointType,result:'not_run',reason:'Explicitly excluded by --endpoint; previous evidence is not imported or counted as this run'});continue;}
      const secret=credentials.get(c.keyEnvironment);if(!secret){results.push({endpoint:c.endpointType,result:'not_run',reason:'Dedicated server credential not configured'});continue;}
      const calls=[];
      try {
        if(c.price.rules.currency!=='USD')throw new Error('Use explicitly verified USD test prices');
        const provider={...f.providers[i],configVersion:2,endpointTypes:['openai-chat',c.endpointType].filter((v,k,a)=>a.indexOf(v)===k),settings:{schemaVersion:1,baseUrl:c.baseUrl,authentication:c.authentication,timeoutMs:120000,retries:0,parameters:{maxOutputTokens:1024,...(c.endpointType==='openai-chat'?{reasoningEffort:'none'}:{})}}};
        await f.mutate({action:'save-provider',provider});const model={...f.models[i],id:randomUUID(),model:{providerId:provider.id,modelId:c.modelId,endpointType:c.endpointType,configVersion:2},settings:{...f.models[i].settings,capabilities:{streaming:'supported',tools:'supported',usage:'supported',cache:'unknown',source:'user-declared'}}};
        const priceId=randomUUID();
        await f.mutate({action:'save-model',model});await f.mutate({action:'publish-price',id:priceId,model:model.model,effectiveFrom:new Date().toISOString(),source:c.price.source,rules:c.price.rules});await gateway.saveSecret(provider.id,secret,f.principal,randomUUID());
        // A fresh controlled input is a new acceptance probe, never a replay of
        // an earlier unknown request. The receipt is only generated AFTER the
        // first model tool call, so copying the initial prompt cannot pass.
        const proof='EveryoneCode-'+randomUUID(),input=gatewayVerificationInput(c.endpointType,proof);
        const call=async input=>{
          const logicalRequestId=randomUUID(),body={schemaVersion:1,model:model.model,currency:'USD',logicalRequestId,budgetId:randomUUID(),budgetLimit:'2',maximum:'1',input};
          gatewayInvocations++;
          const response=await fetch(address+'/v1/gateway/invoke',{method:'POST',headers:{authorization:'Bearer '+user.accessToken,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(180000)});
          if(!response.ok){
            const body=await response.text();let parsed;try{parsed=JSON.parse(body);}catch{/* non-JSON error bodies are not evidence-safe */}
            await writeFile(resolve(evidence,'admission-'+logicalRequestId+'.json'),JSON.stringify({logicalRequestId,httpStatus:response.status,code:typeof parsed?.code==='string'?parsed.code:undefined,errorCode:typeof parsed?.error?.code==='string'?parsed.error.code:undefined,issues:Array.isArray(parsed?.issues)?parsed.issues.map(issue=>({path:issue.path,code:issue.code})):[],supplierRequestObserved:witness.snapshot().records.length>0},null,2));
            throw new Error('Gateway admission HTTP '+response.status);
          }let result;const events=[];
          for await(const frame of readSSE(response.body)){const e=JSON.parse(frame.data);events.push({sequence:e.sequence,kind:e.kind,...(['attempt','response','error','accepted','settlement'].includes(e.kind)?{metadata:e.payload}:{})});if(e.kind==='result')result=e.payload;}
          if(!result)throw new Error('No complete gateway result');
          const initialSettlement=result.settlement;
          let recovery={result,observations:[]};
          try {recovery=await recoverGatewayVerificationSettlement(result,c,async attemptId=>{
            const response=await fetch(address+'/v1/gateway/reconcile',{method:'POST',headers:{authorization:'Bearer '+user.accessToken,'content-type':'application/json'},body:JSON.stringify({schemaVersion:1,attemptId}),signal:AbortSignal.timeout(30000)});
            if(!response.ok)throw new Error('Same-call reconciliation failed');return response.json();
          });}catch{recovery={result,observations:[{attemptId:result.attemptId,status:'recovery-unavailable'}]};}
          result=recovery.result;
          const receipt=await ledger.receipt(result.attemptId,await f.accounts.authenticate(user.accessToken));
          const gatewayCall=await gateway.calls(await f.accounts.authenticate(user.accessToken),result.attemptId);
          const record={logicalRequestId,attemptId:result.attemptId,events,outcome:result.outcome,initialSettlement,reconciliation:recovery.observations,settlement:result.settlement,receipt,gatewayCall};calls.push(record);
          record.billingDiagnostics=gatewayVerificationBillingDiagnostics(result,receipt,gatewayCall.usage,logicalRequestId);
          try { record.platformSettlement=verifyGatewayPlatformSettlement(result,receipt,{logicalRequestId,model:model.model,priceId,acceptedPrice:events.find(e=>e.kind==='accepted')?.metadata.price}); }
          finally { await writeFile(resolve(evidence,'channel-'+i+'.json'),JSON.stringify({endpoint:c.endpointType,calls},null,2)); }
          return result.outcome;
        };
        const first=await call(input);
        const executionReceipt='T055-executed-'+randomUUID();
        const second=await call(gatewayVerificationFollowup(c.endpointType,input,first,proof,JSON.stringify({value:proof,executionReceipt})));
        if(!second.text.includes(executionReceipt)||second.tools.length)throw new Error('Actual tool result roundtrip failed');
        results.push({endpoint:c.endpointType,result:'passed',calls:calls.map(c=>({logicalRequestId:c.logicalRequestId,attemptId:c.attemptId,settlement:c.settlement}))});
      }catch(error){results.push({endpoint:c.endpointType,result:'failed',reason:'Real gateway stream/tool/usage/precise settlement failed; inspect sanitized channel evidence',diagnostic:safeDiagnostic(error),calls:calls.map(c=>({attemptId:c.attemptId,settlement:c.settlement,httpStatuses:c.gatewayCall.attempts.map(a=>a.http_status),errors:c.events.filter(e=>e.kind==='error').map(e=>({category:e.metadata.category,failureCode:e.metadata.failureCode,connectionCode:e.metadata.connectionCode,protocolEvent:e.metadata.protocolEvent,upstreamError:e.metadata.upstreamError})),billingDiagnostics:c.billingDiagnostics}))});}
    }
    }
  }
}catch{results.push({endpoint:phase,result:'failed',reason:phase==='configuration'?'Explicit streaming/tool capability and verified USD price configuration missing or invalid; refused before credential input and network calls':phase==='credential-input'?'Hidden local credential input unavailable, invalid or cancelled; no model invoked':'Authorized runtime or migration invalid; no acceptance claimed'});}
finally{await witness?.close();credentials.clear();await api?.close();await db?.close();if(previous===undefined)delete process.env.PLATFORM_GATEWAY_KEY;else process.env.PLATFORM_GATEWAY_KEY=previous;}
await writeFile(resolve(evidence,'transport.json'),JSON.stringify(witness?.snapshot()??{schemaVersion:1,records:[],reason:'No validated configuration/credential stage; no transport witness installed'},null,2));
const result=results.length===2&&results.every(r=>r.result==='passed')?'passed':'incomplete';
const preflight={phase,configurationSupplied:Boolean(file),credentialPrompts,databaseStarted:Boolean(db),gatewayInvocations,modelAvailability};
const selectedResults=results.filter(r=>selectedEndpoints.includes(r.endpoint));
const selection={endpoints:selectedEndpoints,result:selectedResults.length>0&&selectedResults.every(r=>r.result==='passed')?'passed':'incomplete',scope:options?.endpoint?'single-channel-probe':'two-channel-acceptance'};
const acceptanceScope='Real upstream streaming/tool roundtrip/live usage and settlement at the platform price published before admission; supplier invoice/cash-cost reconciliation is separate and not verified';
await writeFile(resolve(evidence,'gateway-external.json'),JSON.stringify({recordedAt:new Date().toISOString(),result,results,preflight,selection,pricingBasis:'platform-published',acceptanceScope,releaseReady:false},null,2));
console.log(JSON.stringify({result,results,preflight,selection,pricingBasis:'platform-published',directory:evidence}));process.exitCode=results.some(r=>r.result==='failed')?1:result!=='passed'&&options?.strict?2:0;
