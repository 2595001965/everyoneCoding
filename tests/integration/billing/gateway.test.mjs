import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gatewayFixture,gatewayRules } from '../../fixtures/gateway.mjs';
import { input as openInput } from '../../fixtures/openai-sse.mjs';
import { input as anthropicInput } from '../../fixtures/anthropic-sse.mjs';
import { migrateGateway, gatewayMigration2Hash, gatewayMigration3Hash } from '../../../apps/platform-api/dist/modules/gateway/migration.js';
import { GatewayRunner } from '../../../apps/platform-api/dist/modules/gateway/invoke.js';
import { createServer } from '../../../apps/platform-api/dist/server.js';
import { readSSE } from '../../../packages/providers/dist/openai/sse.js';
import { GatewayClient } from '../../../packages/providers/dist/gateway/index.js';
import { verifyGatewayPlatformSettlement } from '../../../tooling/gateway-verification-input.mjs';
import { hejuLogFixture } from '../../fixtures/heju-log.mjs';
test('T055 real PostgreSQL/HTTP gateway admission, stream, recovery and billing', {timeout:180000},async t=>{
  const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR||'artifacts/evidence/current/gateway');await mkdir(evidence,{recursive:true});
  const g=await gatewayFixture(),checks=[];let api,address;
  const check=(name,run)=>t.test(name,async()=>{try{await run();checks.push({name,result:'passed'});}catch(e){checks.push({name,result:'failed',reason:String(e)});throw e;}});
  const call=(body=g.body(),events=[],signal=new AbortController().signal)=>g.runner.invoke(body,g.principal,randomUUID(),signal,async e=>events.push(e));
  const query=(path,body,token=g.user.accessToken)=>fetch(address+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  try {
    await check('migrations preserve v1; concurrent v2, unknown/tampered checksums reject; server secrets encrypted and unreadable to users',async()=>{
      await Promise.all([migrateGateway(g.db.pool),migrateGateway(g.db.pool)]);
      const row=(await g.db.pool.query('SELECT secret FROM platform_gateway_secrets LIMIT 1')).rows[0];assert.ok(row.secret.startsWith('enc:v1:'));assert.ok(!row.secret.includes(g.credential));
      await g.db.pool.query("UPDATE platform_gateway_migrations SET checksum='corrupt' WHERE version=2");await assert.rejects(migrateGateway(g.db.pool));await g.db.pool.query('UPDATE platform_gateway_migrations SET checksum=$1 WHERE version=2',[gatewayMigration2Hash]);
      await g.db.pool.query("UPDATE platform_gateway_migrations SET checksum='corrupt' WHERE version=3");await assert.rejects(migrateGateway(g.db.pool));await g.db.pool.query('UPDATE platform_gateway_migrations SET checksum=$1 WHERE version=3',[gatewayMigration3Hash]);
      api=createServer(g.db.url);address=await api.listen({host:'127.0.0.1',port:0});
      assert.equal((await query('/v1/admin/gateway/secrets',{schemaVersion:1,providerId:g.f.providers[0].id,secret:'forged'})).status,403);
      assert.equal((await query('/v1/admin/gateway/secrets')).status,404);
    });
    await check('both adapters transfer tools/results and settle exact observed usage; price pin and full raw receipt trace',async()=>{
      for(const i of [0,1]) {
        const input=i?anthropicInput():openInput(),body=g.body(i,input),events=[];const first=await call(body,events);assert.equal(first.outcome.state,'completed');assert.equal(first.outcome.tools.length,2);assert.equal(first.settlement.status,'settled');assert.equal(first.settlement.charged,i?'0.032':'0.02');
        assert.ok(g.seen.at(-1).authenticated);assert.equal(events[0].kind,'accepted');assert.ok(events.some(e=>e.kind==='text'));assert.ok(events.some(e=>e.kind==='usage'));assert.ok(!JSON.stringify(events).includes(g.credential));
        const toolHistory=i?[...input.messages,{role:'assistant',content:first.outcome.content},{role:'user',content:first.outcome.tools.map(tool=>({type:'tool_result',tool_use_id:tool.id,content:'真实受控测试工具结果'}))}]:[...input.messages,{role:'assistant',content:first.outcome.text,toolCalls:first.outcome.tools},...first.outcome.tools.map(tool=>({role:'tool',callId:tool.id,content:'真实受控测试工具结果'}))];
        const second=await call(g.body(i,{...input,messages:toolHistory,toolChoice:i?{type:'none'}:'none'}));assert.equal(second.outcome.state,'completed');assert.equal(second.outcome.tools.length,0);assert.equal(second.settlement.status,'settled');
        const receipt=await g.ledger.receipt(first.attemptId,g.principal);assert.equal(receipt.usage.logicalRequestId,body.logicalRequestId);assert.equal(receipt.quote.total.amount,first.settlement.charged);assert.ok(receipt.usage.rawUsage);
        assert.equal(receipt.usage.upstreamReference.kind,'http-request');
        const expected={logicalRequestId:body.logicalRequestId,model:body.model,priceId:receipt.price.id,acceptedPrice:events[0].payload.price};
        const proof=verifyGatewayPlatformSettlement(first,receipt,expected);assert.equal(proof.basis,'platform-published');assert.equal(proof.amount,i?'0.032':'0.02');assert.equal(proof.supplierInvoiceVerified,false);
        // The verifier consumes actual API/DB receipts and rejects mixed price,
        // request, live-usage and charge evidence even if each says settled.
        const mixed=structuredClone(receipt);mixed.quote.source.price.id=randomUUID();assert.throws(()=>verifyGatewayPlatformSettlement(first,mixed,expected));
        assert.throws(()=>verifyGatewayPlatformSettlement({...first,settlement:{...first.settlement,charged:'0'}},receipt,expected));
        assert.throws(()=>verifyGatewayPlatformSettlement(first,receipt,{...expected,logicalRequestId:randomUUID()}));
        assert.throws(()=>verifyGatewayPlatformSettlement(first,receipt,{...expected,acceptedPrice:{...expected.acceptedPrice,version:expected.acceptedPrice.version+1}}));
        const estimate=structuredClone(receipt);estimate.quote.total.status='estimated';assert.throws(()=>verifyGatewayPlatformSettlement(first,estimate,expected));
        const imported=structuredClone(receipt);imported.usage.usageInfo.origin='historical';assert.throws(()=>verifyGatewayPlatformSettlement(first,imported,expected));
      }
    });
    await check('12 simultaneous same logical ID produce one upstream request and one reservation; different input replay refused',async()=>{
      const body=g.body(),before=g.seen.length,out=await Promise.allSettled(Array.from({length:12},()=>call(body)));assert.equal(out.filter(r=>r.status==='fulfilled').length,1);assert.equal(g.seen.length,before+1);
      await assert.rejects(call({...body,input:{...body.input,messages:[{role:'user',content:'changed'}]}}),/禁止重放/);
      assert.equal((await g.db.pool.query('SELECT 1 FROM platform_gateway_calls WHERE logical_id=$1',[body.logicalRequestId])).rowCount,1);
    });
    await check('persistent delivery survives failed settlement/restart; repeated reconciliation never repeats model or charge',async()=>{
      const body=g.body(),ledger=g.ledger,broken=Object.create(ledger);broken.settle=async()=>{throw new Error('injected settlement outage');};
      const runner=new GatewayRunner(g.db.pool,g.gateway,broken);await assert.rejects(runner.invoke(body,g.principal,randomUUID(),new AbortController().signal),/结算中断/);
      const original=await g.gateway.calls(g.principal,undefined,body.logicalRequestId);assert.equal(original.state,'reconciling');const before=g.seen.length;
      const restart=new GatewayRunner(g.db.pool,g.gateway,g.ledger);const results=await Promise.all(Array.from({length:12},()=>restart.reconcile({schemaVersion:1,attemptId:original.attemptId},g.principal,randomUUID())));
      assert.ok(results.every(r=>r.settlement.status==='settled'));assert.equal(g.seen.length,before);assert.equal((await g.db.pool.query("SELECT 1 FROM platform_ledger_entries WHERE attempt_id=$1 AND kind='settle'",[original.attemptId])).rowCount,1);
      await assert.rejects(g.db.pool.query('DELETE FROM platform_gateway_usage'));
    });
    await check('partial EOF/missing usage/cancel/timeout retain unknown cost and never blind retry; explicit 429 safe retry has distinct HTTP IDs',async()=>{
      const normalSettings=g.f.providers[0].settings,originalFetch=globalThis.fetch;
      const configure=async settings=>{const previous=g.f.providers[0],provider={...previous,configVersion:previous.configVersion+1,settings};await g.f.mutate({action:'save-provider',provider});g.f.providers[0]=provider;g.f.models[0]={...g.f.models[0],model:{...g.f.models[0].model,configVersion:provider.configVersion}};};
      try{
        for(const mode of ['partial','missing']){g.setMode(mode);const before=g.seen.length,value=await call();assert.equal(value.settlement.status,'reconciling');assert.equal(g.seen.length,before+1);assert.equal(value.outcome.tools.length,0);const v=await g.ledger.receipt(value.attemptId,g.principal);assert.equal(v.quote,null);}
        g.setMode('wait');const entered=g.waitForRequest(),controller=new AbortController(),pending=call(g.body(),[],controller.signal);await entered;controller.abort();const cancelled=await pending;g.release();assert.equal(cancelled.outcome.state,'cancelled');assert.equal(cancelled.settlement.status,'reconciling');
        // A deliberately queued transport expires before HTTP ingress. This is
        // distinct from an in-flight request and must never be called success,
        // settled for free or retried. The fixture does not send it afterwards.
        await configure({...normalSettings,timeoutMs:100});g.setMode('timeout');let queued=0;
        globalThis.fetch=(url,options)=>{if(String(url).startsWith(g.address+'/')){queued++;return new Promise((_,reject)=>{const abort=()=>reject(new DOMException('Explicit queued-transport deadline','AbortError'));if(options.signal.aborted)abort();else options.signal.addEventListener('abort',abort,{once:true});});}return originalFetch(url,options);};
        const beforeQueued=g.seen.length,queuedEvents=[],notSent=await call(g.body(),queuedEvents);assert.equal(queued,1);assert.equal(g.seen.length,beforeQueued);assert.equal(notSent.outcome.state,'unknown');assert.equal(notSent.settlement.status,'reconciling');assert.deepEqual(notSent.outcome.tools,[]);assert.ok(queuedEvents.some(e=>e.kind==='error'&&e.payload.category==='timeout'));const queuedLog=await g.gateway.calls(g.principal,notSent.attemptId);assert.equal(queuedLog.attempts.length,1);assert.equal(queuedLog.attempts[0].state,'unknown');assert.equal(queuedLog.attempts[0].http_status,null);assert.equal((await g.ledger.receipt(notSent.attemptId,g.principal)).quote,null);
        globalThis.fetch=originalFetch;
        // Use the fixture's normal configured deadline, and require actual
        // same-attempt ingress before this separate real HTTP timeout proof.
        await configure(normalSettings);g.setMode('timeout');let httpAttemptId;const arrived=g.waitForRequest(request=>request.httpAttemptId===httpAttemptId),before=g.seen.length,events=[],body=g.body(),inFlight=g.runner.invoke(body,g.principal,randomUUID(),new AbortController().signal,async event=>{events.push(event);if(event.kind==='attempt'&&event.payload.state==='sending')httpAttemptId=event.payload.id;});
        const actual=await Promise.race([arrived,inFlight.then(()=>{throw Error('Deadline ended before same-ID HTTP ingress; no in-flight timeout proof');})]);assert.equal(actual.httpAttemptId,httpAttemptId);const timeout=await inFlight;assert.equal(timeout.outcome.state,'unknown');assert.equal(timeout.settlement.status,'reconciling');assert.equal(g.seen.length,before+1);assert.ok(events.some(e=>e.kind==='error'&&e.payload.category==='timeout'));const timeoutLog=await g.gateway.calls(g.principal,timeout.attemptId);assert.equal(timeoutLog.logicalRequestId,body.logicalRequestId);assert.equal(timeoutLog.attempts.length,1);assert.equal(timeoutLog.attempts[0].id,httpAttemptId);assert.equal(timeoutLog.attempts[0].state,'unknown');assert.equal((await g.ledger.receipt(timeout.attemptId,g.principal)).quote,null);
        g.setMode('retry');const beforeRetry=g.seen.length,retried=await call();assert.equal(retried.outcome.state,'completed');const log=await g.gateway.calls(g.principal,retried.attemptId);assert.equal(log.attempts.length,2);assert.notEqual(log.attempts[0].id,log.attempts[1].id);assert.equal(log.attempts.filter(a=>a.state==='rejected'&&a.http_status===429).length,1);assert.equal(log.attempts.filter(a=>a.state==='completed'&&a.http_status===200).length,1);assert.equal(g.seen.length,beforeRetry+2);
      }finally{globalThis.fetch=originalFetch;g.release();if(g.f.providers[0].settings!==normalSettings)await configure(normalSettings);g.setMode('valid');}
    });
    await check('stale config/disabled channel/capabilities/insufficient balance forbidden before sending; fallback requires explicit full target',async()=>{
      const before=g.seen.length;await assert.rejects(call({...g.body(),model:{...g.f.models[0].model,configVersion:1}}),/配置已变化/);
      await assert.rejects(call({...g.body(),maximum:'999'}),/不足/);assert.equal(g.seen.length,before);
      const p={...g.f.providers[0],enabled:false,configVersion:g.f.providers[0].configVersion+1};await g.f.mutate({action:'save-provider',provider:p});g.f.providers[0]=p;g.f.models[0]={...g.f.models[0],model:{...g.f.models[0].model,configVersion:p.configVersion}};
      await assert.rejects(call(),/不可用/);assert.equal(g.seen.length,before);
      const value=await call({...g.body(1),model:g.f.models[0].model,fallbackModel:g.f.models[1].model});assert.equal(value.fallback,true);assert.deepEqual(value.model,g.f.models[1].model);assert.equal(g.seen.at(-1).path,'/v1/messages');
      const m={...g.f.models[1],settings:{...g.f.models[1].settings,requestsPerMinute:{status:'declared',value:1}}};await g.f.mutate({action:'save-model',model:m});await assert.rejects(call(g.body(1)),e=>e.code==='RATE_LIMITED');
      m.settings.requestsPerMinute={status:'declared',value:60};m.settings.budget={status:'declared',amount:'0.01',currency:'USD',period:'request'};await g.f.mutate({action:'save-model',model:m});await assert.rejects(call(g.body(1)),/运营预算/);
      m.settings.budget={status:'unknown',reason:'isolated task budget only'};await g.f.mutate({action:'save-model',model:m});
    });
    await check('actual HTTP SSE arrives before upstream completion; abort does not race body completion; session isolation and no project payload',async()=>{
      // HTTP server uses encrypted credentials from its environment; no renderer upstream key.
      process.env.PLATFORM_GATEWAY_KEY=g.masterKey;await api.close();api=createServer(g.db.url);address=await api.listen({host:'127.0.0.1',port:0});
      g.setMode('wait');const entered=g.waitForRequest(),body=g.body(1),controller=new AbortController();const response=await query('/v1/gateway/invoke',body);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/event-stream/);
      const iterator=readSSE(response.body)[Symbol.asyncIterator](),first=JSON.parse((await iterator.next()).value.data);assert.equal(first.kind,'accepted');
      await entered;const call=await g.gateway.calls(g.principal,undefined,body.logicalRequestId);assert.ok(['reserved','streaming'].includes(call.state));g.release();let final;
      for await(const frame of { [Symbol.asyncIterator]:()=>iterator }){const event=JSON.parse(frame.data);if(event.kind==='result')final=event.payload;}assert.equal(final.outcome.state,'completed');
      const own=await query('/v1/gateway/calls?logicalRequestId='+body.logicalRequestId);assert.equal(own.status,200);assert.equal((await own.json()).settlement.status,'settled');
      assert.equal((await query('/v1/gateway/calls?logicalRequestId='+body.logicalRequestId+'&extra=1')).status,400);
      const other=await g.f.accounts.acceptVerifiedLogin({provider:'github',subject:'other-gateway',displayName:'other'});assert.equal((await query('/v1/gateway/calls/'+call.attemptId,undefined,other.accessToken)).status,403);
      assert.equal((await query('/v1/gateway/invoke',g.body(1),'invalid')).status,401);assert.equal((await query('/v1/gateway/reconcile',{schemaVersion:1,attemptId:call.attemptId,usage:{}})).status,400);
      g.setMode('valid');const client=new GatewayClient();await client.execute(address,g.user.accessToken,{action:'gateway-start',body:g.body(1)});for(let n=0;client.view().busy&&n<100;n++)await new Promise(r=>setTimeout(r,20));assert.equal(client.view().result.settlement.status,'settled');assert.ok(!JSON.stringify(client.view()).includes(g.credential));client.close();controller.abort();
    });
    await check('completed supplier response IDs settle without fake HTTP IDs; full observed TTL totals price exactly, incomplete TTL and partial output stay unknown',async()=>{
      const rules=gatewayRules();rules.cacheWrite={status:'unknown',reason:'Use actual TTL quantities'};rules.billing={schemaVersion:1,rounding:{decimalPlaces:12,mode:'half-up'},cacheWriteTtl:{fiveMinutes:gatewayRules().cacheWrite,oneHour:{...gatewayRules().cacheWrite,tiers:[{fromTokens:0,amount:'2'}]}},extras:[]};
      await g.f.mutate({action:'publish-price',id:randomUUID(),model:g.f.models[1].model,effectiveFrom:new Date().toISOString(),source:'T055 explicit TTL protocol fixture price; not supplier billing',rules});
      g.setMode('no-request-id');const first=await call(g.body(1,anthropicInput()));
      assert.equal(first.outcome.state,'completed');assert.equal(first.settlement.status,'settled');assert.equal(first.settlement.charged,'0.032');assert.equal(first.upstreamReference.kind,'response');
      const receipt=await g.ledger.receipt(first.attemptId,g.principal),saved=await g.gateway.calls(g.principal,first.attemptId);
      assert.equal(receipt.usage.upstreamRequestId,receipt.usage.upstreamReference.id);assert.equal(receipt.usage.upstreamReference.kind,'response');assert.equal(saved.attempts.at(-1).upstream_id,null);assert.equal(saved.attempts.at(-1).response_id,receipt.usage.upstreamReference.id);
      assert.equal('ephemeral_1h_input_tokens' in receipt.usage.rawUsage.cache_creation,false);assert.equal(receipt.quote.lines.find(l=>l.category==='cache-write-5m-all-created-tokens').quantity,7);
      const before=g.seen.length;await Promise.all(Array.from({length:12},()=>g.runner.reconcile({schemaVersion:1,attemptId:first.attemptId},g.principal,randomUUID())));assert.equal(g.seen.length,before);
      const entries=(await g.db.pool.query("SELECT count(*)::int AS count FROM platform_ledger_entries WHERE attempt_id=$1 AND kind='settle'",[first.attemptId])).rows[0];assert.equal(entries.count,1);
      g.setMode('no-request-id-missing-ttl');const missing=await call(g.body(1));assert.equal(missing.outcome.state,'completed');assert.equal(missing.settlement.status,'reconciling');const unpriced=await g.gateway.calls(g.principal,missing.attemptId);assert.ok(unpriced.usage.rawUsage);assert.equal(unpriced.usage.rawUsage.cache_creation.ephemeral_5m_input_tokens,3);assert.equal('ephemeral_1h_input_tokens' in unpriced.usage.rawUsage.cache_creation,false);
      g.setMode('partial-no-request-id');const partial=await call(g.body(1));assert.equal(partial.outcome.state,'unknown');assert.equal(partial.upstreamReference,null);assert.equal(partial.settlement.status,'reconciling');
    });
    await check('Responses gateway preserves tool results and reasoning context; actual observed usage settles with its exact price',async()=>{
      g.setMode('no-request-id');
      const provider={...g.f.providers[0],enabled:true,configVersion:g.f.providers[0].configVersion+1,endpointTypes:['openai-chat','openai-responses']};await g.f.mutate({action:'save-provider',provider});
      const model={...g.f.models[0],model:{...g.f.models[0].model,endpointType:'openai-responses',configVersion:provider.configVersion}};
      await g.f.mutate({action:'save-model',model});await g.f.mutate({action:'publish-price',id:randomUUID(),model:model.model,effectiveFrom:new Date().toISOString(),source:'T055 isolated Responses price; not supplier billing',rules:gatewayRules()});
      const body={...g.body(0,openInput()),model:model.model},events=[],first=await call(body,events);
      assert.equal(first.outcome.state,'completed',JSON.stringify({outcome:first.outcome,errors:events.filter(e=>e.kind==='error')}));assert.equal(first.settlement.status,'settled');assert.equal(first.settlement.charged,'0.02');assert.equal(first.outcome.tools.length,2);assert.ok(events.some(e=>e.kind==='text'));
      assert.equal(g.seen.at(-1).path,'/v1/responses');assert.equal(g.seen.at(-1).input.store,false);
      const context=[{id:'isolated-reasoning',type:'reasoning',encrypted_content:'synthetic-opaque-context'}];
      const followup={...body,logicalRequestId:randomUUID(),input:{...body.input,toolChoice:'none',responseContext:context,messages:[...body.input.messages,{role:'assistant',content:first.outcome.text,toolCalls:first.outcome.tools},...first.outcome.tools.map(tool=>({role:'tool',callId:tool.id,content:'受控 Responses 工具结果'}))]}};
      const second=await call(followup);assert.equal(second.outcome.state,'completed');assert.equal(second.outcome.tools.length,0);assert.equal(second.settlement.charged,'0.02');
      const sent=g.seen.at(-1).input.input;assert.deepEqual(sent[1],context[0]);assert.deepEqual(sent.filter(item=>item.type==='function_call_output'),first.outcome.tools.map(tool=>({type:'function_call_output',call_id:tool.id,output:'受控 Responses 工具结果'})));
      const receipt=await g.ledger.receipt(first.attemptId,g.principal);assert.equal(receipt.usage.model.endpointType,'openai-responses');assert.equal(receipt.usage.rawUsage.input_tokens,12);assert.equal(receipt.quote.total.amount,'0.02');
    });
    await check('Heju exact log fallback recovers unknown cost once, preserves stream and freezes concurrent evidence',async()=>{
      const h=await hejuLogFixture(g);
      try {
        g.setMode('heju-missing-cache');h.setMode('unavailable');
        const first=await call(g.body(0));assert.equal(first.outcome.state,'completed');assert.equal(first.settlement.status,'reconciling');
        assert.ok(first.upstreamReference.id.startsWith('req-'));assert.notEqual(first.upstreamReference.id,'different-upstream-id');
        const original=(await g.db.pool.query('SELECT usage,usage_hash FROM platform_gateway_usage WHERE call_id=$1',[first.attemptId])).rows[0];
        assert.equal(original.usage.rawUsage.prompt_tokens_details,undefined);assert.equal(original.usage.normalized.input.status,'unknown');assert.equal(h.seen.modelRequests,1);assert.equal(h.seen.logRequests,1);
        h.setMode('available');
        const recovered=await Promise.all(Array.from({length:12},()=>g.runner.reconcile({schemaVersion:1,attemptId:first.attemptId},g.principal,randomUUID())));
        assert.ok(recovered.every(r=>r.settlement.status==='settled'));assert.ok(recovered.every(r=>/^0\.000004840*$/.test(r.settlement.charged)),JSON.stringify(recovered.map(r=>r.settlement)));
        assert.equal(h.seen.modelRequests,1);
        const receipt=await g.ledger.receipt(first.attemptId,g.principal);assert.equal(receipt.usage.supplierUsage.cacheReadTokens,4);assert.equal(receipt.usage.supplierUsage.cacheWriteTokens,0);assert.equal(receipt.usage.supplierUsage.omittedWriteFields.length,4);assert.equal(receipt.usage.rawUsage.prompt_tokens_details,undefined);
        assert.equal(receipt.quote.total.status,'calculated');assert.equal(receipt.quote.total.amount,'0.00000484');
        assert.deepEqual((await g.db.pool.query('SELECT usage,usage_hash FROM platform_gateway_usage WHERE call_id=$1',[first.attemptId])).rows[0],original);
        const before=h.seen.logRequests;await g.runner.reconcile({schemaVersion:1,attemptId:first.attemptId},g.principal,randomUUID());assert.equal(h.seen.logRequests,before);
        assert.equal((await g.db.pool.query("SELECT 1 FROM platform_ledger_entries WHERE attempt_id=$1 AND kind='settle'",[first.attemptId])).rowCount,1);
        await assert.rejects(g.db.pool.query('DELETE FROM platform_gateway_supplier_usage'));
      } finally {await h.close();}
    });
  }finally{await api?.close();await g.close();delete process.env.PLATFORM_GATEWAY_KEY;await writeFile(resolve(evidence,'gateway-tests.json'),JSON.stringify({recordedAt:new Date().toISOString(),checks,database:g.db.version,nativeProcesses:g.db.log,inputs:'Explicit protocol fixtures; real PostgreSQL, HTTP, adapters and accounting. External supplier acceptance is separate.',externalResult:'incomplete',releaseReady:false},null,2)+'\n');}
});
