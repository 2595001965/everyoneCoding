import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { debugFixture } from '../fixtures/debug.mjs';
import { serverFixture, send } from '../fixtures/agent.mjs';
import { ProviderRepository } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { debugCommand } from '../../packages/debugger/dist/protocol.js';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T039/ui-' + Date.now()); await mkdir(evidence, { recursive: true });
const f = await debugFixture(), results = []; let app, page, value;
const upstream = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: JSON.stringify(value) }));
const repo = new ProviderRepository(f.store), p = repo.execute(f.scope, { action: 'save-provider', name: '显式协议测试（非真实模型）', source: 'direct', endpointTypes: ['openai-chat'], expectedVersion: 0, settings: { schemaVersion: 1, baseUrl: upstream.address, authentication: 'none', timeoutMs: 15000, retries: 0, parameters: { maxOutputTokens: 1024 } } }).providers[0];
const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'unknown', usage: 'supported', cache: 'unknown', source: 'user-declared' };
const model = repo.execute(f.scope, { action: 'save-model', name: 'protocol-fixture', modelId: 'protocol-fixture', providerId: p.ref.stableId, endpointType: 'openai-chat', expectedVersion: 0, contextLimit: { status: 'unknown', reason: '协议验证，不是外部模型容量' }, settings }).models[0].model;
const initial = await f.prepareDebug('backend', { model }), id = initial.current.id; value = f.output(initial.current); await f.close();
const panel = () => page.getByRole('region', { name: '局部问题排查', exact: true });
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.debug(c), debugCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(60000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  if (state.scope.projectId !== f.scope.projectId) { const c = { ...debugCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '局部排查', exact: true }).click();
  await panel().getByRole('button', { name: '读取排查记录与模型', exact: true }).click(); await panel().getByLabel('历史排查', { exact: true }).selectOption(id);
}
async function capture(name) { await panel().getByRole('heading', { name: / · v\d+/ }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); await panel().getByRole('button', { name: '执行已审阅原复现', exact: true }).click(); await panel().getByRole('heading', { name: /^已复现，根因待分析/ }).waitFor(); let v = await call({ action: 'read', id }); assert.match(v.current.runs[0].logs, /500/); await capture('debug-before-actual-500.png');
  await panel().getByRole('button', { name: '使用真实模型分析与修复', exact: true }).click(); await panel().getByRole('heading', { name: /^假设与补丁待审阅/ }).waitFor(); assert.equal(upstream.seen.length, 1); await capture('debug-inferred-hypothesis.png');
  await panel().getByText('分析输出与人工修订', { exact: true }).click(); await panel().getByRole('button', { name: '修订排查输出', exact: true }).click(); const edited = { ...value, summary: '用户未保存的排查修订' }; await panel().getByLabel('排查输出JSON').fill(JSON.stringify(edited));
  v = await call({ action: 'read', id }); await call({ action: 'correct', id, expectedVersion: v.current.version, raw: JSON.stringify(value) }); await panel().getByRole('button', { name: '校验排查修订', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByRole('alert').innerText(), /另一写入者/); assert.equal(JSON.parse(await panel().getByLabel('排查输出JSON').inputValue()).summary, edited.summary); await capture('debug-cas-retains-edit.png');
  await panel().getByRole('button', { name: '放弃排查输出修订', exact: true }).click(); await panel().getByRole('button', { name: '读取排查记录与模型', exact: true }).click();
  await panel().getByRole('button', { name: '保存修复变更集', exact: true }).click(); await panel().getByRole('heading', { name: /^修复变更集待应用/ }).waitFor(); await capture('debug-reviewed-diff.png');
  await panel().getByRole('button', { name: '应用已审阅修复', exact: true }).click(); await panel().getByRole('heading', { name: /^已应用，尚未解决/ }).waitFor(); await capture('debug-applied-not-resolved.png');
  await panel().getByRole('button', { name: '重跑原复现与独立回归', exact: true }).click(); await panel().getByRole('heading', { name: /^原复现与回归通过/ }).waitFor(); v = await call({ action: 'read', id }); assert.ok(v.current.runs[1].steps.every(s => s.exitCode === 0)); await capture('debug-regression-passed.png');
  results.push({ name: 'actual-Electron-500-reproduction-protocol-AI-hypothesis-CAS-ChangeSet-original-retest-and-real-SQLite-regression', result: 'passed', protocolFixture: true });
  await app.close(); app = undefined; await launch(); assert.equal((await call({ action: 'read', id })).status, 'resolved'); assert.equal(upstream.seen.length, 1); results.push({ name: 'restart-retains-original-proof-with-no-model-or-job-replay', result: 'passed' });
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, c }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.debug(${JSON.stringify(c)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), c: debugCommand(f.scope, { action: 'read', id }) }); assert.equal(foreign, true);
  const forged = await page.evaluate(c => window.everyonecode.debug(c).then(() => false, () => true), { ...debugCommand(f.scope, { action: 'read' }), payload: { action: 'receive', id, state: 'completed', raw: '{}', reason: 'forged' } }); assert.equal(forged, true);
  await panel().getByText('新建局部排查', { exact: true }).click(); await panel().getByLabel('排查指令', { exact: true }).fill('IPC故障时必须保留这段排查描述'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('debug:execute')); await panel().getByRole('button', { name: '读取排查记录与模型', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('排查指令', { exact: true }).inputValue(), 'IPC故障时必须保留这段排查描述'); await capture('debug-ipc-outage.png');
  results.push({ name: 'foreign-sender-and-forged-receive-denied-actual-IPC-outage-preserves-edit', result: 'passed' });
} catch (error) { process.exitCode = 1; console.error(error); results.push({ name: 'unexpected', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await upstream.close(); await writeFile(resolve(evidence, 'debug-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', directory: f.directory, realModelRequests: 0, protocolRequests: upstream.seen.length, results }, null, 2)); }
