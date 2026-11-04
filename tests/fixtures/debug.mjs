import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contextFixture } from './context.mjs';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { DebugCenter, debugCommand } from '../../packages/debugger/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
export const broken = { web: "export const minimum = 20;\n", backend: "export function clean(title) { return title.trim().missingMethod(); }\n", android: "export const endpoint = '/item';\n" };
export const repaired = { web: "export const minimum = 2;\n", backend: "export function clean(title) { return title.trim(); }\n", android: "export const endpoint = '/items';\n" };
export async function debugFixture() {
  const f = await contextFixture();
  for (const kind of ['web', 'backend', 'android']) await writeFile(resolve(f.source, kind + '.mjs'), broken[kind]);
  const root = resolve('.'), verify = `import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import Fastify from ${JSON.stringify(pathToFileURL(resolve(root, 'templates/fastify-backend/node_modules/fastify/fastify.js')).href)};
import { chromium } from ${JSON.stringify(pathToFileURL(resolve(root, 'node_modules/playwright/index.mjs')).href)};
import { minimum } from './web.mjs'; import { clean } from './backend.mjs'; import { endpoint } from './android.mjs';
const phase = name => console.log(JSON.stringify({ verificationPhase: name, at: new Date().toISOString() }));
phase('imports-ready'); process.on('exit', () => phase('target-exit-hook-before-browser-hooks'));
const mode = process.argv[2], db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT NOT NULL)');
const app = Fastify(); app.post('/items', async (request,reply) => { const title = request.body.title; if(typeof title !== 'string' || title.trim().length < 2) return reply.code(400).send({error:'title too short'}); const value = mode === 'backend' ? clean(title) : title.trim(); const id = Number(db.prepare('INSERT INTO items(title) VALUES(?)').run(value).lastInsertRowid); return reply.code(201).send({id,title:value}); });
phase('backend-created');
app.get('/health', async () => ({ok:true})); await app.listen({host:'127.0.0.1',port:0});const base = 'http://127.0.0.1:'+app.server.address().port;
phase('backend-listening');
let browser, server;
try {
 if(mode==='web') {
  server = createServer(async (req,res) => {if(req.url==='/client.mjs'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(new URL('./web.mjs',import.meta.url),'utf8'));return;} if(req.url==='/items'){let body='';for await(const part of req) body+=part;const r=await fetch(base+'/items',{method:'POST',headers:{'Content-Type':'application/json'},body});res.setHeader('Content-Type','application/json');res.statusCode=r.status;res.end(await r.text());return;}
  res.setHeader('Content-Type','text/html');res.end('<form><input aria-label="title" id="title"><button>Save</button><output id="result"></output></form><script type="module">import {minimum} from "/client.mjs";document.querySelector("form").onsubmit=async e=>{e.preventDefault();const title=document.querySelector("input").value;if(title.length<minimum){document.querySelector("output").value="invalid";return;}const r=await fetch("/items",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title})});document.querySelector("output").value=r.ok?"saved":"error";};</script>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  phase('headless-launch-start');browser=await chromium.launch({channel:'msedge',headless:true});phase('headless-launch-complete');process.on('exit',()=>phase('target-exit-hook-after-browser-hooks'));const page=await browser.newPage();phase('page-created');phase('loopback-navigation-start');await page.goto('http://127.0.0.1:'+server.address().port);phase('loopback-navigation-complete');await page.getByLabel('title').fill('valid');phase('input-filled');await page.getByRole('button',{name:'Save'}).click();phase('submit-clicked');await page.waitForFunction(()=>['saved','invalid','error'].includes(document.querySelector('output').value));phase('actual-ui-terminal-observed');const actual=await page.locator('output').textContent();phase('screenshot-start');await page.screenshot({path:'web-'+(minimum===2?'after':'before')+'.png'});phase('screenshot-complete');console.log(JSON.stringify({mode,actual,minimum}));assert.equal(actual,'saved');assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n,1);phase('original-assertions-passed');
 } else if(mode==='backend'||mode==='android') {
  const url=base+(mode==='android'?endpoint:'/items'), r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'valid'})}), body=await r.json();console.log(JSON.stringify({mode,url,status:r.status,body}));assert.equal(r.status,201);assert.equal(db.prepare('SELECT title FROM items').get().title,'valid');
 } else if(mode==='regression') {
  assert.equal((await fetch(base+'/health')).status,200);const bad=await fetch(base+'/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'x'})});assert.equal(bad.status,400);assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n,0);console.log('health and invalid input independently verified');
 } else throw Error('unknown verification');
} catch(error) {console.error(error);process.exitCode=1;} finally {
 phase('cleanup-start');
 // The assertion result is fixed before browser shutdown. An isolated Edge can
 // delay its close acknowledgement; the owning Windows Job Object still kills
 // all descendants when this verifier exits. Never turn that into a test pass.
 if(browser){let acknowledged=false;await Promise.race([browser.close().then(()=>{acknowledged=true;}).catch(()=>{}),new Promise(r=>setTimeout(r,1000))]);phase(acknowledged?'browser-close-acknowledged':'browser-close-budget-reached');}
 server?.closeAllConnections();if(server)await new Promise(r=>server.close(r));phase('frontend-server-closed');await app.close();db.close();phase('cleanup-complete');
}
process.exit(process.exitCode??0);
`;
  await writeFile(resolve(f.source, 'verify.mjs'), verify);
  const runner = new JobRunner(f.database, { roots: [f.source], tools: { node: process.execPath } }), projects = new ProjectService(f.database, runner), changes = new ChangeSetService(projects, resolve(f.directory, 'storage/changesets')), debug = new DebugCenter(f.center, changes, resolve(f.directory, 'storage/debug'));
  const model = { providerId: createStableId(), modelId: 'explicit-protocol-fixture', endpointType: 'openai-chat', configVersion: 1 };
  const call = async (payload, trusted = false) => { const c = trusted ? { ...debugCommand(f.scope, { action: 'read' }), payload } : debugCommand(f.scope, Object.fromEntries(Object.entries(payload).filter(([,v]) => v !== undefined))), r = await debug.execute(c, f.scope, trusted); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join(';') || r.error.message); return r.value; };
  const prepare = async (kind = 'web', extra = {}) => { const target = f.feature.ref, ctx = await f.ready({ target, instruction: '排查所选功能的真实失败，保留无关代码与三端要求', budget: 100000 }); return call({ action: 'prepare', id: createStableId(), target, contextId: ctx.id, model, platform: kind === 'backend' ? 'web' : kind, name: kind + ' 实际缺陷', files: [kind + '.mjs'], verificationFiles: ['verify.mjs'], steps: '提交有效标题，期望成功保存，实际失败', environment: 'Windows / Edge / Fastify / SQLite；android模式仅为主机网络契约，不是原生证据', logs: '', request: '', screenDescription: '', reproduction: { name: '原复现 ' + kind, tool: 'node', argv: ['verify.mjs', kind], timeoutMs: 30000 }, regressions: [{ name: '健康与非法输入回归', tool: 'node', argv: ['verify.mjs', 'regression'], timeoutMs: 30000 }], ...extra }); };
  const action = async (id, payload) => { const v = await call({ action: 'read', id }); return call({ ...payload, id, expectedVersion: v.current.version }); };
  const settle = async id => { let v = await call({ action: 'read', id }); if (v.current.runs.length) await runner.settled(v.current.runs.at(-1).jobId); return call({ action: 'read', id }); };
  const output = (r, content = repaired[r.files[0].path.slice(0, -4)]) => ({ schemaVersion: 1, summary: '显式人工修复样本；不是模型生成验收', verification: ['重跑原命令，验证真实HTTP/SQLite及非法输入回归'], hypotheses: [{ description: '由实际失败断言定位局部规则/处理/地址缺陷', evidence: r.evidence.map(e => e.id), confidence: 'high' }], proposal: { schemaVersion: 1, name: r.name, files: [{ path: r.files[0].path, operation: 'update', baseHash: r.files[0].hash, content }], updates: [], dependencies: [], validations: [], externalEffects: [] } });
  const complete = async (id, value) => { await action(id, { action: 'generate' }); return call({ action: 'receive', id, state: 'completed', raw: JSON.stringify(value), reason: '显式协议输出，非真实模型' }, true); };
  await mkdir(resolve(f.directory, 'evidence'), { recursive: true });
  return { ...f, runner, projects, changes, debug, model, call, prepareDebug: prepare, debugAction: action, settle, output, complete, close: async () => { await projects.close(); await runner.close(); f.store.close(); } };
}
