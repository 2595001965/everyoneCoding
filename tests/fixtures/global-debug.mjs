import { createServer } from 'node:http';
import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { debugFixture, repaired } from './debug.mjs';
import { GlobalDebugCenter } from '../../packages/debugger/dist/global/index.js';
import { globalCommand, categories } from '../../packages/debugger/dist/global/protocol.js';
import { apiCommand } from '../../packages/api-index/dist/protocol.js';
import { createStableId } from '../../packages/domain/dist/index.js';
export async function globalFixture() {
  const f = await debugFixture(), requests = [], server = createServer((req, res) => { requests.push(req.url); res.setHeader('Content-Type', 'application/json'); if (req.url === '/items') res.end(JSON.stringify({ items: ['real item'] })); else if (req.url === '/health') res.end(JSON.stringify({ ok: true })); else { res.statusCode = 404; res.end(JSON.stringify({ error: 'route not found' })); } });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
  const webScript = await readFile(resolve(f.source, 'verify.mjs'), 'utf8');
  await writeFile(resolve(f.source, 'verify.mjs'), webScript.replace("path:'web-'+", 'path:' + JSON.stringify(resolve(f.directory, 'evidence')) + "+'/web-'+"));
  const badClient = `export async function load() { return fetch('${origin}/missing'); }\n`, goodClient = badClient.replace('/missing', '/items');
  await writeFile(resolve(f.source, 'client.ts'), badClient);
  await writeFile(resolve(f.source, 'service.ts'), "import Fastify from 'fastify'; const app = Fastify(); app.get('/items', async () => ({items:['real item']})); app.get('/health', async () => ({ok:true}));\n");
  await writeFile(resolve(f.source, 'config.json'), '{"port":-1}\n');
  const script = `import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import{load}from'./client.ts';const mode=process.argv[2];if(mode==='interface'){const r=await load();console.log('actual HTTP',r.status);assert.equal(r.status,200);assert.deepEqual((await r.json()).items,['real item']);}else if(mode==='config'){const config=JSON.parse(await readFile('config.json','utf8'));console.log('actual config port',config.port);assert.ok(Number.isInteger(config.port)&&config.port>0&&config.port<65536);}else{const r=await fetch('${origin}/health');assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true});console.log('independent health regression',mode);}`;
  await writeFile(resolve(f.source, 'verify-global.mjs'), script);
  // A real source binding supplies a stable object edge; display names never match it.
  const e = f.store.get(f.scope, { kind: 'element', stableId: f.element.ref.stableId }).entity;
  f.store.save(f.scope, { entity: { ...e, ref: { ...e.ref, version: e.ref.version + 1 }, source: { ...e.source, path: 'client.ts', revision: createHash('sha256').update(badClient).digest('hex'), anchor: 'load' } }, expectedVersion: e.ref.version });
  const global = new GlobalDebugCenter(f.debug, resolve(f.directory, 'storage/global-debug')); await global.api.refresh(f.scope);
  const apiv = await global.api.view(f.scope), saved = await global.api.execute(apiCommand(f.scope, { action: 'settings', expectedGeneration: apiv.generation, settings: { backendOrigin: origin, frontendOrigin: origin, backendFile: 'service.ts' } }), f.scope); if (!saved.ok) throw Error(JSON.stringify(saved.error));
  const paths = { frontend: ['web.mjs'], interfaces: ['client.ts'], configuration: ['config.json'] };
  const checks = Object.entries(paths).flatMap(([category, files]) => ['reproduction', 'regression'].map(purpose => ({ key: category + '-' + purpose, category, purpose, paths: files,
    command: { name: category + ' ' + purpose, tool: 'node', argv: category === 'frontend' ? ['verify.mjs', purpose === 'reproduction' ? 'web' : 'regression'] : ['verify-global.mjs', purpose === 'reproduction' ? category === 'interfaces' ? 'interface' : 'config' : category + '-regression'], timeoutMs: 30000 } })));
  const plan = { name: '页面 / 接口 / 配置真实复合缺陷', environment: 'test', regions: categories.map(category => ({ category, available: Boolean(paths[category]), reason: paths[category] ? '隔离真实运行与独立回归' : category === 'ios' ? '没有认证Apple Runner；未检查' : category === 'android' ? '本轮未启动原生设备；未检查' : '未配置本区域检查；未检查' })), verificationFiles: ['verify.mjs', 'verify-global.mjs'], checks };
  const call = async request => { const result = await global.execute(globalCommand(f.scope, request), f.scope); if (!result.ok) throw Error(result.error.issues?.map(i => i.message).join(';') || result.error.message); return result.value; };
  const action = async (id, operation, extra = {}) => { const v = await call({ operation: 'read', id }); return call({ operation, id, expectedVersion: v.current.version, ...extra }); };
  const settle = async id => {
    const initial = await call({ operation: 'read', id });
    // A round executes its declared checks sequentially. Await each actual Job
    // rather than assuming all commands, browser startup and cleanup fit inside
    // the old unrelated 30-second polling window.
    const deadline = Date.now() + initial.current.plan.checks.reduce((sum, check) => sum + check.command.timeoutMs, 0) + 5000;
    while (Date.now() < deadline) {
      const view = await call({ operation: 'read', id }), round = view.current.rounds.at(-1);
      if (round.state !== 'running') return view;
      const job = round.checks.at(-1), actual = job && f.runner.store.get(f.scope, job.jobId);
      if (actual && ['queued', 'running'].includes(actual.state)) await f.runner.settled(job.jobId);
      else await new Promise(resolveNext => setTimeout(resolveNext, 25));
    }
    throw Error('global checks exceeded their declared sequential command budgets');
  };
  const contents = { 'web.mjs': repaired.web, 'client.ts': goodClient, 'config.json': '{"port":3000}\n' };
  const proposal = async (v, key) => { const finding = v.current.findings.find(f => f.key === key); const path = finding.paths[0], content = await readFile(resolve(f.source, path)); return { schemaVersion: 1, name: '人工审阅修复 ' + finding.title, files: [{ path, operation: 'update', baseHash: createHash('sha256').update(content).digest('hex'), content: contents[path] }], updates: [], dependencies: [], validations: [], externalEffects: [] }; };
  const closeServer = () => new Promise(r => server.close(r));
  return { ...f, global, globalCall: call, globalAction: action, globalSettle: settle, plan, contents, proposal, requests, prepareGlobal: () => call({ operation: 'prepare', id: createStableId(), plan }), closeStorage: f.close, closeServer, close: async () => { await f.close(); await closeServer(); } };
}
