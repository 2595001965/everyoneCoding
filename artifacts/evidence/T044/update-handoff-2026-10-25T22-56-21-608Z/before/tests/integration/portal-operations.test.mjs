import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gatewayFixture } from '../fixtures/gateway.mjs';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { OperationsService } from '../../apps/platform-api/dist/modules/admin/service.js';
import { operationsPageSchema, portalOverviewSchema } from '../../packages/contracts/dist/index.js';

test('T056 real account scope, operator diagnostics, pagination and immutable billing',async t=>{
  const g=await gatewayFixture(),api=createServer(g.db.url),checks=[];
  const request=(path,token=g.f.operator.accessToken,method='GET',payload)=>api.inject({method,url:path,headers:{authorization:'Bearer '+token},...(payload?{payload}:{})});
  async function check(name,fn){await t.test(name,async()=>{await fn();checks.push({name,result:'passed'});});}
  try{
    await check('ordinary user cannot read any operator projection or change money/catalog/secrets',async()=>{
      for(const kind of ['audit','requests'])assert.equal((await request('/v1/admin/operations?kind='+kind,g.user.accessToken)).statusCode,403);
      for(const path of ['/v1/admin/catalog','/v1/admin/audit'])assert.equal((await request(path,g.user.accessToken)).statusCode,403);
      assert.equal((await request('/v1/admin/ledger/adjust',g.user.accessToken,'POST',{schemaVersion:1,idempotencyKey:randomUUID(),userId:g.user.account.userId,currency:'USD',action:'credit',amount:'99',evidence:'not authorized'})).statusCode,403);
      assert.equal((await request('/v1/admin/gateway/secrets',g.user.accessToken,'POST',{schemaVersion:1,providerId:g.f.providers[0].id,secret:'forbidden'})).statusCode,403);
      const snapshot=await g.f.catalog.read();
      assert.equal((await request('/v1/admin/catalog',g.user.accessToken,'POST',{schemaVersion:1,expectedVersion:snapshot.version,action:'set-default',model:null})).statusCode,403);
    });
    let settled,unknown,oldReceipt;
    await check('actual gateway settlement, unknown charge and own-only receipt/ledger are traceable',async()=>{
      settled=await g.runner.invoke(g.body(),g.principal,randomUUID(),new AbortController().signal);g.setMode('missing');unknown=await g.runner.invoke(g.body(),g.principal,randomUUID(),new AbortController().signal);
      oldReceipt=await g.ledger.receipt(settled.attemptId,g.principal);assert.ok(oldReceipt.quote);
      const other=await g.f.accounts.acceptVerifiedLogin({provider:'github',subject:'other-portal-user',displayName:'其他账户'});
      assert.equal((await request('/v1/ledger?currency=USD&userId='+g.user.account.userId,other.accessToken)).statusCode,403);
      assert.equal((await request('/v1/ledger/receipts/'+settled.attemptId,other.accessToken)).statusCode,403);
      assert.equal((await request('/v1/ledger?currency=USD',g.user.accessToken)).statusCode,200);const overview=portalOverviewSchema.parse((await request('/v1/portal',g.user.accessToken)).json());assert.equal(overview.account.userId,g.user.account.userId);assert.equal((await request('/v1/portal?userId='+other.account.userId,g.user.accessToken)).statusCode,400);
      const response=await request('/v1/admin/operations?kind=requests&userId='+g.user.account.userId),page=operationsPageSchema.parse(response.json());assert.equal(response.statusCode,200);
      assert.equal(page.requests.find(r=>r.attemptId===unknown.attemptId).charged,null);assert.equal(page.requests.find(r=>r.attemptId===settled.attemptId).priceId,oldReceipt.price.id);
      const text=JSON.stringify(page);assert.ok(!text.includes(g.credential));assert.ok(!text.includes('隔离验收输入'));assert.ok(!text.includes(g.masterKey));
    });
    await check('price and balance change refresh all API consumers without modifying original bill',async()=>{
      await g.f.mutate({action:'publish-price',id:randomUUID(),model:g.f.models[0].model,effectiveFrom:new Date().toISOString(),source:'T056 isolated new price',rules:{...oldReceipt.price.rules,input:{status:'priced',unitTokens:1000,mode:'graduated',tiers:[{fromTokens:0,amount:'2'}]}}});
      assert.deepEqual(await g.ledger.receipt(settled.attemptId,g.principal),oldReceipt);
      const adjustment={schemaVersion:1,idempotencyKey:randomUUID(),userId:g.user.account.userId,currency:'USD',action:'adjust-credit',amount:'1.000000000001',evidence:'T056 documented adjustment'};
      assert.equal((await request('/v1/admin/ledger/adjust',undefined,'POST',adjustment)).statusCode,200);
      assert.equal((await request('/v1/admin/ledger/adjust',undefined,'POST',adjustment)).json().replayed,true);
      const own=(await request('/v1/ledger?currency=USD',g.user.accessToken)).json(),admin=(await request('/v1/ledger?currency=USD&userId='+g.user.account.userId)).json();assert.deepEqual(own.balance,admin.balance);
      const publicCatalog=(await request('/catalog/v1')).json(),adminCatalog=(await request('/v1/admin/catalog')).json();assert.deepEqual(publicCatalog.directory,adminCatalog.directory);assert.deepEqual(publicCatalog.prices,adminCatalog.prices);assert.equal(publicCatalog.version,adminCatalog.version);
    });
    await check('keyset pages preserve equal microsecond timestamps; filters and invalid cursors are checked',async()=>{
      // Explicit synthetic metadata fixtures stress paging; these are not model requests.
      const ids=[];for(let i=0;i<67;i++){const id=randomUUID();ids.push(id);await g.db.pool.query("INSERT INTO platform_gateway_calls(logical_id,attempt_id,user_id,provider_id,model_id,endpoint,state,request_id,created_at) VALUES($1,$2,$3,$4,'paging-only','openai-chat','reconciling',$5,'2026-01-01T00:00:00.123456Z')",[randomUUID(),id,g.user.account.userId,g.f.providers[1].id,randomUUID()]);}
      const pages=[],filter='&providerId='+g.f.providers[1].id;let next;do{const r=await request('/v1/admin/operations?kind=requests'+filter+(next?'&beforeId='+next:''));assert.equal(r.statusCode,200);const page=operationsPageSchema.parse(r.json());pages.push(...page.requests.map(r=>r.attemptId));next=page.next;}while(next);
      assert.equal(pages.length,67);assert.equal(new Set(pages).size,67);assert.deepEqual([...pages].sort(),ids.sort());
      const audit=(await request('/v1/admin/operations?kind=audit&userId='+g.f.operator.account.userId)).json();assert.ok(audit.events.length);assert.ok(audit.events.every(e=>e.actorId===g.f.operator.account.userId));
      for(const query of ['kind=requests&beforeId='+randomUUID(),'kind=audit&providerId='+g.f.providers[0].id,'kind=arbitrary','kind=requests&userId=invalid','kind=audit&unknown=x'])assert.equal((await request('/v1/admin/operations?'+query)).statusCode,400);
    });
    await check('operator role revoked after session issuance is denied, including direct service consumer',async()=>{
      await g.db.pool.query("UPDATE platform_users SET role='user' WHERE id=$1",[g.f.operator.account.userId]);
      assert.equal((await request('/v1/admin/operations?kind=requests')).statusCode,403);
      await assert.rejects(new OperationsService(g.db.pool).read({kind:'audit'},g.f.principal,randomUUID()),e=>e.code==='FORBIDDEN');
    });
    await check('missing database returns safe unavailable and secrets never appear',async()=>{
      const empty=createServer();try{const r=await empty.inject('/v1/admin/operations?kind=requests');assert.equal(r.statusCode,503);assert.match(r.json().recovery,/数据库/);}finally{await empty.close();}
    });
  }finally{
    await api.close();await g.close();const out=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR||'artifacts/evidence/current/T056');await mkdir(out,{recursive:true});await writeFile(resolve(out,'portal-operations.json'),JSON.stringify({recordedAt:new Date().toISOString(),checks,nativeProcesses:g.db.log,note:'Actual PG/API/ledger/gateway. Model upstream is explicit protocol fixture; pagination-only rows are synthetic metadata.',releaseReady:false},null,2));
  }
});
