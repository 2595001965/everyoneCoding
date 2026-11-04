// Opt-in real model verification via the existing explicitly configured external-test variables.
// No personal .env, account store or historical credentials are searched.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { sample } from '../tests/fixtures/agent.mjs';
import { adapters, importSkill, skillRuntime, options } from '../tests/fixtures/skills.mjs';
import { agentCommand } from '../packages/agent-runtime/dist/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
const out=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR??'artifacts/evidence/T064/external');await mkdir(out,{recursive:true});
const choices=[['openai-responses','EVERYONECODE_OPENAI_RESPONSES'],['anthropic-messages','EVERYONECODE_ANTHROPIC']];const configured=choices.map(([endpoint,prefix])=>({endpoint,prefix,address:!!process.env[prefix+'_BASE_URL'],model:!!process.env[prefix+'_MODEL'],credential:!!process.env[prefix+'_KEY'],tools:process.env[prefix+'_TOOLS_SUPPORTED']==='1'}));const selected=configured.find(c=>c.address&&c.model&&c.credential&&c.tools),results=[];
if(!selected){for(const a of adapters)results.push({source:a.id,result:'not_run',reason:'缺少已授权真实模型测试的地址、模型、密钥及工具能力声明；本地协议测试不能替代'});}
else {
 const {endpoint,prefix}=selected,credential=process.env[prefix+'_KEY'];let stopped=false;
 for(const adapter of adapters){if(stopped){results.push({source:adapter.id,result:'not_run',reason:'前一次真实调用未通过；保留原结果，不自动切换或重试'});continue;}
  const f=await sample(process.env[prefix+'_BASE_URL'],endpoint);f.dependencies.credential=async()=>credential;
  const provider=f.providers.execute(f.scope,{action:'save-provider',name:'已授权 Skill 外验',expectedVersion:0,source:'direct',endpointTypes:[endpoint],settings:{schemaVersion:1,baseUrl:process.env[prefix+'_BASE_URL'],authentication:endpoint==='anthropic-messages'?'api-key':'bearer',timeoutMs:120000,retries:0,parameters:{maxOutputTokens:1024,...(endpoint==='anthropic-messages'?{anthropicVersion:'2023-06-01'}:{})}}}).providers.at(-1);
  const settings=defaultModelSettings();settings.capabilities={streaming:'supported',tools:'supported',usage:'supported',cache:'unknown',source:'user-declared'};
  const model=f.providers.execute(f.scope,{action:'save-model',name:process.env[prefix+'_MODEL'],modelId:process.env[prefix+'_MODEL'],providerId:provider.ref.stableId,endpointType:endpoint,expectedVersion:0,contextLimit:{status:'unknown',reason:'用户未声明模型上限，使用固定预算'},settings}).models.find(m=>m.model.providerId===provider.ref.stableId).model;
  const x=skillRuntime(f),proof='T064-'+randomUUID();await writeFile(resolve(f.source,'main.ts'),'export const proof = "'+proof+'";\n');const sessionId=randomUUID();
  try{const imported=await importSkill(f,adapter.id);x.center.configure(f.scope,{action:'configure',source:imported.source,alias:imported.entry.alias,enabled:true});const e=x.center.entries(f.scope).find(e=>e.source.stableId===imported.source.stableId);
   const message='Use the explicitly selected skill. Call read_file to read main.ts, then return its exact proof string. Do not guess, run commands, edit files or load other skills.';const snapshot=await x.context.prepare(f.scope,randomUUID(),options(message));const r=await x.runtime.execute(agentCommand(f.scope,{action:'start',sessionId,model,message,contextId:snapshot.id,skills:[{ref:e.ref,resources:[]}]}),f.scope);if(!r.ok)throw new Error('start rejected');await x.runtime.settled(f.scope,sessionId);const s=await x.runtime.read(f.scope,sessionId),tool=s.tools.find(t=>t.call.name==='read_file'&&t.state==='completed');
   if(s.state!=='completed'||!tool||s.calls.length<2||!s.messages.at(-1).content.includes(proof)||JSON.parse(tool.result).sha256!==createHash('sha256').update(await readFile(resolve(f.source,'main.ts'))).digest('hex'))throw new Error('real roundtrip incomplete');
   results.push({source:adapter.id,result:'passed',endpoint,model:process.env[prefix+'_MODEL'],sessionId,directory:f.directory,activation:e.ref,requests:s.calls.map(c=>({id:c.logicalRequestId,state:c.state,attempts:c.attempts.map(a=>({id:a.id,state:a.state,upstreamRequestId:a.upstreamRequestId??null}))})),fileHash:JSON.parse(tool.result).sha256});
  }catch{stopped=true;results.push({source:adapter.id,result:'failed',sessionId,directory:f.directory,reason:'真实 Skill/模型/工具往返未通过，保留会话日志，不盲目重试'});}
  finally{await x.runtime.close();await f.close();}
 }
}
const result=results.every(r=>r.result==='passed')?'passed':'incomplete';await writeFile(resolve(out,'skills-external.json'),JSON.stringify({at:new Date().toISOString(),result,configured,results,releaseReady:false},null,2));console.log(JSON.stringify({result,sources:results.map(r=>({source:r.source,result:r.result}))}));if(results.some(r=>r.result==='failed'))process.exitCode=1;else if(result!=='passed')process.exitCode=2;
