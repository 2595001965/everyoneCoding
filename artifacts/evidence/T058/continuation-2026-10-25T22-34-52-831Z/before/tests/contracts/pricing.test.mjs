import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { calculateQuote, chooseSource, sumQuotes, convertMoney, roundAmount } from '../../packages/pricing/dist/index.js';
import { parseOfficialPage } from '../../packages/pricing/dist/official.js';
import { PricingRepository } from '../../packages/pricing/dist/service.js';
import { pricingCommand, pricingRequestSchema } from '../../packages/pricing/dist/protocol.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { rules, rate, usage, source, ref } from '../fixtures/pricing.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/pricing-contracts'); await mkdir(evidence, { recursive: true });
const goldens = [];
test('pricing acceptance: exact disjoint categories, TTL, threshold and rounding goldens', () => {
  const model = ref(); let q = calculateQuote(usage(model), source(model)); assert.equal(q.total.amount, '6'); goldens.push({ name: 'no-cache', quote: q });
  q = calculateQuote(usage(model, { input_tokens: 100000, output_tokens: 10000, cache_read_input_tokens: 200000, cache_creation_input_tokens: 150000, cache_creation: { ephemeral_5m_input_tokens: 100000, ephemeral_1h_input_tokens: 50000 } }), source(model)); assert.equal(q.total.amount, '1.185'); assert.equal(q.lines.filter(l => l.category.startsWith('cache-write')).length, 2); goldens.push({ name: 'mixed-ttl', quote: q });
  let prices = { ...rules(), input: rate('1', 1000000, [{ fromTokens: 0, amount: '1' }, { fromTokens: 200000, amount: '2' }]) };
  q = calculateQuote(usage(model, { input_tokens: 200001, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }), source(model, prices)); assert.equal(q.total.amount, '0.200002'); goldens.push({ name: 'graduated-threshold', quote: q });
  prices = { ...rules(), billing: { ...rules().billing, contextBands: [{ aboveInputTokens: 200000, rates: { input: rate('6'), output: rate('30'), cacheRead: rate('0.6'), cacheWrite: rate('7.5') }, cacheWriteTtl: { fiveMinutes: rate('7.5'), oneHour: rate('12') } }] } };
  for (const [input, expected] of [[200000,'0.6'],[200001,'1.200006']]) { q = calculateQuote(usage(model, { input_tokens: input, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }), source(model, prices)); assert.equal(q.total.amount, expected); goldens.push({ name: 'context-' + input, quote: q }); }
  const third = rate('1', 3); prices = { currency: 'USD', input: third, output: third, cacheRead: third, cacheWrite: rate('0') };
  q = calculateQuote(usage(model, { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 1, cache_creation_input_tokens: 0 }), source(model, prices)); assert.equal(q.total.amount, '1'); goldens.push({ name: 'round-once-thirds', quote: q });
  assert.equal(roundAmount({n:1n,d:200n},2,'half-up'),'0.01'); assert.equal(roundAmount({n:1n,d:200n},2,'floor'),'0'); assert.equal(roundAmount({n:1n,d:200n},2,'ceil'),'0.01');
});
test('reasoning remains inclusive output; exact multiplier, fixed and measured tool fees', () => {
  const model = { ...ref(), endpointType:'openai-responses' }; const prices = { currency:'USD',input:rate('2'),output:rate('10'),cacheRead:rate('0.2'),cacheWrite:rate('2.5'),billing:{schemaVersion:1,rounding:{decimalPlaces:12,mode:'half-up'},tokenMultiplier:'1.1',requestFee:'0.02',extras:[{name:'web_search_requests',unitQuantity:1000,amount:'10'}]}};
  const row=usage(model,{input_tokens:1000000,input_tokens_details:{cached_tokens:200000,cache_write_tokens:100000},output_tokens:100000,output_tokens_details:{reasoning_tokens:50000},server_tool_use:{web_search_requests:1}});
  const q=calculateQuote(row,source(model,prices));assert.equal(q.total.amount,'2.989'); assert.equal(q.lines.find(l=>l.category==='output').quantity,100000); goldens.push({name:'reasoning-and-surcharges',quote:q});
});
test('missing fields and TTL conflicts stay unknown; explicit zero is not missing; unknown extras cannot be free',()=>{
  const model=ref();for(const raw of [{input_tokens:1,output_tokens:1},{input_tokens:1,output_tokens:1,cache_read_input_tokens:0,cache_creation_input_tokens:2},{input_tokens:1,output_tokens:1,cache_read_input_tokens:0,cache_creation_input_tokens:2,cache_creation:{ephemeral_5m_input_tokens:1,ephemeral_1h_input_tokens:0}},{input_tokens:1,output_tokens:1,cache_read_input_tokens:0,cache_creation_input_tokens:0,server_tool_use:{unknown_tool:1}}])assert.equal(calculateQuote(usage(model,raw),source(model)).total.status,'unknown');
  assert.equal(calculateQuote(usage(model),undefined).total.status,'unknown'); assert.equal(calculateQuote(usage(model,{input_tokens:0,output_tokens:0,cache_read_input_tokens:0,cache_creation_input_tokens:0}),source(model)).total.amount,'0');
});
test('server pin wins; same-name channels, unconfirmed origins, stale official, future/config versions never match',()=>{
  const model=ref(),row=usage(model), local=source(model,rules(),'local'), server=source(model), official={...source(model,rules(),'official'),origin:{model,vendor:'anthropic',upstreamModelId:'claude-haiku-4-5',confirmedAt:'2026-10-01T00:00:00Z',evidence:'confirmed'}};
  assert.equal(chooseSource(row,[local],server).kind,'server');assert.equal(chooseSource(row,[official,local]).kind,'local');assert.equal(chooseSource(row,[source({...model,providerId:randomUUID()})]),undefined);assert.equal(chooseSource(row,[{...official,origin:undefined}]),undefined);assert.equal(chooseSource(row,[official]),undefined);
  assert.throws(()=>calculateQuote(row,source({...model,providerId:randomUUID()})));assert.throws(()=>calculateQuote(row,source({...model,configVersion:2},rules(),'local')));assert.equal(calculateQuote(row,source({...model,configVersion:2})).total.amount,'6');assert.equal(chooseSource(row,[source(model,rules(),'local','2099-01-01T00:00:00Z')]),undefined);
  assert.equal(calculateQuote(row,{...server,expiresAt:'2026-10-01T01:00:00Z'}).total.status,'unknown');
});
test('native scoped persistence, CAS, duplicate request, immutable history and corrupt-file retention',async()=>{
  const dir=await mkdtemp(resolve('artifacts/runtime/T053-pricing-')),store=new LocalStore(resolve(dir,'test.sqlite'));try{
    const scope={identityId:store.createIdentity('价格测试身份').ref.stableId,projectId:null},model=ref(),repo=new PricingRepository(resolve(dir,'pricing'));
    const call=(payload,rows=[])=>repo.execute(store,scope,pricingCommand(scope,payload),rows,[model]);let result=await call({action:'pricing-save-local',expectedVersion:0,model,rules:rules(),evidence:'manual prices'});assert.equal(result.ok,true);assert.equal(result.value.version,1);
    const outcomes=await Promise.all([1,2].map(()=>call({action:'pricing-save-local',expectedVersion:1,model,rules:rules(),evidence:'concurrent'})));assert.equal(outcomes.filter(r=>r.ok).length,1);
    const row=usage(model,undefined,scope);result=await call({action:'pricing-read'},[{usage:row},{usage:{...row,attemptId:randomUUID(),ref:{...row.ref,stableId:randomUUID()}}}]);assert.equal(result.ok,true,JSON.stringify(result.error));assert.equal(result.value.quotes.length,1);const original=JSON.stringify(result.value.quotes[0]),version=result.value.version;
    await call({action:'pricing-save-local',expectedVersion:version,model,rules:{...rules(),input:rate('999')},evidence:'new price'});result=await call({action:'pricing-read'},[{usage:row}]);assert.equal(JSON.stringify(result.value.quotes[0]),original);
    const reopened=new PricingRepository(repo.directory);assert.equal(JSON.stringify((await reopened.read(scope)).quotes[0]),original);
    const changed={...row,rawUsage:{...row.rawUsage,input_tokens:20}};result=await call({action:'pricing-read'},[{usage:changed}]);assert.equal(result.value.problems.length,1);assert.equal(JSON.stringify(result.value.quotes[0]),original);
    const wrong=await repo.execute(store,scope,pricingCommand({...scope,identityId:randomUUID()},{action:'pricing-read'}));assert.equal(wrong.ok,false);
    const file=repo.file(scope);await writeFile(file,'broken-json');result=await call({action:'pricing-read'});assert.equal(result.ok,false);assert.equal(await readFile(file,'utf8'),'broken-json');
    assert.throws(()=>pricingRequestSchema.parse({action:'pricing-read',records:[row]}));
  }finally{store.close();}
});
test('multiple currencies remain separated; sourced FX is exact, explicit and stale data rejected',()=>{
  const model=ref(),owner={identityId:randomUUID(),projectId:null},a=calculateQuote(usage(model,undefined,owner),source(model)),b=calculateQuote(usage(model,undefined,owner),source(model,{...rules(),currency:'EUR'}));
  const totals=sumQuotes([a,a,b]);assert.deepEqual(totals.currencies,[{currency:'USD',amount:'6'},{currency:'EUR',amount:'6'}]); const now=new Date().toISOString(),fx={schemaVersion:1,base:'USD',quote:'CNY',rate:'7.123456',asOf:now,fetchedAt:now,source:'explicit FX acceptance sample',version:'1'};
  assert.equal(convertMoney('6',fx).amount,'42.740736');assert.throws(()=>convertMoney('6',{...fx,asOf:'2026-01-01T00:00:00Z'}));assert.throws(()=>convertMoney('6',{...fx,source:''}));
});
test('official row parser uses an exact model and USD/MTok; ambiguity or unknown version is refused',()=>{
  const html='<p>All prices are in USD.</p><table><tr><td>Claude Haiku 4.5</td><td>$1 / MTok</td><td>$5 / MTok</td><td>$1.25 / MTok</td><td>$2 / MTok</td><td>$0.10 / MTok</td></tr></table>';
  assert.equal(parseOfficialPage(html,'claude-haiku-4-5').input.tiers[0].amount,'1');assert.throws(()=>parseOfficialPage(html,'same-name'));assert.throws(()=>parseOfficialPage(html+html,'claude-haiku-4-5'));assert.throws(()=>parseOfficialPage(html.replaceAll('MTok','KTok'),'claude-haiku-4-5'));
  assert.throws(()=>parseOfficialPage(html.replace('Claude Haiku 4.5','Claude Haiku 4.5 Advanced'),'claude-haiku-4-5'));
});
test.after(async()=>{await writeFile(resolve(evidence,'pricing-goldens.json'),JSON.stringify({recordedAt:new Date().toISOString(),goldens},null,2)+'\n');});
