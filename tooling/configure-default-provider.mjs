import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { root, start } from './process.mjs';
const require = createRequire(import.meta.url);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
console.log('Ready for provider JSON on private stdin; input is not echoed.');
let input=''; process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) { input+=chunk; if(/[\r\n]/.test(input) && input.trim())break; if(!input.trim())input=''; }
if (process.stdin.isTTY) process.stdin.setRawMode(false);
try { JSON.parse(input.trim()); } catch { input=''; throw Error('Invalid provider JSON; private input was not recorded'); }
console.log('Credential input accepted; starting Windows secure storage.');
const token=randomBytes(32).toString('hex'); let consumed=false;
const server=createServer((request,response)=>{
  if(consumed || request.method!=='POST' || request.headers.authorization!=='Bearer '+token){response.writeHead(403);response.end();return;}
  consumed=true;response.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});response.end(input.trim());input='';
});
await new Promise(accept=>server.listen(0,'127.0.0.1',accept));
const env={...process.env,EVERYONECODE_PROVIDER_SETUP_PORT:String(server.address().port),EVERYONECODE_PROVIDER_SETUP_TOKEN:token,NODE_USE_SYSTEM_CA:'1',NODE_USE_ENV_PROXY:'1'}; delete env.ELECTRON_RUN_AS_NODE;
const child=start(require('electron'),['tooling/configure-provider-electron.mjs'],{cwd:root,env,stdio:['pipe','pipe','pipe']});
child.stdin.end();
child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
child.once('exit',code=>{server.close();process.exitCode=code??1;});
