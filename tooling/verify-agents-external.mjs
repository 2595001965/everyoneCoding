import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { root } from './process.mjs';
import { verifyRealAgents, agentScenarios } from './agents-external-core.mjs';
const out=resolve(process.env.EVERYONECODE_EVIDENCE_DIR??process.env.EVERYONECODE_TEST_EVIDENCE_DIR??resolve(root,'artifacts/evidence/T050/real',new Date().toISOString().replace(/[:.]/g,'-')));
const rel=relative(resolve(root,'artifacts/evidence'),out);if(isAbsolute(rel)||rel==='..'||rel.startsWith('../')||rel.startsWith('..\\'))throw Error('Agent evidence must remain under artifacts/evidence');await mkdir(out,{recursive:true});
const prefix='EVERYONECODE_OPENAI_CHAT',credential=process.env[prefix+'_KEY']??process.env[prefix+'_API_KEY'],missing=['BASE_URL','MODEL'].filter(key=>!process.env[prefix+'_'+key]);if(!credential)missing.push('KEY');
if(missing.length){await writeFile(resolve(out,'agents-real.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:'not_run',missing:missing.map(key=>prefix+'_'+key),results:agentScenarios.map(name=>({name,result:'not_run',mock:false,evidence:[]})),publication:'not_run'},null,2),{flag:'wx'});console.log('agents.real: not_run; configure approved model through private environment');process.exitCode=2;}
else{
 const config={baseUrl:process.env[prefix+'_BASE_URL'],modelId:process.env[prefix+'_MODEL'],apiKey:credential,maxOutputTokens:4096,timeoutMs:120000,tokenBudget:400000};
 const result=await verifyRealAgents(config,out);console.log(JSON.stringify({result:result.result,evidence:out,scenarios:result.results.map(({name,result})=>({name,result}))}));process.exitCode=result.result==='passed'?0:result.result==='not_run'?2:1;
}
