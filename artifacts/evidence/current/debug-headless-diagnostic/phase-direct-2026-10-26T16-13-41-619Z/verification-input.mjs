import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import Fastify from "file:///F:/code/program/everyonecode/templates/fastify-backend/node_modules/fastify/fastify.js";
import { chromium } from "file:///F:/code/program/everyonecode/node_modules/playwright/index.mjs";
import { minimum } from './web.mjs'; import { clean } from './backend.mjs'; import { endpoint } from './android.mjs';
function phase(name){ console.log(JSON.stringify({phase:name,at:new Date().toISOString(),mode:process.argv[2]})); } phase('imports-ready'); process.on('exit',()=>phase('node-exit-before-browser-hooks')); const mode = process.argv[2], db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT NOT NULL)');
const app = Fastify(); app.post('/items', async (request,reply) => { const title = request.body.title; if(typeof title !== 'string' || title.trim().length < 2) return reply.code(400).send({error:'title too short'}); const value = mode === 'backend' ? clean(title) : title.trim(); const id = Number(db.prepare('INSERT INTO items(title) VALUES(?)').run(value).lastInsertRowid); return reply.code(201).send({id,title:value}); });
phase('fastify-created');app.get('/health', async () => ({ok:true})); await app.listen({host:'127.0.0.1',port:0});const base = 'http://127.0.0.1:'+app.server.address().port;
phase('fastify-listening');let browser, server;
try {
 if(mode==='web') {
  server = createServer(async (req,res) => {phase('frontend-request:'+req.url);if(req.url==='/client.mjs'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(new URL('./web.mjs',import.meta.url),'utf8'));return;} if(req.url==='/items'){let body='';for await(const part of req) body+=part;const r=await fetch(base+'/items',{method:'POST',headers:{'Content-Type':'application/json'},body});res.setHeader('Content-Type','application/json');res.statusCode=r.status;res.end(await r.text());return;}
  res.setHeader('Content-Type','text/html');res.end('<form><input aria-label="title" id="title"><button>Save</button><output id="result"></output></form><script type="module">import {minimum} from "/client.mjs";document.querySelector("form").onsubmit=async e=>{e.preventDefault();const title=document.querySelector("input").value;if(title.length<minimum){document.querySelector("output").value="invalid";return;}const r=await fetch("/items",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title})});document.querySelector("output").value=r.ok?"saved":"error";};</script>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  phase('headless-launch');browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});phase('headless-launched');process.on('exit',()=>phase('node-exit-after-browser-hooks'));const page=await browser.newPage();phase('page-created');page.on('pageerror',e=>phase('page-error:'+e.message));page.on('requestfailed',r=>phase('request-failed:'+r.url()));await page.goto('http://127.0.0.1:'+server.address().port);phase('goto-complete');await page.getByLabel('title').fill('valid');phase('input-filled');await page.getByRole('button',{name:'Save'}).click();phase('save-clicked');await page.waitForFunction(()=>['saved','invalid','error'].includes(document.querySelector('output').value));phase('terminal-observed');const actual=await page.locator('output').textContent(); phase('screenshot-start');await page.screenshot({path:'web-'+(minimum===2?'after':'before')+'.png'});phase('screenshot-complete');console.log(JSON.stringify({mode,actual,minimum}));assert.equal(actual,'saved');assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n,1);
 } else if(mode==='backend'||mode==='android') {
  const url=base+(mode==='android'?endpoint:'/items'), r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'valid'})}), body=await r.json();console.log(JSON.stringify({mode,url,status:r.status,body}));assert.equal(r.status,201);assert.equal(db.prepare('SELECT title FROM items').get().title,'valid');
 } else if(mode==='regression') {
  assert.equal((await fetch(base+'/health')).status,200);const bad=await fetch(base+'/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'x'})});assert.equal(bad.status,400);assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n,0);console.log('health and invalid input independently verified');
 } else throw Error('unknown verification');
} catch(error) {console.error(error);process.exitCode=1;} finally {
 // The assertion result is fixed before browser shutdown. An isolated Edge can
 // delay its close acknowledgement; the owning Windows Job Object still kills
 // all descendants when this verifier exits. Never turn that into a test pass.
 phase('cleanup-start');if(browser){let acknowledged=false;await Promise.race([browser.close().then(()=>{acknowledged=true;}).catch(e=>phase('browser-close-error:'+e.name)),new Promise(r=>setTimeout(r,1000))]);phase('browser-close-acknowledged:'+acknowledged);}
 phase('browser-close-complete');server?.closeAllConnections();if(server)await new Promise(r=>server.close(r));await app.close();db.close();
}
phase('cleanup-complete');process.exit(process.exitCode??0);
