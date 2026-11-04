import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, cp, readdir, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron, chromium } from 'playwright';
import { implementationFixture } from '../tests/fixtures/implementation.mjs';
import { ProviderRepository } from '../packages/providers/dist/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { implementationCommand } from '../packages/implementation-engine/dist/protocol.js';
import { contextCommand } from '../packages/context/dist/protocol.js';
import { plannerCommand } from '../packages/planner/dist/protocol.js';
import { apiCommand } from '../packages/api-index/dist/protocol.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { root, pnpmCommand, run, start, stop } from './process.mjs';
import { generatedProcessEnvironment, withoutAcceptanceSecrets } from './acceptance-environment.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T038/external/' + new Date().toISOString().replaceAll(':', '-')); await mkdir(evidence, { recursive: true });
if (process.env.EVERYONECODE_IMPLEMENTATION_RESUME) {
  const { continueImplementationProduct } = await import('./implementation-product-continuation.mjs');
  process.exit(await continueImplementationProduct(process.env.EVERYONECODE_IMPLEMENTATION_RESUME, evidence));
}
let credential = process.env.T038_MODEL_KEY; delete process.env.T038_MODEL_KEY;
const config = { baseUrl: process.env.T038_BASE_URL, modelId: process.env.T038_MODEL, endpoint: process.env.T038_ENDPOINT };
if (!credential || !config.baseUrl || !config.modelId || !['openai-responses', 'openai-chat', 'anthropic-messages'].includes(config.endpoint)) { await writeFile(resolve(evidence, 'external.json'), JSON.stringify({ result: 'not_run', reason: 'Provide T038_BASE_URL, T038_MODEL, T038_ENDPOINT and process-only T038_MODEL_KEY; do not put credentials in artifacts', releaseReady: false }, null, 2)); process.exit(process.argv.includes('--strict-external') ? 2 : 0); }
const paths = ['backend/routes.mjs', 'backend/service.mjs', 'backend/repository.mjs', 'web/src/api.ts', 'web/src/App.tsx', 'mobile/lib/submit.dart'];
const f = await implementationFixture(paths), repository = new ProviderRepository(f.store), checks = [];
let app, page, business, vite, browser, output = '', serverLog = '', viteLog = '', receiptId, modelRequests = 0, current, fixtureClosed = false;
const packageEnvironment = {};
const panel = () => page.getByRole('region', { name: '前后端实施引擎', exact: true });
async function engine(payload) { const r = await page.evaluate(c => window.everyonecode.implementation(c), implementationCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function provider(payload) { const r = await page.evaluate(c => window.everyonecode.providers(c), { ...implementationCommand(f.scope, { action: 'read' }), name: 'providers.execute', payload }); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function until(work, timeout = 120000) { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { const v = await work(); if (v) return v; } catch (e) { if(e.fatal)throw e;last = String(e); } await new Promise(r => setTimeout(r, 1200)); } throw new Error('Acceptance wait expired: ' + (last ?? 'no result')); }
async function save(path, data) { await mkdir(resolve(f.source, path, '..'), { recursive: true }); await writeFile(resolve(f.source, path), data); }
async function command(name, args, cwd = f.source, env = {}) { const result = await run(args[0], args.slice(1), { cwd, env: { ...generatedProcessEnvironment(process.env, env), ...packageEnvironment }, timeout: 600000, echo: false }); await writeFile(resolve(evidence, name + '.log'), result.output); checks.push({ name, result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode }); assert.equal(result.exitCode, 0, name + ': ' + result.output.slice(-1500)); }
const rules = '授权隔离验收样例：单用户本地事项，无支付/生产部署。POST /items 接受JSON {title:string}，trim后长度2..80，空白/短标题返回400或422且不入库；创建返回201及{id:number,title:string,status:"open"}，GET /items从SQLite实际读取数组。源目录原有behavior.mjs和server.ts是不相关功能，不得修改。数据库明确使用运行环境 Node 24.21.0 内置 node:sqlite 的 DatabaseSync，已可用，不添加其他 SQLite 驱动依赖。需要独立路由/服务/SQLite数据访问，不能固定响应、内存数组或空函数。已有启动器backend/main.mjs导入 registerRoutes(app,{databasePath})，routes.mjs必须导出该异步函数，关闭app时关闭数据库；由service.mjs执行业务校验，由repository.mjs真正持久化。主服务已配置开发CORS。Web api.ts导出 createItem(baseUrl:string,title:string):Promise<{id:number;title:string;status:string}>；App.tsx默认导出App，用import.meta.env.VITE_API_URL，输入标签“标题”、提交按钮“创建事项”，成功显示返回title；失败保留输入并显示错误。移动submit.dart导出 SubmissionApp({required String baseUrl}) Widget及顶层 Future<Map<String,dynamic>> createItem(String baseUrl,String title)，使用dart:io实际HTTP，同一文件绑定Android；MaterialApp中输入TextField Key("title")、按钮Key("submit")、结果Text Key("result")，成功显示返回title，失败保留输入。移动main.dart已导入该文件。Web与Android不能回退mock。只生成审核的六个文件，所有产物为create，因为当前均不存在。只返回规定JSON，questions无缺失规则时为空。';
const bindingRules = ' routes是本任务跨端提交接口的契约描述，仅列POST /items；GET /items仍须实现供独立后端验收。该POST的bindings准确为[{target:"web",path:"web/src/api.ts"},{target:"android",path:"mobile/lib/submit.dart"}]。每个path必须是单个审核文件的原样相对路径，不能用“和”、逗号等拼接多个路径。不要把没有UI调用的验收用GET路由列为缺少bindings的跨端提交契约。';
try {
  await save('package.json', JSON.stringify({ name: 'everyonecode-t038-actual', private: true, type: 'module', dependencies: { fastify: '5.12.5', react: '19.3.0', 'react-dom': '19.3.0' }, devDependencies: { '@types/react': '19.3.0', '@types/react-dom': '19.3.0', typescript: '6.0.3', vite: '8.3.4' } }));
  await save('backend/main.mjs', "import Fastify from 'fastify'; import {resolve} from 'node:path'; import {registerRoutes} from './routes.mjs'; const app=Fastify(); app.addHook('onRequest',async(req,reply)=>{reply.header('access-control-allow-origin','*').header('access-control-allow-headers','content-type');if(req.method==='OPTIONS')return reply.code(204).send();}); app.get('/health/live',async()=>({uptime:process.uptime()})); await registerRoutes(app,{databasePath:resolve('items.sqlite')}); await app.listen({host:'127.0.0.1',port:43138}); console.log('T038_BUSINESS_READY'); for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)));\n");
  await save('web/index.html', '<html><head><meta charset="UTF-8"><title>T038 actual generated client</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>');
  await save('web/src/main.tsx', "import React from 'react';import{createRoot}from'react-dom/client';import App from './App';createRoot(document.getElementById('root')!).render(<App/>);\n");
  await save('web/src/vite-env.d.ts', '/// <reference types="vite/client" />\n'); await save('web/tsconfig.json', await readFile(resolve(root, 'templates/react-web/tsconfig.json')));
  await cp(resolve(root, 'templates/flutter-app'), resolve(f.source, 'mobile'), { recursive: true, filter: p => !p.split(/[\\/]/).some(n => ['.dart_tool', 'build', 'node_modules', '.git'].includes(n)) });
  await save('mobile/lib/main.dart', "import 'package:flutter/material.dart';import 'submit.dart';void main()=>runApp(const SubmissionApp(baseUrl:String.fromEnvironment('BUSINESS_URL',defaultValue:'http://10.0.2.2:43138')));\n");
  let v = await f.planCall({ action: 'read', id: f.planId }), draft = structuredClone(v.current.state.draft); draft.tasks[0].targets = ['web', 'android']; draft.tasks[0].goal = '选中事项表单按钮，生成独立真实持久后端与Web/Flutter Android目标绑定'; await f.action(f.planId, { action: 'save', draft }); await f.action(f.planId, { action: 'approve' }); await f.action(f.planId, { action: 'task', taskId: f.task.id, operation: 'start' });
  const p = repository.execute(f.scope, { action: 'save-provider', name: '本次已授权真实验收渠道', source: 'direct', endpointTypes: [config.endpoint], expectedVersion: 0, settings: { schemaVersion: 1, baseUrl: config.baseUrl, authentication: config.endpoint === 'anthropic-messages' ? 'api-key' : 'bearer', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 16000, ...(config.endpoint === 'anthropic-messages' ? { anthropicVersion: '2023-06-01' } : {}) } } }).providers[0];
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'unknown', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  repository.execute(f.scope, { action: 'save-model', name: config.modelId, modelId: config.modelId, providerId: p.ref.stableId, endpointType: config.endpoint, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '本次未提供供应商权威上下文上限，不补值' }, settings });
  await f.close(); fixtureClosed = true;
  const env = { ...withoutAcceptanceSecrets(process.env), EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000);
  await app.evaluate(() => { const tls = process.getBuiltinModule('node:tls'); tls.setDefaultCACertificates([...tls.getCACertificates('bundled'), ...tls.getCACertificates('system')]); });
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  const c = { ...implementationCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor();
  await provider({ action: 'write-credential', providerId: p.ref.stableId, expectedVersion: p.ref.version, secret: credential });
  const providerState = await provider({ action: 'read' }), model = (providerState.view ?? providerState).models[0].model;
  const saved = await page.evaluate(() => window.everyonecode.storage()), target = saved.records.find(r => r.entity.ref.kind === 'task' && r.entity.ref.stableId === f.task.id).entity.ref;
  // Finish actual source indexing before freezing context. The background index
  // legitimately changes project data and must not race a frozen source view.
  await until(async () => { const r = await page.evaluate(c => window.everyonecode.api(c), apiCommand(f.scope, { action: 'read' })); assert.equal(r.ok, true, JSON.stringify(r.error)); return !r.value.busy; }, 120000);
  const apiRefresh = await page.evaluate(c => window.everyonecode.api(c), apiCommand(f.scope, { action: 'refresh', force: true }));
  // Another real background refresh may acquire the scan between read/refresh.
  // Await that scan's completed result; all other conflicts remain failures.
  assert.ok(apiRefresh.ok || apiRefresh.error?.code === 'CONFLICT' && apiRefresh.error.issues?.some(issue => issue.path === '$.job' && issue.message === '接口扫描已在运行，读取进度或取消'), JSON.stringify(apiRefresh.error));
  await until(async () => { const r = await page.evaluate(c => window.everyonecode.api(c), apiCommand(f.scope, { action: 'read' })); return r.ok && !r.value.busy && !r.value.stale ? r.value : undefined; }, 120000);
  const options = { instruction: '实施已确认事项表单按钮的Web/Android真实提交；按业务规则中的精确导出和UI约定生成可运行源码，保留无关代码和Web/Android范围。', target, query: '', budget: 200000, reservedOutput: 16000, add: [], pin: [], exclude: [], decisions: [] };
  async function context(payload) { const r = await page.evaluate(c => window.everyonecode.context(c), contextCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value.current; }
  let fixed = await context({ action: 'prepare', id: createStableId(), options }); if (fixed.status !== 'ready') fixed = await context({ action: 'prepare', id: createStableId(), options: { ...options, decisions: fixed.decisions.map(d => ({ source: d.source, choice: 'keep-source' })) } }); assert.equal(fixed.status, 'ready');
  const planResult = await page.evaluate(c => window.everyonecode.planner(c), plannerCommand(f.scope, { action: 'read', id: f.planId })); assert.equal(planResult.ok, true);
  const scaffoldPaths = ['package.json', 'behavior.mjs', 'server.ts', 'backend/main.mjs', 'web/index.html', 'web/src/main.tsx', 'web/src/vite-env.d.ts', 'web/tsconfig.json', 'mobile/lib/main.dart', 'mobile/pubspec.yaml', 'mobile/android/app/src/main/AndroidManifest.xml'];
  const scaffold = await Promise.all(scaffoldPaths.map(async path => { const bytes = await readFile(resolve(f.source, path)); return { path, sha256: createHash('sha256').update(bytes).digest('hex'), content: bytes.toString('utf8') }; }));
  await writeFile(resolve(evidence, 'read-only-scaffold.json'), JSON.stringify(scaffold, null, 2));
  const completeRules = rules + bindingRules + '\n以下是本验收工程实际已存在、只供读取且不可修改的支撑文件；不是待生成文件。原生本地HTTP许可由验收运行器在独立副本中配置，移动源码使用dart:io不需额外依赖，不要求模型修改Android平台配置。支撑文件原文与哈希：\n' + JSON.stringify(scaffold);
  assert.ok(completeRules.length <= 20000, 'Actual scaffold must fit the reviewed business-rule contract without truncation');
  receiptId = createStableId(); await engine({ action: 'prepare', id: receiptId, planId: f.planId, expectedPlanVersion: planResult.value.current.ref.version, taskId: f.task.id, contextId: fixed.id, model, backend: 'required', rules: completeRules, backendFiles: paths.slice(0, 3) });
  await writeFile(resolve(evidence, 'request-intent.json'), JSON.stringify({ source: f.source, directory: f.directory, database: f.database, scope: f.scope, planId: f.planId, taskId: f.task.id, receiptId, paths }, null, 2));
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '实施计划', exact: true }).click();
  const plan = page.getByRole('region', { name: '实施计划与进度', exact: true }); await plan.getByRole('button', { name: '读取计划与来源', exact: true }).click(); await plan.getByLabel('已保存实施计划', { exact: true }).selectOption(f.planId); await panel().getByRole('button', { name: '读取实施记录与模型', exact: true }).click(); await panel().getByLabel('历史实施', { exact: true }).selectOption(receiptId);
  await panel().getByRole('button', { name: '使用真实模型生成代码', exact: true }).click(); modelRequests++;
  current = await until(async () => { const v = await engine({ action: 'read', id: receiptId }); if(!['prepared','running'].includes(v.current.state))return v; const alert = panel().getByRole('alert'); if(v.current.state==='prepared'&&await alert.count())throw Object.assign(Error(await alert.innerText()),{fatal:true}); return undefined; }, 300000);
  await writeFile(resolve(evidence, 'model-receipt.json'), JSON.stringify(current, null, 2));
  const originalCall = await provider({ action: (config.endpoint === 'anthropic-messages' ? 'anthropic' : 'openai') + '-read', logicalRequestId: receiptId }); await writeFile(resolve(evidence, 'actual-model-call.json'), JSON.stringify(originalCall, null, 2));
  assert.equal(current.current.state, 'review', current.current.reason); output = current.current.raw;
  await panel().getByRole('heading', { name: /^待审阅 ·/ }).waitFor(); await panel().getByRole('heading', { name: /^待审阅 ·/ }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, 'real-model-output.png') });
  await panel().getByLabel('实施验证命令JSON').fill(JSON.stringify(paths.filter(p => p.endsWith('.mjs')).map(path => ({ name: '实际生成文件语法 ' + path, tool: 'node', argv: ['--check', path], timeoutMs: 10000 }))));
  await panel().getByRole('button', { name: '保存实施变更集', exact: true }).click(); await panel().getByRole('heading', { name: /^变更集待应用 ·/ }).waitFor(); await panel().getByRole('button', { name: '应用实施变更集并关联计划', exact: true }).click(); await panel().getByRole('heading', { name: /^已应用，验收另列 ·/ }).waitFor(); current = await engine({ action: 'read', id: receiptId }); assert.equal(current.plan.current.progress.accepted, 0); checks.push({ name: 'real-model-via-Electron-provider-host-and-ChangeSet-application', result: 'passed', receiptId, changeId: current.current.changeId });
  const record = await provider({ action: (config.endpoint === 'anthropic-messages' ? 'anthropic' : 'openai') + '-read', logicalRequestId: receiptId }); await writeFile(resolve(evidence, 'actual-model-call.json'), JSON.stringify(record, null, 2));
  for (const file of scaffold) assert.equal(createHash('sha256').update(await readFile(resolve(f.source, file.path))).digest('hex'), file.sha256, 'Unselected scaffold changed: ' + file.path);
  checks.push({ name: 'all-read-only-scaffolds-and-unrelated-business-byte-identical-after-ChangeSet', result: 'passed', files: scaffold.map(({ path, sha256 }) => ({ path, sha256 })) });
  for (const [key, name] of [['NPM_CONFIG_USERCONFIG', 'empty-user.npmrc'], ['NPM_CONFIG_GLOBALCONFIG', 'empty-global.npmrc']]) { const path = resolve(evidence, name); await writeFile(path, '', { flag: 'wx' }); packageEnvironment[key] = path; }
  await command('install-generated-project', [...pnpmCommand(), 'install', '--ignore-workspace', '--ignore-scripts', '--registry=https://registry.npmjs.org']);
  await command('web-typecheck', [process.execPath, resolve(f.source, 'node_modules/typescript/bin/tsc'), '-p', 'web']);
  await command('web-build', [process.execPath, resolve(f.source, 'node_modules/vite/bin/vite.js'), 'build', 'web']);
  business = start(process.execPath, ['backend/main.mjs'], { cwd: f.source, env: generatedProcessEnvironment(process.env) }); business.stdout.on('data', b => { serverLog += b; }); business.stderr.on('data', b => { serverLog += b; });
  await until(async () => serverLog.includes('T038_BUSINESS_READY') && (await fetch('http://127.0.0.1:43138/health/live')).ok, 30000);
  vite = start(process.execPath, [resolve(f.source, 'node_modules/vite/bin/vite.js'), 'web', '--host', '127.0.0.1', '--port', '43139', '--strictPort'], { cwd: f.source, env: generatedProcessEnvironment(process.env, { VITE_API_URL: 'http://127.0.0.1:43138' }) }); vite.stdout.on('data', b => { viteLog += b; }); vite.stderr.on('data', b => { viteLog += b; }); await until(async () => (await fetch('http://127.0.0.1:43139')).ok, 30000);
  browser = await chromium.launch({ channel: 'msedge' }); const web = await browser.newPage(); await web.goto('http://127.0.0.1:43139'); await web.getByLabel('标题', { exact: true }).fill('T038真实模型生成后提交');
  const submitted = web.waitForResponse(response => response.url() === 'http://127.0.0.1:43138/items' && response.request().method() === 'POST');
  await web.getByRole('button', { name: '创建事项', exact: true }).click(); const response = await submitted; assert.equal(response.status(), 201); assert.equal((await response.json()).title, 'T038真实模型生成后提交');
  await web.getByRole('status').filter({ hasText: 'T038真实模型生成后提交' }).waitFor();
  let items = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.ok(items.some(i => i.title === 'T038真实模型生成后提交')); const count = items.length;
  const bad = await fetch('http://127.0.0.1:43138/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'x' }) }); assert.ok([400, 422].includes(bad.status)); assert.equal((await (await fetch('http://127.0.0.1:43138/items')).json()).length, count);
  await web.screenshot({ path: resolve(evidence, 'actual-generated-web-submit.png') }); checks.push({ name: 'real-generated-React-form-POST-SQLite-read-and-invalid-title-no-write', result: 'passed', records: items });
  await stop(business); business = undefined; business = start(process.execPath, ['backend/main.mjs'], { cwd: f.source, env: generatedProcessEnvironment(process.env) }); serverLog = ''; business.stdout.on('data', b => { serverLog += b; }); business.stderr.on('data', b => { serverLog += b; }); await until(async () => serverLog.includes('T038_BUSINESS_READY') && (await fetch('http://127.0.0.1:43138/health/live')).ok, 30000); items = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.equal(items.length, count); checks.push({ name: 'generated-backend-process-restart-retains-SQLite-items', result: 'passed' });
  const files = await Promise.all(paths.map(async path => ({ path, sha256: createHash('sha256').update(await readFile(resolve(f.source, path))).digest('hex') })));
  await writeFile(resolve(evidence, 'actual-products.json'), JSON.stringify({ source: f.source, directory: f.directory, database: f.database, scope: f.scope, planId: f.planId, taskId: f.task.id, receiptId, changeId: current.current.changeId, paths, files }, null, 2));
} catch (e) { process.exitCode = 1; checks.push({ name: 'external-failure', result: 'failed', reason: String(e).replaceAll(credential, '[REDACTED]') }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), (await page.locator('body').innerText()).replaceAll(credential, '[REDACTED]')).catch(() => {}); console.log('T038 real acceptance failed; inspect redacted external.json and original request ID'); }
finally {
  await browser?.close(); if (vite) await stop(vite); if (business) await stop(business);
  if (app) { try { const v = await provider({ action: 'read' }); const p = (v.view ?? v).providers.find(p => p.name === '本次已授权真实验收渠道'); if (p?.credentialRef) await provider({ action: 'clear-credential', providerId: p.ref.stableId, expectedVersion: p.ref.version }); } catch { /* Keep any encrypted credential recoverable, never print it. */ } await app.close(); }
  const secretDirectory = resolve(f.directory, 'secrets/providers'); for (const name of await readdir(secretDirectory).catch(() => [])) if (/^[a-f0-9-]{36}\.bin$/.test(name)) await unlink(resolve(secretDirectory, name));
  if (!fixtureClosed) await f.close();
  for (const [name, text] of [['business.log', serverLog], ['vite.log', viteLog]]) await writeFile(resolve(evidence, name), text.replaceAll(credential, '[REDACTED]'));
  await writeFile(resolve(evidence, 'external.json'), JSON.stringify({ task: 'T038', recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', modelRequests, config, receiptId, source: f.source, directory: f.directory, checks, generatedTextCharacters: output.length, nativeAndroid: 'not_run', nativeIOS: 'not_run', appleDisposition: 'suspended', scopeId: 'windows-web-android-v1', acceptanceScope: 'real-model-Web-backend-only', releaseReady: false, credentialRemoved: true }, null, 2)); credential = undefined;
  console.log(JSON.stringify({ evidence, result: process.exitCode ? 'failed' : 'passed', modelRequests, receiptId }));
}
