import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve('.'),base='artifacts/evidence/current/gateway-current-budget-migration/2026-10-26T14-04-55.943Z',channelPath=base+'/channel-0.json',channel=JSON.parse(await readFile(channelPath,'utf8')),rows=[],sources=[channelPath];
for(const call of channel.calls){
 const id=call.gatewayCall.attempts[0].upstream_id,lookup='artifacts/evidence/release-scope/2026-10-26/supplier-usage-'+id+'.json',log=JSON.parse(await readFile(lookup,'utf8'));sources.push(lookup);
 assert.equal(log.result,'found');assert.equal(log.requestId,id);assert.equal(log.modelId,call.receipt.usage.model.modelId);assert.equal(log.modelInvocations,0);assert.equal(log.ledgerWrites,0);
 const at=name=>log.counters.find(counter=>counter.path===name)?.value,raw=call.receipt.usage.rawUsage;
 assert.equal(at('prompt_tokens'),raw.input_tokens);assert.equal(at('completion_tokens'),raw.output_tokens);assert.equal(at('other.cache_tokens'),raw.input_tokens_details.cached_tokens);
 assert.equal(call.settlement.status,'settled');assert.equal(call.settlement.charged,call.receipt.quote.total.amount);assert.equal(call.receipt.price.id,call.platformSettlement.priceId);
 rows.push({logicalRequestId:call.logicalRequestId,upstreamRequestId:id,model:log.modelId,input:raw.input_tokens,output:raw.output_tokens,cacheRead:raw.input_tokens_details.cached_tokens,exactRawFieldComparison:true,platformPrice:call.platformSettlement,providerCashCost:'not_verified',unknownPreviousAttempts:'unchanged'});
}
const files=await Promise.all(sources.map(async path=>({path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')})));
const out=resolve(root,'artifacts/evidence/current/gateway-supplier-field-comparison');await mkdir(out,{recursive:true});const result={recordedAt:new Date().toISOString(),result:'passed',scope:'exact completed request IDs and available raw usage fields only',modelInvocations:0,ledgerWrites:0,rows,files,limitations:['Provider log lacks other counters and authoritative cash invoice; absent values remain unknown.','Does not resolve or release historical unknown attempts.','Existing isolated platform-published price, not supplier cash pricing.'],releaseReady:false};await writeFile(resolve(out,'comparison.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify({result:result.result,rows:rows.length,out:relative(root,out)}));
