import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { seedCatalog } from '../fixtures/catalog.mjs';
import { usage, rules } from '../fixtures/pricing.mjs';
import { createServer } from '../../apps/platform-api/dist/server.js';
const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR||'artifacts/evidence/current/pricing-integration');await mkdir(evidence,{recursive:true});
test('real PostgreSQL pricing extension, authenticated preview, immutable published versions and operator isolation',async()=>{
  const db=await startTestDatabase();let api;const checks=[];
  try{
    const f=await seedCatalog(db);let state=await f.catalog.read();const model=f.models[0].model;
    state=await f.catalog.mutate({schemaVersion:1,action:'publish-price',expectedVersion:state.version,id:randomUUID(),model,effectiveFrom:new Date().toISOString(),source:'T053 explicit manual price rules, not an external bill',rules:rules()},f.principal,randomUUID());
    api=createServer(db.url);const address=await api.listen({host:'127.0.0.1',port:0});
    const request=async(path,body,token=f.operator.accessToken)=>{const response=await fetch(address+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
    const raw={prompt_tokens:1000000,prompt_tokens_details:{cached_tokens:0,cache_write_tokens:0},completion_tokens:200000,completion_tokens_details:{reasoning_tokens:0}},row=usage(model,raw),body={schemaVersion:1,usage:row};
    let response=await request('/v1/pricing/quote',body);assert.equal(response.status,200,JSON.stringify(response.body));assert.equal(response.body.purpose,'preview');assert.equal(response.body.quote.settlement,'unsettled');assert.equal(response.body.quote.total.amount,'6');const original=JSON.stringify(response.body.quote.source);checks.push({name:'exact-HTTP-preview-6-USD-never-settled',result:'passed'});
    assert.equal((await request('/v1/pricing/quote',body,'invalid')).status,401);assert.equal((await request('/v1/pricing/quote',{...body,settled:true})).status,400);
    const user=await f.accounts.acceptVerifiedLogin({provider:'github',subject:'pricing-basic-user',displayName:'定价普通用户'}),origin={model,vendor:'anthropic',upstreamModelId:'unsupported-version',confirmedAt:new Date().toISOString(),evidence:'unconfirmed test'};
    assert.equal((await request('/v1/admin/pricing/sync',{schemaVersion:1,origin},user.accessToken)).status,403);const unsupported=await request('/v1/admin/pricing/sync',{schemaVersion:1,origin});assert.equal(unsupported.status,503);checks.push({name:'operator-only-sync-authenticated-preview-strict-input',result:'passed'});
    await assert.rejects(db.pool.query('UPDATE platform_catalog_prices SET payload=payload WHERE id=$1',[response.body.quote.source.price.id]));
    state=await f.catalog.read();await f.catalog.mutate({schemaVersion:1,action:'publish-price',expectedVersion:state.version,id:randomUUID(),model,effectiveFrom:new Date().toISOString(),source:'future independent price',rules:{...rules(),currency:'CNY'}},f.principal,randomUUID());
    response=await request('/v1/pricing/quote',body);assert.equal(JSON.stringify(response.body.quote.source.price),JSON.stringify(JSON.parse(original).price));assert.equal(response.body.quote.total.currency,'USD');checks.push({name:'new-price-does-not-reprice-earlier-request-and-extension-persists-in-PostgreSQL',result:'passed'});
  }finally{await api?.close();await db.close();await writeFile(resolve(evidence,'pricing-integration.json'),JSON.stringify({recordedAt:new Date().toISOString(),checks,database:db.version,nativeProcesses:db.log,releaseReady:false},null,2)+'\n');}
});
