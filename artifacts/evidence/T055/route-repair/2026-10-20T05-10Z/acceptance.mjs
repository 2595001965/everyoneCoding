import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const directory=dirname(fileURLToPath(import.meta.url)),root=resolve(directory,'../../../../..');
const read=path=>JSON.parse(readFileSync(resolve(root,path),'utf8'));
const hash=path=>createHash('sha256').update(readFileSync(resolve(root,path))).digest('hex');
const {verifyGatewayPlatformSettlement}=await import(pathToFileURL(resolve(root,'tooling/gateway-verification-input.mjs')));
const {calculateQuote}=await import(pathToFileURL(resolve(root,'packages/pricing/dist/index.js')));
// Revalidate independent real runs. Never rewrite either CLI result, import
// diagnostic counters as billing, or make another HTTP/model/ledger request.
const selected=[
  {endpoint:'openai-responses',directory:'artifacts/evidence/T055/external/2026-10-20T05-22-51.399Z',channel:'channel-0.json',charges:['0.009264','0.009558']},
  {endpoint:'anthropic-messages',directory:'artifacts/evidence/T055/external/2026-10-19T12-58-38.125Z',channel:'channel-1.json',charges:['0.00055795','0.0005337']}
];
const channels=[];
for(const selectedChannel of selected){
  const result=read(`${selectedChannel.directory}/gateway-external.json`);
  assert.equal(result.results.find(item=>item.endpoint===selectedChannel.endpoint).result,'passed');
  const channel=read(`${selectedChannel.directory}/${selectedChannel.channel}`);
  assert.equal(channel.endpoint,selectedChannel.endpoint);assert.equal(channel.calls.length,2);
  const calls=channel.calls.map((call,index)=>{
    const {receipt}=call,accepted=call.events.find(event=>event.kind==='accepted').metadata;
    assert.equal(accepted.fallback,false);assert.equal(accepted.retries,0);
    assert.deepEqual(call.outcome.usage.raw,receipt.usage.rawUsage);
    assert.equal(receipt.usage.supplierUsage,undefined); // Both accepted streams supplied required counters directly.
    const verified=verifyGatewayPlatformSettlement({...call,model:receipt.usage.model},receipt,{logicalRequestId:call.logicalRequestId,model:receipt.usage.model,priceId:receipt.price.id,acceptedPrice:accepted.price});
    const recomputed=calculateQuote(receipt.usage,receipt.quote.source);
    assert.equal(recomputed.total.status,'calculated');assert.equal(recomputed.total.amount,selectedChannel.charges[index]);
    assert.equal(verified.amount,selectedChannel.charges[index]);assert.equal(call.settlement.replayed,false);
    assert.ok(Date.parse(receipt.price.publishedAt)<=Date.parse(receipt.usage.usageInfo.startedAt));
    assert.equal(call.gatewayCall.attempts.length,1);assert.equal(call.gatewayCall.attempts[0].http_status,200);
    return {logicalRequestId:call.logicalRequestId,attemptId:call.attemptId,upstreamRequestId:receipt.usage.upstreamRequestId,model:receipt.usage.model,priceId:receipt.price.id,priceVersion:receipt.price.version,totalInput:receipt.usage.usageInfo.totalInput,totalOutput:receipt.usage.usageInfo.totalOutput,charged:verified.amount,currency:verified.currency};
  });
  const [first,second]=channel.calls;assert.equal(first.outcome.tools.length,1);assert.equal(first.outcome.tools[0].name,'echo');assert.equal(second.outcome.tools.length,0);
  const value=selectedChannel.endpoint==='anthropic-messages'?first.outcome.tools[0].input.value:JSON.parse(first.outcome.tools[0].arguments).value;
  assert.match(value,/^EveryoneCode-[0-9a-f-]{36}$/);assert.ok(second.outcome.text.includes(value));assert.match(second.outcome.text,/T055-executed-[0-9a-f-]{36}/);
  assert.notEqual(calls[0].attemptId,calls[1].attemptId);assert.notEqual(calls[0].logicalRequestId,calls[1].logicalRequestId);
  channels.push({endpoint:selectedChannel.endpoint,result:'passed',actualToolResultRoundtrip:true,calls,evidence:['gateway-external.json',selectedChannel.channel,'transport.json'].map(name=>({path:`${selectedChannel.directory}/${name}`,sha256:hash(`${selectedChannel.directory}/${name}`)}))});
}
const acceptance={recordedAt:new Date().toISOString(),task:'T055',scope:'two-independent-real-channel-evidence-aggregation',result:'passed',channels,modelCallsDuringAggregation:0,ledgerWritesDuringAggregation:0,originalCliResultsUnchanged:true,supplierInvoiceVerified:false,priorUnknownRequestsReconciled:false,releaseReady:false,inheritedExternalChecks:'T013/T014 and other prerequisites keep their original statuses; old Luna Chat/Responses failures and unknown holds remain open.'};
writeFileSync(resolve(directory,'acceptance.json'),JSON.stringify(acceptance,null,2)+'\n');
console.log(JSON.stringify({result:'passed',channels:channels.map(c=>({endpoint:c.endpoint,charges:c.calls.map(call=>call.charged)})),newModelCalls:0}));
