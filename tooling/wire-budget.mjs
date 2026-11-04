import {readFile,writeFile} from 'node:fs/promises';
const edit=async(p,f)=>{const s=await readFile(p,'utf8');await writeFile(p,f(s));};
const replace=(s,a,b)=>{if(!s.includes(a))throw Error('Anchor missing '+a.slice(0,100));return s.replace(a,b);};
for(const p of ['packages/usage/package.json','packages/providers/package.json'])await edit(p,s=>{const j=JSON.parse(s),key=p.includes('usage')?'statistics':'policy';j.exports['./'+key]={types:'./dist/'+(key==='policy'?'call-policy':key)+'.d.ts',import:'./dist/'+(key==='policy'?'call-policy':key)+'.js'};return JSON.stringify(j,null,2)+'\n';});
for(const p of ['apps/desktop/package.json','apps/platform-api/package.json','apps/portal/package.json','packages/ui/package.json'])await edit(p,s=>{const j=JSON.parse(s);j.dependencies['@everyonecode/budget']='workspace:*';j.dependencies['@everyonecode/usage']='workspace:*';return JSON.stringify(j,null,2)+'\n';});
await edit('tooling/workspace.mjs',s=>replace(s,"const nodeProjects =", "shared.push('packages/budget/tsconfig.json');\nconst nodeProjects ="));
for(const [name,Type]of [['openai','OpenAI'],['anthropic','Anthropic']])await edit('packages/providers/src/'+name+'/index.ts',s=>{
 s="import {enterCall,type PolicyContext} from '../call-policy.js';\n"+s;
 s=replace(s,'export type StreamOptions = {','export type StreamOptions = { policyContext?: PolicyContext;');
 s=replace(s,'export async function stream'+Type+'(', 'async function stream'+Type+'Internal(');
 s+='\nexport async function stream'+Type+'(snapshot:unknown,request:unknown,credential:string|undefined,options:StreamOptions):Promise<'+Type+'Outcome>{\n const resolved=resolvedSchema.parse(snapshot),finish=await enterCall(options.policyContext,resolved,request,options.logicalRequestId);\n const attempts=new Map<string,'+Type+'Attempt>();\n try{return await stream'+Type+'Internal(snapshot,request,credential,{...options,onAttempt:async a=>{attempts.set(a.id,structuredClone(a));await options.onAttempt(a);}});}\n finally{await finish?.([...attempts.values()]);}\n}\n';
 if(name==='anthropic')s=s.replace("import { validate", "import { validate"); // keep native validation path
 return s;
});
for(const p of ['apps/desktop/src/node/openai-host.ts','apps/desktop/src/node/anthropic-host.ts'])await edit(p,s=>replace(s,'{ logicalRequestId: record.logicalRequestId, signal:', '{ policyContext: {scope,sessionId:record.usageContext!.accounting.sessionId,...(record.usageContext!.accounting.agentId?{agentId:record.usageContext!.accounting.agentId}:{})}, logicalRequestId: record.logicalRequestId, signal:'));
await edit('packages/agent-runtime/src/index.ts',s=>replace(s,'const options = { logicalRequestId, signal:', 'const options = { policyContext:{scope:session.scope,sessionId:session.sessionId,agentId:session.agentId}, logicalRequestId, signal:'));
await edit('packages/agent-runtime/src/memory-extraction.ts',s=>replace(s,'const options = { logicalRequestId, signal:', 'const options = { policyContext:{scope:session.scope,sessionId:session.sessionId,agentId:session.agentId}, logicalRequestId, signal:'));
await edit('apps/desktop/src/node/storage-worker.ts',s=>replace(s,"    if (!initialize && command?.name === 'pricing.execute') {",`    if (!initialize && command?.name === 'usage.statistics') {
      const scope=service.view().scope,manifest=store.identityManifest(scope.identityId),records=manifest.filter(r=>r.kind==='usage').map(r=>store!.get({identityId:scope.identityId,projectId:r.projectId},{kind:'usage',stableId:r.id})!.entity);
      parentPort!.postMessage({id,value:{records,projects:[...new Set(manifest.map(r=>r.projectId))]}});return;
    }
    if (!initialize && command?.name === 'pricing.execute') {`));
