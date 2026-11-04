// Fixed, read-only Git batch inside Runtime containment. Raw source remains in private storage.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
const [git, path, output, mode] = process.argv.slice(2); const execute = promisify(execFile);
async function query(args: string[], allowed = [0]) {
  try { return (await execute(git!, ['--no-pager','--literal-pathspecs', '-c','core.quotePath=false', ...args], { windowsHide: true, timeout: 10000, maxBuffer: 60001, encoding: 'buffer' })).stdout; }
  catch(error) { const e = error as { code?: number; stdout?: Buffer }; if (allowed.includes(e.code!)) return e.stdout ?? Buffer.alloc(0); throw error; }
}
async function state() { const [head, mergeHead, stages] = await Promise.all([query(['rev-parse','HEAD']),query(['rev-parse','--verify','MERGE_HEAD'],[0,128]),query(['ls-files','--unmerged','-z','--',path!])]); return {head:head.toString().trim(),mergeHead:mergeHead.toString().trim(),stages:stages.toString()}; }
try {
  const initial=await state(); const contents: (string|null)[]=[null,null,null];
  if(mode==='capture') {
    if(!initial.stages)throw new Error();
    for(const line of initial.stages.split('\0').filter(Boolean)) {
      const match=/^(100644|100755) ([a-f0-9]{40,64}) ([123])\t(.+)$/.exec(line);if(!match||match[4]!==path)throw new Error();
      const bytes=await query(['cat-file','blob',match[2]!]);if(bytes.length>60000||bytes.includes(0))throw new Error();contents[Number(match[3])-1]=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    }
  }
  if(JSON.stringify(await state())!==JSON.stringify(initial))throw new Error();
  await writeFile(output!,JSON.stringify({...initial,base:contents[0],ours:contents[1],theirs:contents[2]}),{flag:'wx'});
}catch{console.error('Git conflict snapshot failed: index changed, unsupported mode, missing conflict or non-UTF8/over-limit blob; preserve files and reread.');process.exitCode=1;}
