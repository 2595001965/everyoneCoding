import { array,object,text,enumeration,literal,optional,providerUrlSchema,priceRulesSchema,ledgerReceiptSchema,entitySchemas } from '../packages/contracts/dist/index.js';
import { quoteSchema } from '../packages/pricing/dist/protocol.js';
import { calculateQuote } from '../packages/pricing/dist/index.js';

// Prices are published by the isolated platform before admission (PRD 4.16.2).
// They are not a claim that the supplier invoice or cash cost matches them.
// This module contains no credentials and does not execute the returned tools.
export const gatewayVerificationConfigSchema=array(object({
  endpointType:enumeration(['openai-chat','openai-responses','anthropic-messages']),
  baseUrl:providerUrlSchema,modelId:text(1,200),
  keyEnvironment:text(1,100,/^[A-Z][A-Z0-9_]*$/),
  authentication:enumeration(['bearer','api-key']),streamingToolsDeclared:literal(true),
  price:object({verified:literal(true),basis:optional(literal('platform-published')),source:text(3,2000),rules:priceRulesSchema})
}),2);

export function parseGatewayVerificationConfig(input) {
  const config=gatewayVerificationConfigSchema.parse(input);
  if(config.length!==2||new Set(config.map(c=>c.endpointType)).size!==2)throw new Error('Configure two distinct adapter channels explicitly');
  for(const c of config)if(c.price.rules.currency!=='USD'||c.price.rules.input.status!=='priced'||c.price.rules.output.status!=='priced')throw new Error('Verified USD platform input/output prices are required before requesting credentials or invoking a model');
  return config;
}

