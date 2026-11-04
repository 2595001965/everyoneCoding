import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { unpackHarness } from '../packages/importers/deepseek-harness/dist/codec.js';
const root = 'C:/Users/hdl/.dsh/sessions';
async function walk(dir) { const out=[]; for(const e of await readdir(dir,{withFileTypes:true})) {const p=resolve(dir,e.name);if(e.isDirectory())out.push(...await walk(p));else if(e.isFile()&&e.name.endsWith('.zstd'))out.push(p);} return out; }
const files=await walk(root);
for (const [i,path] of files.entries()) {
  const bytes=await readFile(path);
  try {const rows=unpackHarness(bytes).toString('utf8').trimEnd().split('\n').map(JSON.parse);
    console.log(JSON.stringify({index:i,bytes:bytes.length,rows:rows.length,headerKeys:Object.keys(rows[0]),version:rows[0].version,id:rows[0].id,parent:rows[0].parentSession,types:[...new Set(rows.slice(1).map(r=>r.type))],sample:rows.slice(1,8).map(r=>({type:r.type,keys:Object.keys(r),dataKeys:r.message?Object.keys(r.message):r.data&&typeof r.data==='object'?Object.keys(r.data):[],contentTypes:r.message?.content?.map?.(b=>b.type)}))}));
  }catch(e){console.log(JSON.stringify({index:i,bytes:bytes.length,error:String(e)}));}
}
