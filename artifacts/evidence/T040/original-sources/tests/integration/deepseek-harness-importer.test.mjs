import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, access, link, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { harnessFixture, nativeHarness, packedHarness } from '../fixtures/importers/deepseek-harness.mjs';
import { deepSeekHarnessAdapter as adapter, unpackHarness, resolveHarnessRoots } from '../../packages/importers/deepseek-harness/dist/index.js';
import { ImportCenter } from '../../packages/importers/core/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
const evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR??'artifacts/evidence/T063/contracts-attempt');await mkdir(evidence,{recursive:true});
const checks=[], scan=async(f,path=f.source,selection='directory',skillScope='project')=>(await f.center.scan(f.scope,adapter.id,path,selection,skillScope)).preview;
const commit=(f,p,policy='skip')=>f.center.commit(f.scope,p.id,p.entries.map(e=>e.id),policy);
const record=(f,r)=>f.center.view(f.scope,'',r.ref.stableId).detail.record;
const convert=async(rows,packed=false)=>adapter.convert((await adapter.list({path:'session.v4.jsonl'+(packed?'.zstd':''),bytes:packed?packedHarness(rows):Buffer.from(rows.map(JSON.stringify).join('\n')+'\n')}))[0]);

test('four complete real v4 logs preserve every event, role/tool order, parent links, interruption and raw usage in plain and concatenated Zstandard',async()=>{
  const receipts=[];
  for(let n=1;n<=4;n++){const rows=await nativeHarness(n), plain=await convert(rows), compressed=await convert(rows,true);assert.deepEqual(plain,compressed);assert.equal(plain.messages.length,rows.length-1);assert.deepEqual(plain.messages.map(m=>m.sequence),rows.slice(1).map(r=>r.seq));assert.equal(plain.originalId,rows[0].id);assert.equal(plain.createdAt,new Date(rows[0].createdAt).toISOString());assert.equal(plain.project,rows[0].cwd);
    for(const r of rows.slice(1)){const m=plain.messages[r.seq];assert.equal(m.timestamp,new Date(r.time).toISOString());if(r.type==='tool/call'){assert.equal(m.tool.callId,r.data.callId);assert.equal(m.tool.phase,'call');assert.equal(m.tool.name,r.data.name);}if(r.type==='tool/result'){assert.equal(m.tool.callId,r.data.message.toolCallId);assert.equal(m.tool.phase,'result');}}
    const rawUsage=rows.filter(r=>r.type==='assistant/message'&&r.data.usage!==undefined).map(r=>({seq:r.seq,usage:r.data.usage}));assert.deepEqual(plain.usage?.records??[],rawUsage);assert.equal(plain.parentId,rows[0].parentSession);if(n===2)assert.equal(plain.interrupted,true);if(n===1)assert.equal(plain.interrupted,false);receipts.push({n,rows:rows.length,normalized:plain.messages.length,tools:plain.messages.filter(m=>m.tool).length,interrupted:plain.interrupted,parentId:plain.parentId??null});
  }
  assert.equal((await convert(await nativeHarness(3))).parentId,(await convert(await nativeHarness(4))).originalId);
  await writeFile(resolve(evidence,'native-v4-receipt.json'),JSON.stringify({result:'passed',receipts,actualModelCalls:0,commandsReplayed:0},null,2));checks.push('complete-real-v4-plain-multiframe-parent-interrupted-usage');
});

test('ImportCenter contract: partial failures, same CLI/desktop source, encoding/key order, lost reply, SQLite restart, undo and no current billing',async()=>{
  const f=await harnessFixture();let reopened;try{
    const original=await readFile(f.file), p=await scan(f);assert.equal(p.entries.length,3,JSON.stringify(p.diagnostics));assert.deepEqual(p.diagnostics,[]);let v=commit(f,p);assert.equal(v.records.length,3);assert.equal(commit(f,p).records.length,3);assert.ok(original.equals(await readFile(f.file)));assert.ok(!f.store.scan(f.scope).some(r=>['memory','usage','ledger'].includes(r.entity.ref.kind)));
    const rows=await nativeHarness(), copy=resolve(f.directory,'cli-copy');await mkdir(copy);const path=resolve(copy,'session.v4.jsonl');await writeFile(path,rows.map(r=>JSON.stringify(Object.fromEntries(Object.entries(r).reverse()))).join('\n')+'\n');v=commit(f,await scan(f,path,'file'));assert.equal(v.records.length,3);assert.equal(v.batches.at(-1).state.results[0].state,'skipped');
    const future=resolve(f.source,'sessions/future/session.v99.jsonl');await mkdir(resolve(future,'..'),{recursive:true});await writeFile(future,JSON.stringify({type:'session',version:99})+'\n{}\n');const q=await scan(f);assert.equal(q.entries.length,3);assert.equal(q.diagnostics.length,1);v=commit(f,q);assert.equal(v.records.length,3);assert.equal(v.batches.at(-1).state.results.filter(r=>r.state==='success').length,0);assert.equal(v.batches.at(-1).state.diagnostics.length,1);
    reopened=new LocalStore(f.database);const center=new ImportCenter(reopened,[adapter]), b=center.view(f.scope).batches[0];center.undo(f.scope,b.ref.stableId,b.ref.version);assert.equal(center.view(f.scope).records.length,0);checks.push('framework-partial-dedup-transport-keyorder-lostreply-restart-undo-no-billing');
  }finally{reopened?.close();f.close();}
});

