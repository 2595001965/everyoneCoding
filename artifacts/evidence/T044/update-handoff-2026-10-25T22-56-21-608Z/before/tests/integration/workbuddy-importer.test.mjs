import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, access, link, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { workBuddyFixture, nativeWorkBuddy } from '../fixtures/importers/workbuddy.mjs';
import { ImportCenter } from '../../packages/importers/core/dist/index.js';
import { workBuddyAdapter } from '../../packages/importers/workbuddy/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR??'artifacts/evidence/T062/contracts-attempt'); await mkdir(evidence,{recursive:true});
const checks=[], scan=async(f,p=f.source,selection='directory',scope='project')=>(await f.center.scan(f.scope,'workbuddy',p,selection,scope)).preview;
const commit=(f,p,policy='skip')=>f.center.commit(f.scope,p.id,p.entries.map(e=>e.id),policy), saved=(f,r)=>f.center.view(f.scope,'',r.ref.stableId).detail.record;
const put=(f,rows)=>writeFile(f.file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
test('real WorkBuddy transcripts retain every record, role, call/result, time, origin, model and raw usage without billing or execution',async()=>{
  const f=await workBuddyFixture(); try {
    const original=await readFile(f.file), rows=await nativeWorkBuddy(), p=await scan(f); assert.equal(p.entries.length,3); assert.deepEqual(p.diagnostics,[]);
    const v=commit(f,p), a=saved(f,v.records.find(r=>r.originalId===rows[0].sessionId)), second=saved(f,v.records.find(r=>r.originalId!==rows[0].sessionId&&r.kind==='session'));
    assert.deepEqual(a.raw,rows); assert.equal(a.sourceVersion,'jsonl-unversioned'); assert.equal(a.envelope.writerVersion,'unknown'); assert.equal(a.item.messages.length,rows.length); assert.deepEqual(a.item.messages.map(m=>m.sequence),rows.map((_,i)=>i));
    const calls=a.item.messages.filter(m=>m.tool); assert.equal(calls.length,2); assert.equal(calls[0].tool.phase,'call'); assert.equal(calls[1].tool.phase,'result'); assert.equal(calls[0].tool.callId,calls[1].tool.callId); assert.equal(calls[0].text,rows.find(r=>r.type==='function_call').arguments);
    assert.equal(a.item.interrupted,false); assert.equal(second.item.interrupted,true); assert.equal(a.item.project,rows.find(r=>r.cwd).cwd); assert.equal(a.item.createdAt,new Date(rows[0].timestamp).toISOString()); assert.equal(a.item.model,rows.find(r=>r.providerData?.model).providerData.model);
    assert.equal(a.item.usage.origin,'raw-record-snapshots-not-additive'); assert.equal(a.item.usage.records.length,2); assert.deepEqual(a.item.usage.records[0].rawUsage,rows.find(r=>r.type==='function_call').providerData.rawUsage);
    assert.ok(original.equals(await readFile(f.file))); assert.ok(!f.store.scan(f.scope).some(r=>['memory','usage','ledger'].includes(r.entity.ref.kind)));
    await writeFile(resolve(evidence,'workbuddy-native-transcript-receipt.json'),JSON.stringify({result:'passed',application:'5.9.0',writerVersion:'unknown',records:a.raw.length,normalized:a.item.messages.length,toolPairs:1,interruptedSecond:second.item.interrupted,sourceUnchanged:true,usageOrigin:a.item.usage.origin,actualNewModelCalls:0,commandsReplayed:0},null,2)); checks.push('real-unversioned-jsonl-preserved-order-tools-time-model-usage-interruption');
  } finally {f.close();}
});
test('real installed skill bytes, same-name scopes, resources, invocation and plugin limitations remain disabled',async()=>{
  const f=await workBuddyFixture(); try {
    const dir=resolve(f.source,'.workbuddy/skills/nvm-windows-shim-trust'),path=resolve(dir,'SKILL.md'),original=await readFile(path,'utf8');
    let v=commit(f,await scan(f,path,'file','personal')),a=saved(f,v.records[0]); assert.equal(a.raw.original,original); assert.equal(a.item.scope,'personal'); assert.equal(a.enabled,false);
    // Explicit deterministic extensions to the real installed sample, not claimed as original bytes.
    const modified=original.replace(/\n---\r?\n/,'\nversion: 1.2.3\ndisable-model-invocation: true\nuser-invocable: false\nallowed-tools: Read\nmcp: original-plugin\n---\n')+'\n@references/missing.md\n[script](scripts/check.mjs)\n[unsafe](../secret.txt)\n!`never-execute`\n';
    await mkdir(resolve(dir,'scripts')); await writeFile(resolve(dir,'scripts/check.mjs'),"require('node:fs').writeFileSync('NEVER-EXECUTED','bad')"); await writeFile(resolve(dir,'keyblob'),'private-key-marker'); await writeFile(path,modified);
    const p=await scan(f,path,'file'); assert.equal(p.entries.length,1); assert.ok(p.entries[0].diagnostics.some(d=>d.code==='REQUIRES_CONVERSION')); v=commit(f,p); a=saved(f,v.records.find(r=>r.namespace==='workbuddy-skills:project'));
    assert.equal(v.records.length,2); assert.equal(a.item.name,v.records[0].name); assert.equal(a.item.version,'1.2.3'); assert.deepEqual(a.item.invocation,{user:false,model:false}); assert.equal(a.resources.find(r=>r.path==='references/missing.md').state,'missing'); assert.equal(a.resources.find(r=>r.path==='scripts/check.mjs').state,'available'); assert.equal(a.resources.some(r=>r.path==='keyblob'),false); assert.ok(!JSON.stringify(a).includes('private-key-marker')); assert.ok(a.item.dependencies.some(d=>d.includes('keyblob'))); assert.equal(a.compatibility,'pending-check'); await assert.rejects(access(resolve(dir,'NEVER-EXECUTED'))); checks.push('real-skill-byte-preservation-scope-identity-resources-policy-plugin-no-execution');
  } finally {f.close();}
});
test('partial failures and retries count only accepted items; same content, key order, SQLite restart and undo stay idempotent',async()=>{
  const f=await workBuddyFixture(); let reopened; try {
    await writeFile(resolve(f.source,'99999999-9999-9999-9999-999999999999.jsonl'),'encrypted not JSON'); const p=await scan(f); assert.equal(p.entries.length,3); assert.equal(p.diagnostics.length,1); assert.match(p.diagnostics[0].message,/加密|损坏/);
    let v=commit(f,p); assert.equal(v.records.length,3); assert.equal(v.batches[0].state.results.filter(r=>r.state==='success').length,3); assert.equal(v.batches[0].state.diagnostics.length,1); v=commit(f,p); assert.equal(v.records.length,3);
    const rows=await nativeWorkBuddy(); await put(f,rows.map(r=>Object.fromEntries(Object.entries(r).reverse()))); v=commit(f,await scan(f,f.file,'file')); assert.equal(v.records.length,3); assert.equal(v.batches.at(-1).state.results[0].state,'skipped');
    reopened=new LocalStore(f.database); const center=new ImportCenter(reopened,[workBuddyAdapter]); v=center.view(f.scope); assert.equal(v.records.length,3); const batch=v.batches[0]; center.undo(f.scope,batch.ref.stableId,batch.ref.version); assert.equal(center.view(f.scope).records.length,0); checks.push('partial-failure-counters-lost-reply-key-order-restart-undo');
  } finally {reopened?.close();f.close();}
});
test('future markers, malformed roles/statuses/times, mixed sessions and encrypted/unsupported sources reject without fabricated success',async()=>{
  const f=await workBuddyFixture(); try {
    for(const mutate of [r=>r[0].schemaVersion=99,r=>r[0].version='99.0',r=>r[0].meta['codebuddy.ai/hostKind']='future',r=>r[2].role='future',r=>r[2].timestamp='unknown',r=>r[2].sessionId='different',r=>r.find(x=>x.type==='function_call_result').status='future',r=>r.push({...r[2]})]) {const r=await nativeWorkBuddy();mutate(r);await put(f,r);const p=await scan(f,f.file,'file');assert.equal(p.entries.length,0,JSON.stringify(p));assert.equal(p.diagnostics.length,1);}
    await writeFile(f.file,Buffer.from([0xff,0xfe,0x01])); let p=await scan(f,f.file,'file');assert.equal(p.entries.length,0);assert.match(p.diagnostics[0].message,/解锁|加密/);
    for(const name of ['workbuddy.db','backup.enc','README.md']) {const path=resolve(f.source,name);await writeFile(path,'not readable JSONL');p=await scan(f,path,'file');assert.equal(p.entries.length,0);assert.match(p.diagnostics[0].message,/不支持|只读/);}
    p=await scan(f,resolve(f.source,'missing.jsonl'),'file');assert.equal(p.entries.length,0);assert.match(p.diagnostics[0].message,/不存在/);assert.equal(f.center.view(f.scope).records.length,0);checks.push('future-invalid-fields-encrypted-unsupported-unreadable-no-success');
  } finally {f.close();}
});
test('unknown records stay unknown, missing metadata stays unknown, orphan calls and incomplete outputs preserve interruption',async()=>{
  const f=await workBuddyFixture();try {
    const rows=await nativeWorkBuddy(); rows.push({type:'future-event',timestamp:1790000000000,payload:'opaque'}); for(const r of rows){delete r.providerData;delete r.message;delete r.timestamp;} rows.find(r=>r.type==='function_call_result').status='incomplete'; await put(f,rows);
    const p=await scan(f,f.file,'file'),v=commit(f,p),a=saved(f,v.records[0]);assert.equal(a.item.usage,undefined);assert.equal(a.item.model,undefined);assert.equal(a.item.createdAt,undefined);assert.equal(a.item.messages.at(-1).role,'unknown');assert.equal(a.item.interrupted,true);assert.ok(p.entries[0].diagnostics.some(d=>d.code==='UNKNOWN_EVENT'));
    const orphan=await nativeWorkBuddy();orphan.splice(orphan.findIndex(r=>r.type==='function_call'),1);await put(f,orphan);const o=await scan(f,f.file,'file');assert.ok(o.entries[0].diagnostics.some(d=>d.code==='ORPHAN_TOOL_RESULT'));checks.push('unknown-event-metadata-usage-orphan-incomplete');
  }finally{f.close();}
});
test('discovery avoids config/db/key material; credentials, links and oversize reject; invalid YAML and unsupported directories report',async()=>{
  const f=await workBuddyFixture();try {
    for(const name of ['settings.json','workbuddy.db','keyblob','history.jsonl'])await writeFile(resolve(f.source,name),'{"password":"do-not-copy"}');let p=await scan(f);assert.equal(p.entries.length,3);assert.equal(p.diagnostics.length,0);
    const empty=resolve(f.source,'empty');await mkdir(empty);p=await scan(f,empty);assert.equal(p.entries.length,0);assert.equal(p.diagnostics[0].code,'NO_SUPPORTED_FILES');
    const hard=resolve(f.source,'11111111-1111-1111-1111-111111111111.jsonl');await link(f.file,hard);p=await scan(f,hard,'file');assert.equal(p.entries.length,0);
    const outside=resolve(f.directory,'outside');await mkdir(outside);const junction=resolve(f.source,'outside');await symlink(outside,junction,'junction');await assert.rejects(f.center.scan(f.scope,'workbuddy',junction,'directory'));
    const separate=resolve(f.source,'standalone.jsonl');const rows=await nativeWorkBuddy();rows[2].authorization='never-leak';await writeFile(separate,rows.map(JSON.stringify).join('\n')+'\n');p=await scan(f,separate,'file');assert.equal(p.entries.length,0);assert.ok(!JSON.stringify(p).includes('never-leak'));
    await writeFile(separate,Buffer.alloc(512*1024+1,32));p=await scan(f,separate,'file');assert.equal(p.entries.length,0);
    const path=resolve(f.source,'.workbuddy/skills/nvm-windows-shim-trust/SKILL.md');for(const text of ['---\nname: a\nname: b\n---\nbody','---\nname: a\ndisable-model-invocation: "false"\n---\nbody','---\nname: a\nallowed-tools: {}\n---\nbody','---\nname: a\n','']){await writeFile(path,text);p=await scan(f,path,'file');assert.equal(p.entries.length,0);assert.equal(p.diagnostics.length,1);}checks.push('config-db-key-unread-content-gate-no-links-capacity-yaml-empty-root');
  }finally{f.close();}
});
after(async()=>{await writeFile(resolve(evidence,'workbuddy-tests.json'),JSON.stringify({at:new Date().toISOString(),checks,actualNewModelCalls:0,commandsReplayed:0},null,2));});
