import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { debugFixture } from '../../../../tests/fixtures/debug.mjs';
const direct = process.argv.includes('--direct-loopback');
const out = resolve('artifacts/evidence/current/debug-headless-diagnostic/phase-' + (direct ? 'direct-' : '') + new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(out);
const f = await debugFixture(); let original = await readFile(resolve(f.source, 'verify.mjs'), 'utf8'), current = original;
const changes = [
  ['const mode = process.argv[2]', "function phase(name){ console.log(JSON.stringify({phase:name,at:new Date().toISOString(),mode:process.argv[2]})); } phase('imports-ready'); process.on('exit',()=>phase('node-exit-before-browser-hooks')); const mode = process.argv[2]"],
  ["app.get('/health'", "phase('fastify-created');app.get('/health'"],
  ["let browser, server;", "phase('fastify-listening');let browser, server;"],
  ["createServer(async (req,res) => {", "createServer(async (req,res) => {phase('frontend-request:'+req.url);"],
  ["browser=await chromium.launch", "phase('headless-launch');browser=await chromium.launch"],
  [";const page=await browser.newPage();", ";phase('headless-launched');process.on('exit',()=>phase('node-exit-after-browser-hooks'));const page=await browser.newPage();phase('page-created');page.on('pageerror',e=>phase('page-error:'+e.message));page.on('requestfailed',r=>phase('request-failed:'+r.url()));"],
  ["await page.getByLabel('title')", "phase('goto-complete');await page.getByLabel('title')"],
  ["await page.getByRole('button'", "phase('input-filled');await page.getByRole('button'"],
  ["await page.waitForFunction", "phase('save-clicked');await page.waitForFunction"],
  ["const actual=await page.locator", "phase('terminal-observed');const actual=await page.locator"],
  ["await page.screenshot", "phase('screenshot-start');await page.screenshot"],
  ["console.log(JSON.stringify({mode,actual,minimum}))", "phase('screenshot-complete');console.log(JSON.stringify({mode,actual,minimum}))"],
  ["if(browser)await Promise.race", "phase('cleanup-start');if(browser)await Promise.race"],
  ["if(browser)await Promise.race([browser.close().catch(()=>{}),new Promise(r=>setTimeout(r,1000))]);", "if(browser){let acknowledged=false;await Promise.race([browser.close().then(()=>{acknowledged=true;}).catch(e=>phase('browser-close-error:'+e.name)),new Promise(r=>setTimeout(r,1000))]);phase('browser-close-acknowledged:'+acknowledged);}"],
  ["server?.closeAllConnections();", "phase('browser-close-complete');server?.closeAllConnections();"],
  ["process.exit(process.exitCode??0);", "phase('cleanup-complete');process.exit(process.exitCode??0);"]
];
for (const [before, after] of changes) { if (!current.includes(before)) throw Error('Diagnostic insertion point missing: ' + before); current = current.replace(before, after); }
if (direct) current = current.replace("channel:'msedge',headless:true", "channel:'msedge',headless:true,args:['--no-proxy-server']");
await writeFile(resolve(f.source, 'verify.mjs'), current); await writeFile(resolve(out, 'verification-input.mjs'), current);
let result;
try {
 let view = await f.prepareDebug('web'), id = view.current.id; await f.debugAction(id, {action:'reproduce'}); view = await f.settle(id);
 await writeFile(resolve(out, 'before.json'), JSON.stringify(view,null,2));
 if (view.current.state === 'reproduced') { await f.complete(id, f.output(view.current)); await f.debugAction(id,{action:'draft',checks:[]}); await f.debugAction(id,{action:'apply'}); await f.debugAction(id,{action:'verify'}); view = await f.settle(id); await writeFile(resolve(out,'after.json'),JSON.stringify(view,null,2)); }
 const jobs=f.runner.list(f.scope),events=jobs.flatMap(job=>f.runner.events(f.scope,job.spec.jobId));result={recordedAt:new Date().toISOString(),directory:f.directory,source:f.source,state:view.current.state,status:view.status,jobs,events,headless:true,nativeAndroid:'not_run',fixtureOnlyInstrumentation:true,productionModified:false};
 await writeFile(resolve(out,'jobs.json'),JSON.stringify(result,null,2)); console.log(JSON.stringify({out,directory:f.directory,state:result.state,status:result.status,phases:events.filter(e=>e.kind==='log').map(e=>e.payload.text).join('').slice(-7000)}));
 if(view.status!=='resolved')process.exitCode=1;
}finally{await f.close();}
