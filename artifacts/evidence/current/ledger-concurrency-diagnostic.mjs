import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startTestDatabase } from '../../../tests/fixtures/platform-database.mjs';
import { seedCatalog, rules } from '../../../tests/fixtures/catalog.mjs';
import { usage } from '../../../tests/fixtures/pricing.mjs';
import { migrateLedger } from '../../../apps/platform-api/dist/modules/ledger/migration.js';
import { LedgerService } from '../../../apps/platform-api/dist/modules/ledger/service.js';
import { createServer } from '../../../apps/platform-api/dist/server.js';
import { ledgerViewSchema } from '../../../packages/contracts/dist/index.js';

test('T054 native PostgreSQL balances, immutable ledger and idempotent settlement', {timeout:180000}, async t=>{
  const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR||'artifacts/evidence/current/ledger'); await mkdir(evidence,{recursive:true});
  const db=await startTestDatabase(),checks=[]; let api,f,service,user,principal,address,closed=false;
  const check=async(name,run)=>t.test(name,async()=>{try{await run();checks.push({name,result:'passed'});}catch(e){checks.push({name,result:'failed'});throw e;}});
  const credit=(value='10',key=randomUUID(),more={})=>service.adjust({schemaVersion:1,idempotencyKey:key,userId:user.account.userId,currency:'USD',action:'credit',amount:value,evidence:'隔离验收人工入账凭证',...more},f.principal,randomUUID());
  const reserve=(maximum='1',more={})=>({schemaVersion:1,userId:user.account.userId,currency:'USD',attemptId:randomUUID(),logicalRequestId:randomUUID(),budgetId:randomUUID(),budgetLimit:'10',maximum,model:f.models[0].model,startedAt:new Date().toISOString(),...more});
  const row=(r,raw={prompt_tokens:100000,completion_tokens:0,prompt_tokens_details:{cached_tokens:0,cache_write_tokens:0},completion_tokens_details:{reasoning_tokens:0}},upstream)=>({...usage(r.model,raw,{identityId:randomUUID(),projectId:null},r.startedAt),attemptId:r.attemptId,logicalRequestId:r.logicalRequestId,upstreamRequestId:upstream||'upstream-'+r.attemptId});
  const view=()=>service.read(user.account.userId,'USD',principal);
  const request=async(path,body,token=user.accessToken)=>{const response=await fetch(address+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};};
  try{
    await check('verified prerequisites; concurrent migrations are idempotent, future/tampered histories and partial SQL rejected',async()=>{
      f=await seedCatalog(db); await Promise.all([migrateLedger(db.pool),migrateLedger(db.pool)]);service=new LedgerService(db.pool);
      user=await f.accounts.acceptVerifiedLogin({provider:'github',subject:'ledger-user',displayName:'账本验收用户'});principal=await f.accounts.authenticate(user.accessToken);
      await db.pool.query("INSERT INTO platform_ledger_migrations VALUES(2,'future')");await assert.rejects(migrateLedger(db.pool));await assert.rejects(view());await db.pool.query('DELETE FROM platform_ledger_migrations WHERE version=2');
      await db.pool.query("UPDATE platform_ledger_migrations SET checksum='corrupt'");await assert.rejects(migrateLedger(db.pool));const {ledgerMigrationHash}=await import('../../../apps/platform-api/dist/modules/ledger/migration.js');await db.pool.query('UPDATE platform_ledger_migrations SET checksum=$1',[ledgerMigrationHash]);
      const isolated=db.createPool({options:'-c search_path=ledger_failed,public'});try{await db.pool.query('CREATE SCHEMA ledger_failed');await isolated.query('CREATE TABLE platform_wallets(preserved text)');await isolated.query("INSERT INTO platform_wallets VALUES('keep')");await assert.rejects(migrateLedger(isolated));assert.equal((await isolated.query('SELECT * FROM platform_wallets')).rows[0].preserved,'keep');}finally{await isolated.end();}
      api=createServer(db.url);address=await api.listen({host:'127.0.0.1',port:0});
    });
    await check('unknown currency balance stays unknown; no public charge/usage API or forged account scope',async()=>{
      assert.equal((await view()).balance.status,'unknown');await assert.rejects(service.reserve(reserve(),randomUUID()),/未知/);
      assert.equal((await request('/v1/ledger?currency=USD&userId='+f.operator.account.userId)).status,403);
      assert.equal((await request('/v1/admin/ledger/adjust',{schemaVersion:1,userId:user.account.userId,currency:'USD',idempotencyKey:randomUUID(),action:'credit',amount:'100',evidence:'forged credit'})).status,403);
      assert.equal((await request('/v1/ledger/settle',{usage:{},amount:'0'})).status,404);
      assert.equal((await request('/v1/ledger?currency=USD&role=operator')).status,400);
    });
    await check('concurrent repeated credits commit once; mismatched key payload rejected with safe HTTP recovery',async()=>{
      const observer=db.createPool({max:1});const trace=[];const poll=setInterval(()=>{void observer.query("SELECT pid,state,wait_event_type,wait_event,query,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()").then(r=>trace.push({at:new Date().toISOString(),active:r.rows})).catch(()=>{});},200);let out;const key=randomUUID();try{out=await Promise.all(Array.from({length:12},()=>credit('10',key)));}finally{clearInterval(poll);await writeFile(resolve(evidence,'concurrency-trace.json'),JSON.stringify(trace,null,2));await observer.end();}assert.equal(new Set(out.map(r=>r.entryId)).size,1);assert.equal(out.filter(r=>!r.replayed).length,1);
      assert.equal((await view()).balance.total,'10');await assert.rejects(credit('11',key),/冲突/);
      const bad=await request('/v1/admin/ledger/adjust',{schemaVersion:1,userId:user.account.userId,currency:'USD',idempotencyKey:key,action:'credit',amount:'11',evidence:'隔离验收人工入账凭证'},f.operator.accessToken);assert.equal(bad.status,409);assert.ok(bad.body.recovery);
      for(const amount of ['-1','1e-7','0.0000000000001',1])await assert.rejects(credit(amount));
      await assert.rejects(credit('0'));assert.equal((await view()).balance.total,'10');
    });
    await check('12 concurrent reservations cannot overspend wallet or shared task budget; repeated attempts reserve once',async()=>{
      const budget=randomUUID(),requests=Array.from({length:12},()=>reserve('1',{budgetId:budget,budgetLimit:'3'}));
      const outcomes=await Promise.allSettled(requests.map(r=>service.reserve(r,randomUUID())));assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,3);assert.equal((await view()).balance.reserved,'3');
      const chosen=requests.find((_,i)=>outcomes[i].status==='fulfilled');await Promise.all(Array.from({length:8},()=>service.reserve(chosen,randomUUID())));assert.equal((await view()).balance.reserved,'3');
      await assert.rejects(service.reserve({...chosen,maximum:'2'},randomUUID()),/冲突/);
      for(let i=0;i<requests.length;i++)if(outcomes[i].status==='fulfilled')await service.release({schemaVersion:1,attemptId:requests[i].attemptId,evidence:'调用未发出，已核对无上游费用'},f.principal,randomUUID());
      const walletOutcomes=await Promise.allSettled(Array.from({length:12},()=>service.reserve(reserve('2'),randomUUID())));assert.equal(walletOutcomes.filter(r=>r.status==='fulfilled').length,5);assert.equal((await view()).balance.available,'0');
      for(const a of (await view()).attempts.filter(a=>a.status==='reserved'))await service.release({schemaVersion:1,attemptId:a.attemptId,evidence:'并发验收结束，调用未发出'},f.principal,randomUUID());
    });
    await check('cancellation/unknown outcome retains funds; recovery after service restart bills once using pinned original price',async()=>{
      const r=reserve();await service.reserve(r,randomUUID());await service.markUnknown(r.attemptId,randomUUID(),'客户端断线，上游执行结果未知');assert.equal((await view()).balance.reserved,'1');
      await f.mutate({action:'publish-price',id:randomUUID(),model:r.model,effectiveFrom:new Date(Date.now()+60000).toISOString(),source:'未来验收价格',rules:rules('99')});
      const u=row(r);const restarted=new LedgerService(db.pool);const outcomes=await Promise.all(Array.from({length:12},()=>restarted.settle(u,randomUUID())));assert.equal(outcomes.filter(r=>!r.replayed).length,1);assert.equal(outcomes[0].charged,'0.1000001');
      const v=await view();assert.equal(v.balance.total,'9.8999999');assert.equal(v.balance.reserved,'0');assert.equal(v.reconciliation.status,'consistent');
      const receipt=await service.receipt(r.attemptId,principal);assert.equal(receipt.price.id,f.priceA);assert.equal(receipt.quote.total.amount,'0.1000001');assert.equal(receipt.quote.usageHash,receipt.usageHash);
      await assert.rejects(service.settle({...u,rawUsage:{...u.rawUsage,prompt_tokens:1}},randomUUID()),/不同用量/);
      assert.equal((await view()).entries.filter(e=>e.kind==='settle').length,1);
    });
    await check('duplicate real upstream request across attempts cannot double-charge; logical retries remain distinct',async()=>{
      const logical=randomUUID(),a=reserve('1',{logicalRequestId:logical}),b=reserve('1',{logicalRequestId:logical});await service.reserve(a,randomUUID());await service.reserve(b,randomUUID());
      const upstream='one-upstream-'+randomUUID();await service.settle(row(a,undefined,upstream),randomUUID());await assert.rejects(service.settle(row(b,undefined,upstream),randomUUID()),/已存在/);
      assert.equal((await view()).attempts.find(x=>x.attemptId===b.attemptId).status,'reserved');await service.settle(row(b),randomUUID());
      assert.equal((await view()).attempts.filter(x=>x.logicalRequestId===logical&&x.status==='settled').length,2);
    });
    await check('missing usage, currency/identity mismatch and cost above cap never become free or negative balance',async()=>{
      const r=reserve();await service.reserve(r,randomUUID());const incomplete=row(r,{});assert.equal((await service.settle(incomplete,randomUUID())).status,'reconciling');assert.equal((await view()).attempts.find(x=>x.attemptId===r.attemptId).charged,null);
      const count=(await view()).entries.length;await service.settle(incomplete,randomUUID());assert.equal((await view()).entries.length,count);assert.equal((await view()).attempts.find(x=>x.attemptId===r.attemptId).upstreamRequestId,incomplete.upstreamRequestId);await assert.rejects(db.pool.query('DELETE FROM platform_ledger_observations'));
      await assert.rejects(service.settle({...row(r),logicalRequestId:randomUUID()},randomUUID()),/不匹配/);await service.settle(row(r),randomUUID());
      const tiny=reserve('0.000000000001');await service.reserve(tiny,randomUUID());const pending=await service.settle(row(tiny),randomUUID());assert.equal(pending.status,'reconciling');
      await assert.rejects(service.release({schemaVersion:1,attemptId:tiny.attemptId,evidence:'不能抹掉已发生费用'},f.principal,randomUUID()),/费用凭证/);
      const receipt=await service.receipt(tiny.attemptId,principal);assert.equal(receipt.quote.total.status,'calculated');assert.equal((await view()).reconciliation.status,'consistent');
      await assert.rejects(service.reserve(reserve('1',{currency:'EUR'}),randomUUID()));
    });
    await check('immutable ledger/receipt/price pin, compensating audited adjustments, insufficient debit and demotion checks',async()=>{
      const settled=(await view()).attempts.find(a=>a.status==='settled');
      await assert.rejects(db.pool.query('DELETE FROM platform_ledger_entries'));await assert.rejects(db.pool.query("UPDATE platform_ledger_receipts SET usage='{}'"));await assert.rejects(db.pool.query("UPDATE platform_ledger_attempts SET price='{}' WHERE id=$1",[settled.attemptId]));
      await credit('0.000000000001',randomUUID(),{action:'adjust-credit'});const before=(await view()).balance.total;await credit('0.000000000001',randomUUID(),{action:'adjust-debit'});assert.notEqual((await view()).balance.total,before);
      await assert.rejects(credit('1000',randomUUID(),{action:'adjust-debit'}),/不足/);
      await db.pool.query("UPDATE platform_users SET role='user' WHERE id=$1",[f.operator.account.userId]);await assert.rejects(credit(),/FORBIDDEN/);await assert.rejects(service.receipt(settled.attemptId,f.principal),/FORBIDDEN/);await db.pool.query("UPDATE platform_users SET role='operator' WHERE id=$1",[f.operator.account.userId]);
      const audit=await db.pool.query("SELECT * FROM platform_audit WHERE action LIKE 'ledger.%'");assert.ok(audit.rowCount>0);assert.ok(!JSON.stringify(audit.rows).includes(f.operator.accessToken));
    });
    await check('full reconciliation detects projection corruption and blocks further writes',async()=>{
      const original=(await view()).balance.total;await db.pool.query('UPDATE platform_wallets SET balance=balance+1 WHERE user_id=$1 AND currency=\'USD\'',[user.account.userId]);assert.equal((await view()).reconciliation.status,'mismatch');await assert.rejects(credit(),/不一致/);await db.pool.query('UPDATE platform_wallets SET balance=$2 WHERE user_id=$1 AND currency=\'USD\'',[user.account.userId,original]);assert.equal((await view()).reconciliation.status,'consistent');
    });
    await check('pagination retains all history; own receipts require authorization and database outage is safe',async()=>{
      for(let i=0;i<52;i++){await credit('0.000000000001');await credit('0.000000000001',randomUUID(),{action:'adjust-debit'});}
      const v=ledgerViewSchema.parse((await request('/v1/ledger?currency=USD')).body);assert.equal(v.entries.length,100);assert.ok(v.nextEntry);const next=await request('/v1/ledger?currency=USD&beforeEntry='+v.nextEntry);assert.ok(next.body.entries.length>0);assert.ok(!next.body.entries.some(e=>v.entries.some(old=>old.id===e.id)));
      const own=v.attempts.find(a=>a.status==='settled');assert.equal((await request('/v1/ledger/receipts/'+own.attemptId)).status,200);const other=await f.accounts.acceptVerifiedLogin({provider:'github',subject:'other-ledger-user',displayName:'其他账本身份'});assert.equal((await request('/v1/ledger/receipts/'+own.attemptId,undefined,other.accessToken)).status,403);
      const unavailable=createServer();try{const r=await unavailable.inject({url:'/v1/ledger?currency=USD',headers:{authorization:'Bearer '+user.accessToken}});assert.equal(r.statusCode,503);assert.ok(!r.body.includes(user.accessToken));}finally{await unavailable.close();}
      await writeFile(resolve(evidence,'final-ledger-view.json'),JSON.stringify(v,null,2));
    });
    await check('stopped real PostgreSQL returns safe unavailable response with no secrets',async()=>{await db.close();closed=true;const unavailable=await request('/v1/ledger?currency=USD');assert.equal(unavailable.status,503);assert.ok(!JSON.stringify(unavailable.body).includes(user.accessToken));assert.ok(!JSON.stringify(unavailable.body).includes(db.url));});
  }finally{await api?.close();if(!closed)await db.close();await writeFile(resolve(evidence,'ledger-tests.json'),JSON.stringify({recordedAt:new Date().toISOString(),database:db.version,checks,nativeProcesses:db.log,inputs:'Isolated server-adapter login proofs, published test prices and trusted upstream usage fixtures; no real payment/provider claim',externalResult:'incomplete',releaseReady:false},null,2)+'\n');}
});
