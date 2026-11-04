import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve as pathResolve } from 'node:path';
const require=createRequire(import.meta.url),exe=require('electron'),results=[];
for(const mode of ['node','version','logged-version','no-console','no-gpu','baseline-path']) {
  const env={...process.env};if(mode==='node')env.ELECTRON_RUN_AS_NODE='1';else delete env.ELECTRON_RUN_AS_NODE;
  results.push(await new Promise(resolve=>{
    if(mode==='logged-version') env.ELECTRON_ENABLE_LOGGING='1';
    if(mode==='no-console')env.ELECTRON_NO_ATTACH_CONSOLE='1';
    const child=spawn(mode==='baseline-path'?pathResolve('spikes/baseline/node_modules/electron/dist/electron.exe'):exe,mode==='logged-version'?['--enable-logging=stderr','--log-level=0','--version']:mode==='no-gpu'?['--disable-gpu','--version']:['--version'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';
    child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
    child.on('exit',(code,signal)=>resolve({mode,code,signal,output}));
    child.on('error',error=>resolve({mode,error:String(error)}));
  }));
}
await writeFile('artifacts/evidence/T055/electron-diagnostic.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));
