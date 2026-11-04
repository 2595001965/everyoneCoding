import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
const key=process.env.EVERYONECODE_OPENAI_RESPONSES_KEY,base=process.env.EVERYONECODE_OPENAI_RESPONSES_BASE_URL,model=process.env.EVERYONECODE_OPENAI_RESPONSES_MODEL;
if(!key||!base||!model)throw Error('Authorized process-only Responses configuration required');
const out=resolve('artifacts/evidence/release-scope/2026-10-26/responses-wire',new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(out,{recursive:true});
const requestId=randomUUID(),request={model,stream:true,store:false,max_output_tokens:256,include:['reasoning.encrypted_content'],input:[{role:'user',content:'Call echo with value "'+requestId+'". No other task.'}],tools:[{type:'function',name:'echo',description:'Returns the supplied value',parameters:{type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false},strict:false}],tool_choice:'required'};
if(process.env.EVERYONECODE_CAPTURE_PHASES==='1'){
  request.input=[{role:'user',content:'先给一句简短进度说明，最终回答仅返回 JSON {"ok":true,"requestId":"'+requestId+'"}。不要调用工具或访问文件。'}];request.tools=[];request.tool_choice='none';request.max_output_tokens=512;
}
let summary={requestId,model,recordedAt:new Date().toISOString(),result:'not_run',toolsExecuted:0};
try{
 const response=await fetch(base+'/responses',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(request),redirect:'error',signal:AbortSignal.timeout(120000)});
 summary={...summary,httpStatus:response.status,upstreamRequestId:response.headers.get('x-oneapi-request-id')??response.headers.get('x-request-id')};
 let bytes=0;const chunks=[];for await(const chunk of response.body){bytes+=chunk.length;if(bytes>2000000)throw Error('Diagnostic response exceeds 2MB');chunks.push(chunk);}
 const raw=Buffer.concat(chunks).toString('utf8').replaceAll(key,'[REDACTED]').split(/\r?\n/).map(line=>{
   if(!line.startsWith('data: '))return line;
   try{const event=JSON.parse(line.slice(6));if(event.type==='codex.response.metadata'&&event.headers){event.headers=Object.fromEntries(Object.keys(event.headers).map(name=>[name,'[REDACTED]']));return 'data: '+JSON.stringify(event);}}catch{/* preserve malformed frames for diagnosis */}
   return line;
 }).join('\n');await writeFile(resolve(out,'stream.sse'),raw);await writeFile(resolve(out,'request.json'),JSON.stringify(request,null,2));
 const eventTypes=[...new Set([...raw.matchAll(/^data:\s*(\{.*\})$/gm)].map(m=>{try{return JSON.parse(m[1]).type;}catch{return 'invalid-json';}}))];
 summary={...summary,result:'captured',bytes,storedBytes:Buffer.byteLength(raw),privateSidebandHeaderValuesRedacted:true,eventTypes};console.log(JSON.stringify({out,...summary}));
}catch(error){summary={...summary,result:'failed',reason:String(error).replaceAll(key,'[REDACTED]')};process.exitCode=1;console.log(JSON.stringify({out,...summary}));}
finally{await writeFile(resolve(out,'capture.json'),JSON.stringify(summary,null,2));}
