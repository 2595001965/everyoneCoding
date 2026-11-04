import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { unpackHarness, deepSeekHarnessAdapter } from '../packages/importers/deepseek-harness/dist/index.js';
const dir = resolve('tests/fixtures/importers/deepseek-harness'), evidence = resolve('artifacts/evidence/T063'); await mkdir(dir,{recursive:true});
const sourceRoot = 'C:/Users/hdl/.dsh/sessions';
async function walk(d) { const out=[]; for(const e of await readdir(d,{withFileTypes:true})){const p=resolve(d,e.name);if(e.isDirectory())out.push(...await walk(p));else if(e.isFile()&&e.name==='session.v4.jsonl.zstd')out.push(p);}return out; }
const files=await walk(sourceRoot), sources=[], receipts=[];
const ids=['session-ab3a85bd-53d0-46df-8ba3-aa5c71714ba9','session-540d6626-7a29-4f67-96ce-5671318ec353','2a1be78c-c1d1-4350-90f9-1b91e0b9bfa0','session-98a1cff9-52bc-4cf8-8916-eb89d6c3e2b0'];
const keep=new Set(['type','role','kind','name','id','callId','toolCallId','parentSession','origin','provider','model','agentProvider','agentModel','agentPreset','surfaceOp','preset','mode','policy','reason','stopReason','blockType','api','target','status','code']);
function sanitize(v,k='') { if(Array.isArray(v))return v.map(x=>sanitize(x,k));if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([key,x])=>[key,sanitize(x,key)]));if(typeof v!=='string')return v;if(keep.has(k))return v;if(k==='cwd')return 'C:/redacted/project';return v.length?'[redacted]':''; }
for(const [n,id] of ids.entries()) {
  const path=files.find(p=>p.includes('/'+id+'/')||p.includes('\\'+id+'\\'));if(!path)throw Error('Source session missing');
  const before=await readFile(path), rows=unpackHarness(before).toString('utf8').trimEnd().split('\n').map(JSON.parse), safe=rows.map(x=>sanitize(x));
  const dest='session-'+(n+1)+'.jsonl', bytes=Buffer.from(safe.map(JSON.stringify).join('\n')+'\n'); await writeFile(resolve(dir,dest),bytes);
  let native;try { const f={path:'session.v4.jsonl.zstd',bytes:before};const c=(await deepSeekHarnessAdapter.list(f))[0], item=deepSeekHarnessAdapter.convert(c); native={result:'passed',records:rows.length,normalized:item.messages.length,tools:item.messages.filter(m=>m.tool).length,parentId:item.parentId??null,interrupted:item.interrupted??null}; } catch(e){native={result:'limited',reason:String(e).slice(0,400)};}
  const after=await readFile(path);if(!before.equals(after))throw Error('Source changed during capture');
  const record={fixture:dest,sourceHash:createHash('sha256').update(before).digest('hex'),fixtureHash:createHash('sha256').update(bytes).digest('hex'),records:rows.length,sourceEncoding:'concatenated-Zstandard',sessionVersion:4,sourceUnchanged:true};sources.push(record);receipts.push({...record,native});
}
// Installed bundle is read as data, never applied to this agent or executed.
const skillPath='C:/Users/hdl/.dsh/skills/docs-generator/SKILL.md', skillBytes=await readFile(skillPath);await mkdir(resolve(dir,'installed-skill'),{recursive:true});await writeFile(resolve(dir,'installed-skill/SKILL.md'),skillBytes);
const skillHash=createHash('sha256').update(skillBytes).digest('hex');if(!skillBytes.equals(await readFile(skillPath)))throw Error('Skill changed');
await writeFile(resolve(dir,'provenance.json'),JSON.stringify({capturedAt:new Date().toISOString(),source:'local DeepSeek Harness Session v4, writer application version not recorded',sources,redaction:'All records, keys, numbers, booleans, event types, IDs/call relationships and policy enums preserved; private text/path/arguments/stream text replaced. No records synthesized, omitted or renumbered. Plaintext fixture is decoded copy of real concatenated-frame log; tests re-encode and compare both encodings.',skill:{source:'installed docs-generator bundle',sha256:skillHash,bodyUnmodified:true,resources:'not copied; missing resources must be reported'}},null,2));
await writeFile(resolve(evidence,'native-source-receipt.json'),JSON.stringify({at:new Date().toISOString(),sources:receipts,skill:{sha256:skillHash,sourceUnchanged:true},privateBodyPersisted:false,commandsExecuted:0},null,2));console.log(JSON.stringify({sources:receipts.map(x=>({fixture:x.fixture,records:x.records,native:x.native})),skillBytes:skillBytes.length}));
