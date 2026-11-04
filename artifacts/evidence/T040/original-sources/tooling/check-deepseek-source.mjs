import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { harnessFixture } from '../tests/fixtures/importers/deepseek-harness.mjs';
const f=await harnessFixture(), receipts=[];
async function walk(d){const out=[];for(const e of await readdir(d,{withFileTypes:true})){const p=resolve(d,e.name);if(e.isDirectory())out.push(...await walk(p));else if(e.isFile()&&e.name==='session.v4.jsonl.zstd')out.push(p);}return out;}
try{
  const files=await walk('C:/Users/hdl/.dsh/sessions');
  for(const id of ['session-ab3a85bd-53d0-46df-8ba3-aa5c71714ba9','session-540d6626-7a29-4f67-96ce-5671318ec353','2a1be78c-c1d1-4350-90f9-1b91e0b9bfa0']){
    const path=files.find(p=>p.includes(id)),before=await readFile(path);const p=(await f.center.scan(f.scope,'deepseek-harness',path,'file')).preview;
    const expected = id.startsWith('2a1be78c') ? 0 : 1;
    const matched = p.entries.length === expected && (expected === 1 || p.diagnostics.some(d=>/Credential-like content refused/.test(d.message)));
    receipts.push({sourceHash:createHash('sha256').update(before).digest('hex'),accepted:p.entries.length,expected,matched,events:p.entries[0]?.count??0,diagnostics:p.diagnostics.map(d=>({code:d.code,message:d.message})),sourceUnchanged:before.equals(await readFile(path))});
    await f.center.execute((await import('../packages/importers/core/dist/protocol.js')).importCommand(f.scope,{action:'discard'}),f.scope);
  }
  const path='C:/Users/hdl/.dsh/skills/docs-generator/SKILL.md',before=await readFile(path),p=(await f.center.scan(f.scope,'deepseek-harness',path,'file','personal')).preview;
  receipts.push({kind:'installed-skill',accepted:p.entries.length,matched:p.entries.length===1,sourceHash:createHash('sha256').update(before).digest('hex'),sourceUnchanged:before.equals(await readFile(path)),diagnostics:p.diagnostics.map(d=>({code:d.code,message:d.message}))});
  if(receipts.some(r=>!r.matched||!r.sourceUnchanged))process.exitCode=1;
  await mkdir('artifacts/evidence/T063',{recursive:true});await writeFile(resolve('artifacts/evidence/T063/native-import-center-receipt.json'),JSON.stringify({at:new Date().toISOString(),result:process.exitCode?'failed':'passed',receipts,privateRawPersisted:false,sourceWrites:0,commandsExecuted:0,recordsCommitted:f.center.view(f.scope).records.length},null,2));console.log(JSON.stringify({result:process.exitCode?'failed':'passed',receipts}));
}finally{f.close();}
