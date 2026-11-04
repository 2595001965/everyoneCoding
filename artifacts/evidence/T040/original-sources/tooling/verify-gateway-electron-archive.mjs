import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, run } from './process.mjs';
const evidence=resolve(root,'artifacts/evidence/T055/continuations',new Date().toISOString().replaceAll(':','-'));
await mkdir(evidence,{recursive:true});
const packagePath=resolve(root,'node_modules/.pnpm/electron@44.7.0/node_modules/electron');
const require=createRequire(resolve(packagePath,'package.json'));
const {Cache}=await import(pathToFileURL(resolve(dirname(require.resolve('@electron/get')),'Cache.js')).href);
const {extract}=await import(pathToFileURL(require.resolve('@electron-internal/extract-zip')).href);
const name='electron-v44.7.0-win32-x64.zip',url='https://github.com/electron/electron/releases/download/v44.7.0/'+name;
const archive=new Cache().getPathForFileInCache(url,name);
const result={recordedAt:new Date().toISOString(),task:'T055',version:'44.7.0',officialUrl:url,result:'incomplete',files:[],runtimeChecks:[]};
async function digest(path){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
try {
  if(!archive)throw new Error('The exact official locked archive is not in the dependency cache; no install/cache has been altered');
  const checksums=JSON.parse(await readFile(resolve(packagePath,'checksums.json'),'utf8'));
  const hash=await digest(archive);result.archiveHash=hash;
  if(hash!==checksums[name])throw new Error('Archive checksum mismatch; preserved without extracting or overwriting');
  const folder=await mkdtemp(resolve(root,'artifacts/runtime/T055-electron-archive-'));
  result.extractedDirectory=relative(root,folder).replaceAll('\\','/');
  await extract(archive,{dir:folder});
  async function inspect(directory){for(const entry of await readdir(directory,{withFileTypes:true})){
    const file=resolve(directory,entry.name),path=relative(folder,file).replaceAll('\\','/');
    if(entry.isDirectory())await inspect(file);
    else if(entry.isFile()){
      const installed=resolve(packagePath,path==='electron.d.ts'?path:'dist/'+path);
      let installedHash;try{await access(installed);installedHash=await digest(installed);}catch{installedHash=null;}
      const archiveHash=await digest(file);result.files.push({path,archiveHash,installedHash,matching:archiveHash===installedHash});
    }
  }}
  await inspect(folder);
  const environment={...process.env};delete environment.ELECTRON_RUN_AS_NODE;
  const native=await run(resolve(folder,'electron.exe'),['--version'],{echo:false,env:environment,timeout:15000});
  result.runtimeChecks.push({kind:'fresh-matching-version-native',exitCode:native.exitCode,output:native.output});
  const node=await run(resolve(folder,'electron.exe'),['--version'],{echo:false,env:{...environment,ELECTRON_RUN_AS_NODE:'1'},timeout:15000});
  result.runtimeChecks.push({kind:'fresh-matching-version-node',exitCode:node.exitCode,output:node.output});
  result.result=native.exitCode===0&&result.files.every(f=>f.matching)?'passed':'incomplete';
}catch(error){result.reason=String(error);}
await writeFile(resolve(evidence,'electron-archive.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({result:result.result,archiveVerified:Boolean(result.archiveHash),files:result.files.length,mismatches:result.files.filter(f=>!f.matching).map(f=>f.path),runtimeChecks:result.runtimeChecks,evidence,reason:result.reason}));
process.exitCode=result.result==='passed'?0:2;