// Acceptance-only, read-only Heju catalog check. Listing is necessary for this
// configured probe, not proof of streaming/tool support or a complete catalog.
export async function gatewayVerificationModelAvailability(channel,secret,fetcher=fetch) {
  if(!/^https:\/\/www\.hejuapi\.com\/v1\/?$/.test(channel.baseUrl))return {status:'not_checked',code:'OUTSIDE_HEJU_SCOPE'};
  if(typeof secret!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(secret))throw new Error('INVALID_CREDENTIAL');
  let response;
  try {
    response=await fetcher('https://www.hejuapi.com/v1/models',{method:'GET',headers:{authorization:'Bearer '+secret,accept:'application/json'},redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(!response.ok||!response.body){await response.body?.cancel();return {status:'unavailable',code:'MODEL_CATALOG_HTTP_ERROR',httpStatus:response.status};}
    const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let text='',bytes=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2*1024*1024){await reader.cancel();return {status:'unavailable',code:'MODEL_CATALOG_LIMIT'};}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const payload=JSON.parse(text);
    if(!payload||!Array.isArray(payload.data)||payload.data.length>10000||payload.data.some(row=>!row||typeof row.id!=='string'))return {status:'unavailable',code:'INVALID_MODEL_CATALOG'};
    const listed=payload.data.some(row=>row.id===channel.modelId);
    return {status:listed?'listed':'not_listed',code:listed?'MODEL_LISTED':'MODEL_NOT_LISTED',httpStatus:response.status};
  }catch{return {status:'unavailable',code:'MODEL_CATALOG_UNAVAILABLE'};}
}

// A targeted probe never replaces the two-channel acceptance. Validate its
// selection before prompting for credentials or starting any network runtime.
export function parseGatewayVerificationOptions(args) {
  const options={stdinKey:false,strict:false},seen=new Set();
  for(let i=0;i<args.length;i++) {
    const arg=args[i];
    if(!['--config','--endpoint','--stdin-key','--strict'].includes(arg)||seen.has(arg))throw new Error('Unknown or duplicate verification option');
    seen.add(arg);
    if(arg==='--stdin-key')options.stdinKey=true;
    else if(arg==='--strict')options.strict=true;
    else {
      const value=args[++i];
      if(!value||value.startsWith('--'))throw new Error('Verification option requires a value');
      if(arg==='--endpoint'&&!['openai-chat','openai-responses','anthropic-messages'].includes(value))throw new Error('Unknown verification endpoint');
      options[arg==='--config'?'config':'endpoint']=value;
    }
  }
  return options;
}

export function verifyGatewayPlatformSettlement(result,rawReceipt,expected) {
  const receipt=ledgerReceiptSchema.parse(rawReceipt),quote=quoteSchema.parse(receipt.quote),usage=receipt.usage;
  const sameModel=value=>value&&['providerId','modelId','endpointType','configVersion'].every(key=>value[key]===expected.model[key]);
  if(result.outcome.state!=='completed'||result.settlement.status!=='settled'||receipt.status!=='settled'||quote.total.status!=='calculated'
    ||!usage?.upstreamRequestId||usage.usageInfo?.origin!=='live'||usage.usageInfo.state!=='completed'
    ||usage.attemptId!==result.attemptId||quote.attemptId!==result.attemptId
    ||usage.logicalRequestId!==expected.logicalRequestId||quote.logicalRequestId!==expected.logicalRequestId
    ||quote.upstreamRequestId!==usage.upstreamRequestId||quote.usageHash!==receipt.usageHash
    ||!sameModel(usage.model)||!sameModel(quote.model)||!sameModel(receipt.price.model)
    ||receipt.price.id!==expected.priceId||expected.acceptedPrice?.id!==expected.priceId
    ||expected.acceptedPrice.version!==receipt.price.version||quote.source?.kind!=='server'
    ||quote.source.price.id!==expected.priceId||quote.source.price.version!==receipt.price.version
    ||quote.total.currency!==receipt.price.rules.currency||quote.total.amount!==result.settlement.charged)
    throw new Error('Actual completion, live usage, pinned platform price or precise settlement failed');
  return {basis:'platform-published',priceId:receipt.price.id,priceVersion:receipt.price.version,amount:quote.total.amount,currency:quote.total.currency,supplierInvoiceVerified:false};
}

// Only the read-only metering recovery of the SAME completed call is polled.
// A delayed supplier log must never cause another model invocation.
export async function recoverGatewayVerificationSettlement(result,channel,reconcile,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  const observations=[];
  if(channel.endpointType!=='openai-chat'||!/^https:\/\/www\.hejuapi\.com\/v1\/?$/.test(channel.baseUrl)||result.outcome.state!=='completed'||result.settlement.status!=='reconciling')return {result,observations};
  let recovered=result;
  for(const delay of [750,1500]) {
    await wait(delay);
    const call=await reconcile(result.attemptId);
    if(call.attemptId!==result.attemptId||call.logicalRequestId!==result.logicalRequestId||!['providerId','modelId','endpointType','configVersion'].every(key=>call.model?.[key]===result.model[key]))throw new Error('Reconciliation returned a different call');
    observations.push({attemptId:call.attemptId,status:call.settlement.status});
    if(call.settlement.status==='settled') {
      const charged=call.settlement.charged;
      if(typeof charged!=='string'||!/^\d+(?:\.\d{1,12})?$/.test(charged))throw new Error('Invalid settled amount');
      recovered={...result,settlement:{status:'settled',charged:charged.includes('.')?charged.replace(/0+$/,'').replace(/\.$/,''):charged}};
      break;
    }
  }
  return {result:recovered,observations};
}

// Read-only diagnosis of the usage already persisted by the real gateway.
// A known subtotal is never a total or authority to settle/release funds.
export function gatewayVerificationBillingDiagnostics(result,rawReceipt,rawUsage,logicalRequestId) {
  if(result?.outcome?.state!=='completed')return {schemaVersion:1,stage:'upstream',code:'UPSTREAM_NOT_COMPLETED',outcomeState:['unknown','failed','cancelled','incomplete'].includes(result?.outcome?.state)?result.outcome.state:'unknown'};
  try {
    const receipt=ledgerReceiptSchema.parse(rawReceipt),usage=entitySchemas.usage.parse(rawUsage??receipt.usage);
    if(result.outcome.state!=='completed'||usage.usageInfo?.origin!=='live'||usage.usageInfo.state!=='completed'||usage.usageInfo.totalInput.status!=='actual'||usage.usageInfo.totalOutput.status!=='actual'
      ||usage.attemptId!==result.attemptId||usage.logicalRequestId!==logicalRequestId)throw new Error('No complete same-request live usage');
    const quote=calculateQuote(usage,{kind:'server',price:receipt.price,capturedAt:usage.timestamp,evidence:'Read-only diagnostic from the pinned server price and persisted live usage; not a settlement'});
    const raw=usage.rawUsage??{},missingFields=[],chat=usage.model.endpointType==='openai-chat';
    const absent=(value,path)=>{if(value===undefined||value===null)missingFields.push(path);};
    if(usage.model.endpointType==='anthropic-messages') {
      for(const key of ['input_tokens','output_tokens','cache_read_input_tokens','cache_creation_input_tokens'])absent(raw[key],key);
      if(quote.lines.some(line=>line.category==='cache-write-5m'&&line.money.status==='unknown'))absent(raw.cache_creation?.ephemeral_5m_input_tokens,'cache_creation.ephemeral_5m_input_tokens');
      if(quote.lines.some(line=>line.category==='cache-write-1h'&&line.money.status==='unknown'))absent(raw.cache_creation?.ephemeral_1h_input_tokens,'cache_creation.ephemeral_1h_input_tokens');
    } else if (!usage.supplierUsage) {
      const prefix=chat?'prompt_tokens_details':'input_tokens_details';
      absent(raw[prefix]?.cached_tokens,prefix+'.cached_tokens');absent(raw[prefix]?.cache_write_tokens,prefix+'.cache_write_tokens');
    }
    const categories=new Set(['input','output','cache-read','cache-write','cache-write-5m','cache-write-1h']);
    const unknownCategories=[...new Set(quote.lines.filter(line=>line.money.status==='unknown').map(line=>categories.has(line.category)?line.category:'other'))];
    return {schemaVersion:1,stage:'billing',code:quote.total.status==='unknown'?(missingFields.length?'MISSING_BILLING_BREAKDOWN':'INCOMPLETE_PRICE_OR_USAGE'):result.settlement.status==='settled'?'SETTLED':'SETTLEMENT_NOT_FINAL',missingFields,unknownCategories,
      totalInputTokens:usage.usageInfo.totalInput.value,totalOutputTokens:usage.usageInfo.totalOutput.value,knownSubtotal:{amount:quote.knownSubtotal,currency:receipt.price.rules.currency},exactTotalAvailable:quote.total.status==='calculated',settlementStatus:result.settlement.status};
  } catch {return {schemaVersion:1,stage:'billing',code:'BILLING_DIAGNOSTIC_UNAVAILABLE'};}
}

export function gatewayVerificationInput(endpoint,expected='EveryoneCode') {
  const parameters={type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false};
  const prompt=`Call echo with value ${JSON.stringify(expected)}. Include the execution receipt from its actual result in your final answer.`;
  return endpoint==='anthropic-messages'
    ? {schemaVersion:1,messages:[{role:'user',content:[{type:'text',text:prompt}]}],tools:[{name:'echo',description:'Returns the supplied string and an execution receipt',input_schema:parameters}],toolChoice:{type:'tool',name:'echo'}}
    : {schemaVersion:1,messages:[{role:'user',content:prompt}],tools:[{name:'echo',description:'Returns the supplied string and an execution receipt',parameters}],toolChoice:'required'};
}

export function gatewayVerificationFollowup(endpoint,input,first,expected='EveryoneCode',toolResult=expected) {
  if(first.state!=='completed'||first.tools.length!==1||first.tools[0].name!=='echo')throw new Error('Expected one completed controlled echo tool');
  const tool=first.tools[0],value=endpoint==='anthropic-messages'?tool.input:JSON.parse(tool.arguments);
  if(!value||value.value!==expected||Object.keys(value).length!==1)throw new Error('Unexpected tool arguments');
  return endpoint==='anthropic-messages'
    ? {...input,toolChoice:{type:'none'},messages:[...input.messages,{role:'assistant',content:first.content},{role:'user',content:[{type:'tool_result',tool_use_id:tool.id,content:toolResult}]}]}
    : {...input,toolChoice:'none',...(endpoint==='openai-responses'?{responseContext:first.responseContext}:{}),messages:[...input.messages,{role:'assistant',content:first.text,toolCalls:first.tools},{role:'tool',callId:tool.id,content:toolResult}]};
}

export async function readGatewayCredential(name,input=process.stdin,output=process.stdout) {
  if(!input.isTTY||typeof input.setRawMode!=='function')throw new Error('Hidden credential input requires an interactive local terminal');
  output.write(`请输入 ${name}（隐藏输入，Enter 提交，Ctrl+C 取消；仅本次进程使用）：\n`);
  const wasRaw=Boolean(input.isRaw);input.setRawMode(true);input.setEncoding('utf8');input.resume();
  return new Promise((accept,reject)=>{
    let value='';
    const finish=()=>{input.off('data',handler);input.off('end',ended);input.pause();input.setRawMode(wasRaw);};
    const ended=()=>{finish();value='';reject(new Error('Credential input ended'));};
    const handler=chunk=>{
      for(const char of chunk) {
        if(char==='\u0003'){finish();value='';reject(new Error('Credential input cancelled'));return;}
        if(char==='\r'||char==='\n'){finish();if(!/^[\x21-\x7e]{1,4096}$/.test(value)){value='';reject(new Error('Invalid credential format'));return;}accept(value);value='';return;}
        if(char==='\b'||char==='\u007f')value=value.slice(0,-1);
        else if(value.length<4097)value+=char;
      }
    };
    input.on('end',ended);input.on('data',handler);
  });
}