test('unknown future generations block older fallback, corrupt/truncated frames/JSONL, invalid sequence/header and expansion bombs refuse',async()=>{
  const f=await harnessFixture();try{
    const dir=resolve(f.file,'..');const future=resolve(dir,'session.v99.jsonl'), r=await nativeHarness();r[0].version=99;await writeFile(future,r.map(JSON.stringify).join('\n')+'\n');let p=await scan(f,dir);assert.equal(p.entries.length,0);assert.equal(p.diagnostics.length,1);assert.match(p.diagnostics[0].message,/未来版本/);
    for(const mutate of [r=>r[0].version=3,r=>r[1].seq=12,r=>r[2].seq=0,r=>r[1].time='bad',r=>r[0].isSeeded='true',r=>r[0].delegationDepth=-1,r=>r.find(x=>x.type==='user/message').data.role='assistant',r=>r.find(x=>x.type==='tool/call').data.callId=123]){const rows=await nativeHarness();mutate(rows);await writeFile(f.file,packedHarness(rows));p=await scan(f,f.file,'file');assert.equal(p.entries.length,0,JSON.stringify(p));assert.equal(p.diagnostics.length,1);}
    const good=packedHarness(await nativeHarness());for(const bad of [good.subarray(0,-1),Buffer.concat([good,Buffer.from([1,2])]),Buffer.from('not zstd'),Buffer.alloc(0)]){await writeFile(f.file,bad);p=await scan(f,f.file,'file');assert.equal(p.entries.length,0);assert.match(p.diagnostics[0].message,/Zstandard|压缩/);}
    const checksum=Buffer.from(good);checksum[checksum.length-1]^=1;assert.throws(()=>unpackHarness(checksum));
    const plain=resolve(f.directory,'session.v4.jsonl');await writeFile(plain,(await nativeHarness()).map(JSON.stringify).join('\n'));p=await scan(f,plain,'file');assert.equal(p.entries.length,0);assert.match(p.diagnostics[0].message,/末行/);
    const {zstdCompressSync}=await import('node:zlib');assert.throws(()=>unpackHarness(zstdCompressSync(Buffer.alloc(2*1024*1024+1,32))));assert.equal(f.center.view(f.scope).records.length,0);checks.push('future-highest-no-fallback-sequence-header-truncated-corrupt-bomb-refusal');
  }finally{f.close();}
});

test('installed bundle/flat skill and same-name scopes retain resources, invocation aliases and plugin constraints, stay disabled and never execute',async()=>{
  const f=await harnessFixture();try{
    const path=resolve(f.skillDir,'SKILL.md'), original=await readFile(path,'utf8');let v=commit(f,await scan(f,path,'file','personal')),a=record(f,v.records[0]);assert.equal(a.raw.original,original);assert.equal(a.item.scope,'personal');assert.equal(a.enabled,false);
    const flat=resolve(f.source,'flat.md');await writeFile(flat,'---\nname: docs-generator\ndescription: same-name independent skill\nmetadata:\n  version: 1.2.3\ndisable-model-invocation: yes\nuser-invocable: "off"\nallowed-tools: [read]\n---\n[MCP guide](references/missing.md)\n[script](scripts/check.mjs)\n[unsafe](../private.md)\n!`NEVER-EXECUTE`\n');await mkdir(resolve(f.source,'scripts'),{recursive:true});await writeFile(resolve(f.source,'scripts/check.mjs'),"require('node:fs').writeFileSync('NEVER-EXECUTED','bad')");
    const p=await scan(f,flat,'file'),entry=p.entries[0];assert.ok(entry.diagnostics.some(d=>d.code==='REQUIRES_CONVERSION'));v=commit(f,p);assert.equal(v.records.length,2);a=record(f,v.records.find(r=>r.namespace.endsWith(':project')));assert.equal(a.item.version,'1.2.3');assert.deepEqual(a.item.invocation,{user:false,model:false});assert.equal(a.resources.find(r=>r.path==='references/missing.md').state,'missing');assert.equal(a.resources.find(r=>r.path==='scripts/check.mjs').state,'available');assert.equal(a.compatibility,'pending-check');assert.ok(a.item.dependencies.some(d=>d.includes('插件')));await assert.rejects(access(resolve(f.source,'NEVER-EXECUTED')));
    const defs=await adapter.list({path:'flat.md',root:f.source,bytes:await readFile(flat),skillScope:'project'});assert.equal(defs[0].raw.resources.some(p=>p.endsWith('SKILL.md')),false);checks.push('real-bundle-flat-scope-samename-policy-alias-resource-plugin-disabled-no-execution');
  }finally{f.close();}
});

