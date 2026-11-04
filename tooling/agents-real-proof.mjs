import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { root } from './process.mjs';
import { entrySchema } from '../packages/agent-orchestrator/dist/protocol.js';
import { recordSchema } from '../packages/providers/dist/openai/protocol.js';
import { aggregateUsage, projectCall } from '../packages/usage/dist/index.js';
import { calculateQuote, sumQuotes } from '../packages/pricing/dist/index.js';

export const agentScenarios=['four-concurrent-agents','workspace-isolation','same-file-conflict','semantic-api-conflict','merge-regression','cancel-resume','usage-no-double-charge'];
function requireProof(value,message){if(!value)throw Error('Real Agents proof: '+message);}
async function json(path){
  const absolute=resolve(root,path),rel=relative(resolve(root,'artifacts/evidence'),absolute);
  requireProof(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../')&&!rel.startsWith('..\\'),'evidence must stay in artifacts/evidence');
  requireProof(await realpath(absolute)===absolute,'evidence cannot be redirected');const info=await stat(absolute);requireProof(info.isFile()&&info.size<=20000000,'evidence size/type invalid');
  return JSON.parse(await readFile(absolute,'utf8'));
}
function completed(call,config){
  const record=recordSchema.parse(call);requireProof(record.state==='completed'&&record.outcome?.state==='completed','model call was not completed');
  requireProof(record.model.modelId===config.modelId&&record.model.endpointType==='openai-chat','model differs from approved configuration');
  requireProof(new URL(record.address).href===new URL(config.baseUrl.replace(/\/$/,'')+'/chat/completions').href,'model call did not use the approved pinned route');
  requireProof(record.attempts.some(attempt=>attempt.state==='completed'&&attempt.httpStatus===200&&(attempt.upstreamRequestId||attempt.responseId)),'model call lacks actual HTTP/stream identity');
  requireProof(record.events.some(event=>event.kind==='complete'),'model call lacks a complete stream event');return record;
}
export async function validateAgentsReport(report,{protocolContract=false}={}){
  if(protocolContract)requireProof(report.result==='not_run'&&report.realModel===false&&report.protocolFixture===true,'contract validation must retain its non-real classification');
  else requireProof(report.result==='passed'&&report.realModel===true&&report.protocolFixture===false,'a protocol-only or incomplete result cannot pass real-model acceptance');
  const endpoint=new URL(report.config?.baseUrl);if(!protocolContract)requireProof(endpoint.protocol==='https:'&&!/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(endpoint.hostname),'real model endpoint must be approved HTTPS');
  requireProof(report.agents?.length===4&&new Set(report.agents.map(a=>a.assignmentId)).size===4&&new Set(report.agents.map(a=>a.root)).size===4,'four distinct actual assignments/workspaces required');
  requireProof(report.results?.length===7&&new Set(report.results.map(r=>r.name)).size===7&&agentScenarios.every(name=>report.results.some(r=>r.name===name)),'seven real scenarios required');
  const files=new Map();for(const result of report.results){requireProof(result.result==='passed'&&result.mock===protocolContract&&result.evidence?.length,'unrun/mock scenario cannot pass');for(const path of result.evidence)if(!files.has(path))files.set(path,await json(path));}
  const entries=[],calls=[];
  for(const agent of report.agents){const entry=entrySchema.parse(await json(agent.evidence));requireProof(entry.state==='completed'&&entry.assignment.id===agent.assignmentId&&entry.session?.agentId===agent.agentId&&entry.workspace.root===agent.root,'actual Agent entry identity differs');requireProof(entry.session.calls.length>=2,'actual tool roundtrip required');
    const draft=entry.session.tools.find(tool=>tool.call.name==='draft_changes'&&tool.state==='completed'),read=entry.session.tools.find(tool=>tool.call.name==='read_file'&&tool.state==='completed');requireProof(draft&&read,'actual read/draft tools required');const id=JSON.parse(draft.result).changeSetId;
    requireProof(entry.products?.some(product=>product.changeSetId===id&&product.phase==='applied')&&entry.session.messages.at(-1).content.includes(id),'model did not consume and apply its private draft receipt');
    for(const call of entry.session.calls)calls.push(completed(call,report.config));entries.push(entry);
  }
  const byName=name=>report.results.find(r=>r.name===name),findFile=(name,suffix)=>files.get(byName(name).evidence.find(path=>path.endsWith(suffix)));
  const load=findFile('four-concurrent-agents','load-and-transport.json');requireProof(load?.requests?.length>=8,'actual model transport observations required');
  const attempts=new Set(calls.flatMap(call=>call.attempts.map(attempt=>attempt.id)));for(const request of load.requests)requireProof(attempts.has(request.requestId)&&request.httpStatus===200&&request.model===report.config.modelId&&Number.isFinite(request.start)&&Number.isFinite(request.end)&&request.end>=request.start,'transport observation is not tied to a completed model attempt');
  let active=0,max=0;for(const point of load.requests.flatMap(row=>[{t:row.start,n:1},{t:row.end,n:-1}]).sort((a,b)=>a.t-b.t||a.n-b.n)){active+=point.n;max=Math.max(max,active);}requireProof(max>=4,'four actual HTTP streams did not overlap');
  const conflict=findFile('same-file-conflict','conflict-review.json').current.record.conflicts;requireProof(conflict.some(c=>c.kind==='file'&&c.owners.length>=2)&&conflict.some(c=>c.kind==='entity'&&c.key.startsWith('entity:memory:')),'same-file/memory CAS conflicts absent');
  requireProof(conflict.some(c=>c.kind==='interface'&&c.owners.some(a=>c.owners.some(b=>a!==b&&entries.find(e=>e.assignment.id===a)?.workspace.files.every(file=>!entries.find(e=>e.assignment.id===b)?.workspace.files.includes(file))))),'different-file same-interface conflict absent');
  const failed=findFile('merge-regression','joint-failed-rollback.json'),verified=findFile('merge-regression','joint-verified.json');requireProof(failed.state==='needs-repair'&&failed.change?.phase==='recovered'&&failed.change.current.validations.some(v=>v.name==='project-runtime-validation'&&v.result==='failed'),'failed joint behavior was not retained and rolled back');requireProof(verified.state==='verified'&&verified.change?.current.validations.some(v=>v.name==='project-runtime-validation'&&v.result==='passed'),'real joint regression has not passed');
  const merge=completed(findFile('merge-regression','merge-model-call.json'),report.config);calls.push(merge);
  const control=findFile('cancel-resume','cancel-resume-restart.json');requireProof(control.queuedPauseResume&&control.active.session.calls.some(c=>c.state==='running'&&c.attempts.some(a=>a.httpStatus===200))&&control.cancelled.state==='cancelled'&&control.requestsBeforeRead===control.requestsAfterRead,'real cancellation/resume/no-replay proof incomplete');
  const unknown=control.cancelled.session.calls.some(c=>c.attempts.some(a=>a.state==='unknown'));if(unknown)requireProof(control.budget.unknownRequests>0,'unknown cancellation charge became zero');calls.push(...control.cancelled.session.calls);
  const usage=findFile('usage-no-double-charge','usage-dedup.json'),rows=calls.flatMap(call=>projectCall(call,call.model.endpointType)),once=aggregateUsage(rows),twice=aggregateUsage([...rows,...rows]);
  requireProof(once.requests===usage.actual.once.requests&&twice.requests===once.requests,'actual usage projection does not deduplicate bottom requests');
  const quotes=rows.map(row=>calculateQuote(row));requireProof(JSON.stringify(sumQuotes(quotes))===JSON.stringify(sumQuotes([...quotes,...quotes]))&&usage.actual.price==='unknown-not-zero'&&usage.actual.vendorCashReconciliation==='not_run','cash/unknown quote boundary not preserved');
  requireProof(usage.fixtureOnly?.label.includes('not real upstream')&&usage.fixtureOnly.quote.source.kind==='local'&&usage.fixtureOnly.quote.total.status==='estimated','fixture money cannot impersonate vendor invoice');
  const scenarios=report.results.map(({name,result,mock,evidence})=>({name,result,mock,evidence}));requireProof(JSON.stringify(report.scenarios)===JSON.stringify(scenarios),'scenario bindings differ from verified evidence');return scenarios;
}
