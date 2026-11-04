import { readFile, writeFile, mkdir, lstat, readdir, copyFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
const args = process.argv.slice(2), files = []; let out, skill;
for (let i=0;i<args.length;i++) { if (args[i] === '--out') out = resolve(args[++i]); else if (args[i] === '--skill') skill = resolve(args[++i]); else files.push(resolve(args[i])); }
if (!out || !files.length) throw new Error('Usage: capture-workbuddy.mjs --out NEW_DIRECTORY [--skill DIRECTORY] JSONL...');
await mkdir(out, { recursive: true }); const hash = x => createHash('sha256').update(x).digest('hex'), samples = [];
const keep = new Set(['type','role','status','id','parentId','sessionId','messageId','callId','editedUserItemId','name','model','requestModelId','codebuddy.ai/hostKind']);
function redact(v,k='') { if (typeof v === 'string') return keep.has(k) ? v : v.length ? '[redacted historical ' + k + ']' : ''; if (Array.isArray(v)) return v.map(x => redact(x,k)); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([key,x]) => [key,redact(x,key)])); return v; }
function signature(rows) { return rows.map(r => ({ type:r.type, role:r.role, status:r.status, id:r.id, sessionId:r.sessionId, parentId:r.parentId, timestamp:r.timestamp, callId:r.callId, name:r.name, meta:r.meta, content:Array.isArray(r.content) ? r.content.map(c => c.type) : typeof r.content, model:r.providerData?.model, rawUsage:r.providerData?.rawUsage, usage:r.message?.usage })); }
for (const [i,file] of files.entries()) {
  const st = await lstat(file); if (!st.isFile() || st.nlink !== 1 || st.size > 512*1024) throw new Error('Select stable bounded ordinary JSONL');
  const before = await readFile(file), rows = new TextDecoder('utf-8',{fatal:true}).decode(before).trimEnd().split('\n').map(JSON.parse), safe = redact(rows);
  for (const r of safe) if (r.aiTitle !== undefined) r.aiTitle = '[redacted WorkBuddy sample ' + (i + 1) + ' title]';
  if (JSON.stringify(signature(rows)) !== JSON.stringify(signature(safe))) throw new Error('Structural fields changed');
  const name = 'session-' + (i+1) + '.jsonl', bytes = Buffer.from(safe.map(r => JSON.stringify(r)).join('\n')+'\n'); await writeFile(resolve(out,name),bytes);
  if (hash(before) !== hash(await readFile(file))) throw new Error('Source changed');
  samples.push({file:name, sourceBasename:basename(file),sourceSHA256:hash(before),sha256:hash(bytes),records:rows.length,sourceUnchanged:true,structuralSHA256:hash(JSON.stringify(signature(rows))),tools:rows.filter(r=>r.type.startsWith('function_call')).map(r=>({type:r.type,callId:r.callId,name:r.name})),redaction:'All original records retained. Prose, arguments/output, paths and trace strings replaced. Record types, roles, IDs, parent links, times, model and numeric usage retained; no events synthesized.'});
}
const resources=[];
if(skill) { async function copy(dir,rel='') { for(const e of await readdir(dir,{withFileTypes:true})) { const p=rel?rel+'/'+e.name:e.name,src=resolve(dir,e.name),dest=resolve(out,'installed-skill',p); if(e.isSymbolicLink()) throw new Error('No links'); if(e.isDirectory()) await copy(src,p); else { const bytes=await readFile(src); await mkdir(resolve(dest,'..'),{recursive:true}); await copyFile(src,dest); if(hash(bytes)!==hash(await readFile(src))) throw new Error('Skill changed'); resources.push({path:p,bytes:bytes.length,sha256:hash(bytes),sourceUnchanged:true}); } } } await copy(skill); }
await writeFile(resolve(out,'provenance.json'),JSON.stringify({task:'T062',at:new Date().toISOString(),kind:'actual-local-WorkBuddy-transcripts-redacted',application:{version:'5.9.0',evidence:'WorkBuddy.exe ProductVersion5.9.0.0, renderer-version.json5.9.0, startup-seed-version.json5.9.0; files themselves contain no writer version'},samples,skill:{source:'Installed personal nvm-windows-shim-trust, read only as data, not invoked',resources},actualNewModelCalls:0,commandsReplayed:0},null,2));
console.log(JSON.stringify({out,samples:samples.map(s=>({file:s.file,records:s.records,tools:s.tools.length})),skillFiles:resources.length}));