test('root precedence/discovery is limited to explicitly selected roots and declared skill/session locations; no configs/credentials/links',async()=>{
  const f=await harnessFixture();try{
    const paths=resolveHarnessRoots({dshHome:f.source,agentsHome:f.directory,sessionRoot:'./explicit-sessions',customSkillDirs:['./explicit-skills']},{DSH_HOME:'./ignored',DSH_AGENTS_HOME:'./ignored'});assert.equal(paths.home,f.source);assert.equal(paths.agents,f.directory);assert.equal(paths.sessions,resolve('explicit-sessions'));assert.ok(paths.skills.includes(resolve('explicit-skills')));assert.equal(resolveHarnessRoots({}, {DSH_HOME:f.source,DSH_AGENTS_HOME:f.directory}).home,f.source);
    for(const name of ['settings.yaml','dsh.config.yml','workbuddy.db','.credentials.yaml'])await writeFile(resolve(f.source,name),'password: never-read');let p=await scan(f);assert.equal(p.entries.length,3);assert.deepEqual(p.diagnostics,[]);
    const root=resolve(f.source,'.agents/skills/custom');await mkdir(root,{recursive:true});await writeFile(resolve(root,'SKILL.md'),'---\nname: custom\ndescription: sample\n---\nContent');p=await scan(f);assert.equal(p.entries.length,4);
    const hard=resolve(f.source,'hard.md');await link(resolve(f.skillDir,'SKILL.md'),hard);p=await scan(f,hard,'file');assert.equal(p.entries.length,0);
    const outside=resolve(f.directory,'outside');await mkdir(outside);const junction=resolve(f.source,'linked');await symlink(outside,junction,'junction');await assert.rejects(f.center.scan(f.scope,adapter.id,junction,'directory'));
    const bad=resolve(f.source,'bad.md');for(const body of ['---\nname: x\nname: y\n---\nbody','---\nname: x\n---\nbody','---\nname: x-\ndescription: x\n---\nbody','---\nname: x--y\ndescription: x\n---\nbody','---\nname: x\ndescription: x\nmodelInvocable: true\n---\nbody','---\nname: x\ndescription: x\ndisable-model-invocation: unknown\n---\nbody']){await writeFile(bad,body);p=await scan(f,bad,'file');assert.equal(p.entries.length,0);assert.equal(p.diagnostics.length,1);}
    await writeFile(bad,'---\nname: '+ 'a'.repeat(80)+'\ndescription: valid long Harness name\n---\nbody');p=await scan(f,bad,'file');assert.equal(p.entries.length,1);
    const empty=resolve(f.source,'empty');await mkdir(empty);p=await scan(f,empty);assert.equal(p.diagnostics[0].code,'NO_SUPPORTED_FILES');const rows=await nativeHarness();rows[1].data.authorization='never-leak';await writeFile(f.file,packedHarness(rows));p=await scan(f,f.file,'file');assert.equal(p.entries.length,0);assert.ok(!JSON.stringify(p).includes('never-leak'));checks.push('root-config-env-precedence-limited-discovery-no-config-credentials-links-bad-yaml');
  }finally{f.close();}
});

test('unknown v4 events remain unknown, absent usage stays absent, pending calls/open turn remain interrupted',async()=>{
  const rows=await nativeHarness();delete rows.find(r=>r.type==='assistant/message').data.usage;for(const r of rows)if(r.type==='assistant/message')delete r.data.usage;
  rows.push({type:'future/v4-event',seq:rows.length-1,time:rows.at(-1).time,data:{opaque:'keep'}});const item=await convert(rows);assert.equal(item.messages.at(-1).role,'unknown');assert.equal(item.usage,undefined);assert.ok(adapter.diagnostics(item).some(d=>d.code==='UNKNOWN_EVENT'));
  const pending=await nativeHarness();pending.splice(pending.findIndex(r=>r.type==='tool/result'),1);pending.slice(1).forEach((r,i)=>r.seq=i);assert.equal((await convert(pending)).interrupted,true);checks.push('unknown-usage-absent-pending-calls-preserved');
});
after(async()=>{await writeFile(resolve(evidence,'deepseek-harness-tests.json'),JSON.stringify({at:new Date().toISOString(),checks,actualModelCalls:0,commandsReplayed:0},null,2));});
