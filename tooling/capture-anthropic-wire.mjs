import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
const key=process.env.EVERYONECODE_ANTHROPIC_KEY,base=process.env.EVERYONECODE_ANTHROPIC_BASE_URL,model=process.env.EVERYONECODE_ANTHROPIC_MODEL;
if(!key||!base||!model)throw Error('Authorized process-only Messages configuration required');
const out=resolve('artifacts/evidence/release-scope/2026-10-26/anthropic-wire',new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(out,{recursive:true});
const requestId=randomUUID(),request={model,stream:true,max_tokens:256,messages:[{role:'user',content:'Call echo with value "'+requestId+'". No other task.'}],tools:[{name:'echo',description:'Returns the supplied value',input_schema:{type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false}}],tool_choice:{type:'tool',name:'echo'}};
let summary={requestId,model,recordedAt:new Date().toISOString(),result:'not_run',toolsExecuted:0};
try{
 const response=await fetch(base+'/messages',{method:'POST',headers:{'x-api-key':key,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify(request),redirect:'error',signal:AbortSignal.timeout(120000)});
 summary={...summary,httpStatus:response.status,upstreamRequestId:response.headers.get('x-oneapi-request-id')??response.headers.get('x-request-id')};
 let bytes=0;const chunks=[];for await(const chunk of response.body){bytes+=chunk.length;if(bytes>2000000)throw Error('Diagnostic response exceeds 2MB');chunks.push(chunk);}
 const raw=Buffer.concat(chunks).toString('utf8').replaceAll(key,'[REDACTED]');await writeFile(resolve(out,'stream.sse'),raw);await writeFile(resolve(out,'request.json'),JSON.stringify(request,null,2));
 const eventTypes=[...new Set([...raw.matchAll(/^data:\s*(\{.*\})$/gm)].map(m=>{try{return JSON.parse(m[1]).type;}catch{return 'invalid-json';}}))];
 summary={...summary,result:'captured',bytes,eventTypes};console.log(JSON.stringify({out,...summary}));
}catch(error){summary={...summary,result:'failed',reason:String(error).replaceAll(key,'[REDACTED]')};process.exitCode=1;console.log(JSON.stringify({out,...summary}));}
finally{await writeFile(resolve(out,'capture.json'),JSON.stringify(summary,null,2));}
