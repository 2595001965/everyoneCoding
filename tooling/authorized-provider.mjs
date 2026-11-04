import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, start, run, stop } from './process.mjs';
import { authorizedCheckEnvironment, withoutAcceptanceSecrets } from './acceptance-environment.mjs';
const [action,...args]=process.argv.slice(2);
if(!['discover','default','diagnose','verify','wire','usage','scan-release','gateway'].includes(action))throw Error('Usage: node --use-system-ca --use-env-proxy tooling/authorized-provider.mjs discover|default <model>|diagnose|verify <check-id> <chat-model> [responses-model] [anthropic-model]|wire <model>|usage <request-id> <model>|scan-release <package-directory>|gateway <existing-authorized-config>');
const require=createRequire(import.meta.url),out=resolve(root,'artifacts/evidence/release-scope/2026-10-26');await mkdir(out,{recursive:true});
if(action==='default'||action==='diagnose'){
  const catalog=JSON.parse(await readFile(resolve(out,'provider-models.json'),'utf8'));
  if(action==='default'&&!catalog.models.includes(args[0]))throw Error('Choose a model returned by the authorized provider');
  let tested=false;
  if(args[1]){
    const report=JSON.parse(await readFile(resolve(args[1]),'utf8'));
    tested=report.results?.some(r=>r.endpoint==='openai-chat'&&r.result==='passed'&&r.model?.modelId===args[0]&&r.calls?.length===2&&r.calls.every(c=>c.state==='completed'));
    if(!tested)throw Error('Explicit capability configuration requires the successful same-model Chat tool receipt');
  }
  const env={...process.env,...(action==='diagnose'?{EVERYONECODE_SETUP_DIAGNOSE:'1'}:{EVERYONECODE_SETUP_DEFAULT_MODEL:args[0]}),...(tested?{EVERYONECODE_SETUP_VERIFIED_CHAT:'1'}:{})};delete env.ELECTRON_RUN_AS_NODE;
  const result=await run(require('electron'),['tooling/authorized-provider-electron.mjs'],{env,echo:false,timeout:60000});
  await writeFile(resolve(out,action==='diagnose'?'provider-native-diagnostic.json':'provider-default.json'),result.output);console.log(result.output);process.exitCode=result.exitCode;
}else{
  const token=randomBytes(32).toString('hex');let accept,rejectReady,received=false;
  const ready=new Promise((resolve,reject)=>{accept=resolve;rejectReady=reject;});
  const server=createServer(async(request,response)=>{
    if(received||request.method!=='POST'||request.headers.authorization!=='Bearer '+token){response.writeHead(403);response.end();return;}
    let text='';for await(const chunk of request){text+=chunk;if(text.length>20000){response.writeHead(413);response.end();return;}}
    received=true;accept(JSON.parse(text));response.writeHead(204);response.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,EVERYONECODE_PROVIDER_SETUP_PORT:String(server.address().port),EVERYONECODE_PROVIDER_SETUP_TOKEN:token};delete env.ELECTRON_RUN_AS_NODE;
  const child=start(require('electron'),['tooling/authorized-provider-electron.mjs'],{env});
  child.stderr.on('data',()=>{});
  child.once('exit',code=>{if(!received)rejectReady(Error('Windows credential bridge exited before delivery (code '+code+')'));});
  let config;
  try{
    config=await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Secure provider read timed out')),60000).unref())]);
    if(action==='discover'){
      const response=await fetch(config.baseUrl+'/models',{headers:{authorization:'Bearer '+config.key},redirect:'error',signal:AbortSignal.timeout(45000)});
      if(!response.ok)throw Error('Model discovery HTTP '+response.status);
      const value=await response.json(),models=[...new Set((value.data??[]).map(m=>m.id).filter(id=>typeof id==='string'&&id.length<=200))];
      const result={recordedAt:new Date().toISOString(),result:'passed',baseUrl:config.baseUrl,providerId:config.providerId,encryptedCredential:true,userDefault:config.userDefault,models};
      await writeFile(resolve(out,'provider-models.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
    }else if(action==='scan-release'){
      const directory=resolve(args[0]);const manifest=JSON.parse(await readFile(resolve(directory,'update.json'),'utf8'));
      if(manifest.product!=='EveryoneCode'||manifest.platform!=='win32-x64')throw Error('Expected a concrete EveryoneCode Windows package');
      const {inspectPublicPayload}=await import('./release/public-payload.mjs');const checked=await inspectPublicPayload(resolve(directory,'win-unpacked'),[config.key]);
      const result={recordedAt:new Date().toISOString(),result:checked.result,version:manifest.version,installerSha256:manifest.sha256,files:checked.files.length,knownAuthorizedCredentialPresent:false,privatePathsRejected:true,packageDirectory:directory};
      await writeFile(resolve(out,'known-credential-package-scan-'+manifest.version+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
    }else if(action==='usage'){
      const {queryHejuProviderUsage}=await import('./gateway-provider-usage.mjs');
      const result=await queryHejuProviderUsage(config.key,{requestId:args[0],modelId:args[1]});
      const evidence={recordedAt:new Date().toISOString(),...result,modelInvocations:0,ledgerWrites:0};
      await writeFile(resolve(out,'supplier-usage-'+args[0]+'.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence));process.exitCode=result.result==='found'?0:2;
    }else if(action==='gateway'){
      const {parseGatewayVerificationConfig}=await import('./gateway-verification-input.mjs');
      if(args.length<1||args.length>2||args[1]&&!['openai-chat','openai-responses','anthropic-messages'].includes(args[1]))throw Error('Gateway verification requires an existing authorized configuration file and optional endpoint');
      const channels=parseGatewayVerificationConfig(JSON.parse(await readFile(resolve(args[0]),'utf8')));
      if(channels.some(channel=>channel.baseUrl.replace(/\/$/,'')!==config.baseUrl.replace(/\/$/,'')||!/^EVERYONECODE_[A-Z0-9_]+_KEY$/.test(channel.keyEnvironment)))throw Error('Gateway channel must use the authorized provider origin and a dedicated credential variable');
      const childEnv={...withoutAcceptanceSecrets(process.env),NODE_USE_SYSTEM_CA:'1',NODE_USE_ENV_PROXY:'1'};
      for(const channel of channels)childEnv[channel.keyEnvironment]=config.key;
      const result=await run(process.execPath,['--use-system-ca','--use-env-proxy','tooling/verify-gateway-external.mjs','--config',resolve(args[0]),...(args[1]?['--endpoint',args[1]]:[]),'--strict'],{env:childEnv,echo:false,timeout:1200000});
      console.log(result.output.replaceAll(config.key,'[REDACTED]'));process.exitCode=result.exitCode;
    }else if(action==='wire'){
      const anthropic=args[1]==='anthropic',prefix=anthropic?'EVERYONECODE_ANTHROPIC':'EVERYONECODE_OPENAI_RESPONSES';
      const childEnv={...withoutAcceptanceSecrets(process.env),NODE_USE_SYSTEM_CA:'1',NODE_USE_ENV_PROXY:'1',[prefix+'_KEY']:config.key,[prefix+'_MODEL']:args[0],[prefix+'_BASE_URL']:config.baseUrl,...(args[1]==='phases'?{EVERYONECODE_CAPTURE_PHASES:'1'}:{})};
      const result=await run(process.execPath,['--use-system-ca','--use-env-proxy',anthropic?'tooling/capture-anthropic-wire.mjs':'tooling/capture-responses-wire.mjs'],{env:childEnv,echo:false,timeout:180000});console.log(result.output.replaceAll(config.key,'[REDACTED]'));process.exitCode=result.exitCode;
    }else{
      const allowed=new Set(['provider.openai','provider.anthropic','agent.tools','memory.extraction','implementation.model','api.model','debug.model','skills.real','workflow.model','agents.real']);
      if(!allowed.has(args[0])||!args[1])throw Error('Select an explicitly supported real acceptance check and model');
      const childEnv=authorizedCheckEnvironment(process.env,args[0],config,{chat:args[1],responses:args[2],anthropic:args[3]});
      const result=await run(process.execPath,['--use-system-ca','--use-env-proxy','tooling/verify-release.mjs','full','--check='+args[0]],{env:childEnv,timeout:args[0]==='debug.model'?3900000:1800000,echo:false});
      console.log(result.output.replaceAll(config.key,'[REDACTED]'));process.exitCode=result.exitCode;
    }
  }catch(error){console.error(JSON.stringify({result:'failed',message:config?.key?String(error).replaceAll(config.key,'[REDACTED]'):String(error),code:error.cause?.code??null}));process.exitCode=1;}
  finally{if(config)config.key=undefined;server.close();if(child.exitCode===null)await stop(child);}
}
