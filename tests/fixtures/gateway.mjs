import {migrateBudget} from '../../apps/platform-api/dist/modules/budget/migration.js';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { startTestDatabase } from './platform-database.mjs';
import { seedCatalog } from './catalog.mjs';
import { chat, responses } from './openai-sse.mjs';
import { messages } from './anthropic-sse.mjs';
import { migrateLedger } from '../../apps/platform-api/dist/modules/ledger/migration.js';
import { migrateGateway } from '../../apps/platform-api/dist/modules/gateway/migration.js';
import { LedgerService } from '../../apps/platform-api/dist/modules/ledger/service.js';
import { GatewayService } from '../../apps/platform-api/dist/modules/gateway/service.js';
import { GatewayRunner } from '../../apps/platform-api/dist/modules/gateway/invoke.js';
export const gatewayRules = () => {
  const price={status:'priced',unitTokens:1000,mode:'graduated',tiers:[{fromTokens:0,amount:'1'}]};
  return {currency:'USD',input:price,output:price,cacheRead:price,cacheWrite:price};
};
export async function gatewayFixture() {
  const db=await startTestDatabase(), f=await seedCatalog(db), seen=[];
  const credential='isolated-upstream-'+randomUUID(),masterKey=randomBytes(32).toString('hex');
  let mode='valid', release, entered, retry=0;
  const upstream=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;const input=JSON.parse(body);
    seen.push({path:req.url,input,authenticated:req.headers.authorization==='Bearer '+credential||req.headers['x-api-key']===credential,httpAttemptId:req.headers['x-client-request-id']});
    if(mode==='auth'){res.writeHead(401);res.end(credential);return;}
    if(mode==='retry'&&retry++===0){res.writeHead(429,{'retry-after':'0'});res.end();return;}
    if(mode==='timeout'){entered?.(seen.at(-1));return;}
    const id='req-'+randomUUID(),noRequestId=mode.startsWith('no-request-id')||mode==='partial-no-request-id';
    res.writeHead(200,{'content-type':'text/event-stream',...(noRequestId?{}:{'x-request-id':mode==='heju-missing-cache'?'different-upstream-id':id,'request-id':id,...(mode==='heju-missing-cache'?{'x-oneapi-request-id':id}:{})})});
    // Test-only Heju mode supplies its actual header and omits stream cache
    // details. The paired log fixture stays a distinct HTTP endpoint.
    const tools=Boolean(input.tools?.length)&&input.tool_choice!=='none'&&input.tool_choice?.type!=='none',usage=mode!=='missing';
    let source=(req.url.endsWith('/messages')?messages({tools,usage,cache:true}):(req.url.endsWith('/responses')?responses({tools,usage}):chat({tools,usage})).replace('"cached_tokens":4','"cached_tokens":4,"cache_write_tokens":0'))
      .replaceAll('msg-protocol-fixture','msg-'+randomUUID()).replaceAll('resp-fixture','resp-'+randomUUID()).replaceAll('chatcmpl-fixture','chatcmpl-'+randomUUID());
    if(mode==='heju-missing-cache')source=source.replace(/,"prompt_tokens_details":\{[^}]*\}/g,'');
    if(mode==='no-request-id')source=source.replaceAll('"ephemeral_5m_input_tokens":3,"ephemeral_1h_input_tokens":4','"ephemeral_5m_input_tokens":7');
    if(mode==='no-request-id-missing-ttl')source=source.replaceAll(',"ephemeral_1h_input_tokens":4','');
    if(mode==='partial'||mode==='wait'||mode==='partial-no-request-id') {
      const textAt=source.indexOf('你好'),first=source.indexOf('\r\n\r\n',Math.max(textAt,0))+4;res.write(source.slice(0,first));entered?.(seen.at(-1));
      if(mode==='wait'){await new Promise(r=>release=r);if(!res.destroyed)res.end(source.slice(first));}
      else res.end();return;
    }
    res.end(source);
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  const address='http://127.0.0.1:'+upstream.address().port+'/v1';
  try {
    for(let i=0;i<2;i++) {
      const endpoint=i?'anthropic-messages':'openai-chat';
      const provider={...f.providers[i],configVersion:2,endpointTypes:i?['openai-chat',endpoint]:[endpoint],settings:{schemaVersion:1,baseUrl:address,authentication:i?'api-key':'bearer',timeoutMs:5000,retries:1,parameters:{maxOutputTokens:128}}};
      await f.mutate({action:'save-provider',provider});f.providers[i]=provider;
      const model={...f.models[i],...(i?{id:randomUUID()}:{}),model:{...f.models[i].model,configVersion:2,endpointType:endpoint,...(i?{modelId:'anthropic-fixture'}:{})},settings:{...f.models[i].settings,capabilities:{streaming:'supported',tools:'supported',usage:'supported',cache:'supported',source:'user-declared'}}};
      await f.mutate({action:'save-model',model});f.models[i]=model;
      await f.mutate({action:'publish-price',id:randomUUID(),model:model.model,effectiveFrom:new Date().toISOString(),source:'T055 isolated protocol price; not supplier billing',rules:gatewayRules()});
    }
    await migrateLedger(db.pool);await migrateGateway(db.pool);await migrateBudget(db.pool);
    const ledger=new LedgerService(db.pool), gateway=new GatewayService(db.pool,masterKey), runner=new GatewayRunner(db.pool,gateway,ledger);
    for(const p of f.providers)await gateway.saveSecret(p.id,credential,f.principal,randomUUID());
    const user=await f.accounts.acceptVerifiedLogin({provider:'github',subject:'gateway-user',displayName:'网关隔离验收'}),principal=await f.accounts.authenticate(user.accessToken);
    await ledger.adjust({schemaVersion:1,idempotencyKey:randomUUID(),userId:user.account.userId,currency:'USD',action:'credit',amount:'10',evidence:'网关隔离验收入账'},f.principal,randomUUID());
    return {db,f,user,principal,ledger,gateway,runner,seen,masterKey,credential,address,
      setMode(value){mode=value;retry=0;},waitForRequest(predicate=()=>true){return new Promise(r=>entered=request=>{if(predicate(request))r(request);});},release(){release?.();},
      body(index=0,input){return {schemaVersion:1,model:f.models[index].model,currency:'USD',budgetId:randomUUID(),budgetLimit:'5',maximum:'1',logicalRequestId:randomUUID(),input:input??(index?{schemaVersion:1,messages:[{role:'user',content:[{type:'text',text:'隔离验收输入'}]}],tools:[],toolChoice:{type:'none'}}:{schemaVersion:1,messages:[{role:'user',content:'隔离验收输入'}],tools:[],toolChoice:'none'})};},
      async close(){release?.();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));await db.close();}
    };
  } catch(error) {upstream.closeAllConnections();await new Promise(r=>upstream.close(r));await db.close();throw error;}
}
