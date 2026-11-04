import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { contextFixture } from '../fixtures/context.mjs';
import { contextCatalogSources } from '../fixtures/context-catalog.mjs';
import { serverFixture, send, until } from '../fixtures/agent.mjs';
import { prepareContext } from './context-helpers.mjs';
import { contextCommand, sourceKey } from '../../packages/context/dist/protocol.js';
import { agentCommand } from '../../packages/agent-runtime/dist/protocol.js';
import { providerCommand } from '../../packages/providers/dist/protocol.js';
import { documentCommand } from '../../packages/documents/dist/service.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/context-ui'); await mkdir(evidence, { recursive: true }); const f = await contextFixture();
const catalogSources = contextCatalogSources(f);
const identity = f.store.get({ identityId: f.scope.identityId, projectId: null }, { kind: 'identity', stableId: f.scope.identityId }).entity;
f.store.save({ identityId: f.scope.identityId, projectId: null }, { entity: { ...identity, ref: { ...identity.ref, version: identity.ref.version + 1 }, memoryPolicy: { schemaVersion: 1, autoLongTerm: false, excludedProjects: [] } }, expectedVersion: identity.ref.version }); f.store.close();
const server = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: '明确协议应答：已收到固定上下文数据；不代表外部模型验收' })); let app, page; const checks = [], panel = () => page.getByRole('region', { name: 'Agent 会话', exact: true }), inspector = () => panel().getByRole('region', { name: '对象上下文检查器', exact: true });
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: /工作台已读取|已重新读取工作台/ }).waitFor();
  const scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  if (scope.projectId !== f.scope.projectId) { const c = { ...agentCommand(scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: /已重新读取工作台/ }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: 'Agent 会话', exact: true }).click();
}
async function provider(payload) { const r = await page.evaluate(c => window.everyonecode.providers(c), providerCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r)); return r.value.view; }
async function readContext(id) { const r = await page.evaluate(c => window.everyonecode.context(c), contextCommand(f.scope, { action: 'read', id })); assert.equal(r.ok, true, JSON.stringify(r)); return r.value.current; }
async function current() { const id = await panel().getByLabel('持久 Agent 会话', { exact: true }).inputValue(), r = await page.evaluate(c => window.everyonecode.agent(c), agentCommand(f.scope, { action: 'read', sessionId: id })); assert.equal(r.ok, true); return r.value.sessions[0]; }
async function capture(name, locator = inspector()) { await locator.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
async function document(payload) { const r = await page.evaluate(c => window.everyonecode.documents(c), documentCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r)); return r.value.current; }
async function observePolls() {
  // Read-only test observer around the existing trusted handler. Every command,
  // owner check, Host call and response is forwarded unchanged; no reply is
  // substituted. Only successfully completed read counts leave the main process.
  await app.evaluate(({ ipcMain }) => {
    const handler = ipcMain._invokeHandlers.get('agent:execute'); if (typeof handler !== 'function') throw Error('Actual Agent handler is unavailable for read observation');
    const state = { reads: 0, restore: () => { ipcMain.removeHandler('agent:execute'); ipcMain.handle('agent:execute', handler); delete globalThis.__contextAgentReadObserver; } };
    globalThis.__contextAgentReadObserver = state;
    ipcMain.removeHandler('agent:execute'); ipcMain.handle('agent:execute', async (event, ...args) => { const response = await handler(event, ...args); if (args[0]?.payload?.action === 'read' && response?.ok) state.reads++; return response; });
  });
}
async function start(message) { await panel().getByLabel('Agent 任务描述', { exact: true }).fill(message); await prepareContext(panel()); const old = await panel().getByLabel('持久 Agent 会话', { exact: true }).inputValue(); await panel().getByRole('button', { name: '开始 Agent 任务', exact: true }).click(); await until(async () => { const error = panel().getByRole('alert'); if (await error.count()) throw Error(await error.innerText()); return (await panel().getByLabel('持久 Agent 会话', { exact: true }).inputValue()) !== old; }); await panel().getByRole('heading', { name: '状态：completed', exact: true }).waitFor(); return current(); }
try {
  await launch(); const p = (await provider({ action: 'save-provider', name: 'T020明确协议验证端点', expectedVersion: 0, source: 'direct', endpointTypes: ['openai-chat'], settings: { schemaVersion: 1, baseUrl: server.address, authentication: 'none', timeoutMs: 15000, retries: 0, parameters: { maxOutputTokens: 1024 } } })).providers[0];
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const model = (await provider({ action: 'save-model', name: '协议样本模型', modelId: 'context-fixture', endpointType: 'openai-chat', providerId: p.ref.stableId, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '协议端点不证明真实模型上限' }, settings })).models[0];
  await panel().getByRole('button', { name: '读取 Agent 会话与模型', exact: true }).click(); await panel().getByLabel('Agent 模型', { exact: true }).selectOption(model.ref.stableId);
  await inspector().getByRole('button', { name: '读取上下文资料目录', exact: true }).click(); await inspector().getByLabel('上下文目标', { exact: true }).selectOption(sourceKey(f.element.ref));
  for (const label of ['临时增加来源', '固定来源', '排除来源']) {
    const select = inspector().getByLabel(label, { exact: true });
    for (const source of catalogSources.internal) assert.equal(await select.locator('option[value="' + sourceKey(source.ref) + '"]').count(), 0);
    for (const source of [catalogSources.legacy, catalogSources.json, catalogSources.imported, catalogSources.session]) assert.equal(await select.locator('option[value="' + sourceKey(source.ref) + '"]').count(), 1);
  }
  const categories = inspector().getByLabel('上下文来源分类说明', { exact: true }); await categories.locator('summary').click();
  assert.match(await categories.innerText(), /页面、元素对象|已确认设计基线/); assert.match(await categories.innerText(), /实施计划通过任务对象/);
  const rejectedInternal = await page.evaluate(c => window.everyonecode.context(c), contextCommand(f.scope, { action: 'prepare', id: crypto.randomUUID(), options: f.options({ add: [catalogSources.internal[0].ref] }) })); assert.equal(rejectedInternal.ok, false);
  await capture('context-source-category.png'); checks.push({ name: 'current-UI-omits-unreadable-internal-model-options-shows-classification-preserves-legacy-JSON-import-session-and-IPC-rejection', result: 'passed' });
  await panel().getByLabel('Agent 任务描述', { exact: true }).fill('围绕注册按钮实现已确认需求'); assert.equal(await panel().getByRole('button', { name: '开始 Agent 任务', exact: true }).isDisabled(), true);
  await inspector().getByRole('button', { name: '检查并固定上下文', exact: true }).click(); await inspector().getByRole('status').filter({ hasText: '固定快照已保存' }).waitFor(); assert.match(await inspector().getByLabel('上下文决策项', { exact: true }).innerText(), /pending/); assert.equal(server.seen.length, 0); await capture('context-pending-decisions.png');
  const first = await start('围绕注册按钮实现已确认需求'); assert.equal(first.context.status, 'ready'); const sent = JSON.stringify(server.seen[0].body); for (const marker of ['注册按钮', '重复注册不得创建重复账户', '真实数据', 'register.ts']) assert.ok(sent.includes(marker)); for (const marker of ['OTHER_PROJECT_PAYMENT', 'OTHER_ACCOUNT', 'SAME_PROJECT_PAYMENT']) assert.ok(!sent.includes(marker));
  assert.ok(await panel().getByLabel('Agent 已使用上下文', { exact: true }).count()); await capture('context-request-receipt.png', panel().getByLabel('Agent 已使用上下文', { exact: true })); checks.push({ name: 'real-Electron-worker-SQLite-scoped-sources-explicit-decisions-and-actual-HTTP-receipt', result: 'passed' });
  const staleDraft = '上下文来源变更时保留此未发送草稿'; await panel().getByLabel('Agent 任务描述', { exact: true }).fill(staleDraft); await prepareContext(panel());
  let doc = await document({ action: 'edit', id: f.doc.ref.stableId, expectedVersion: f.doc.ref.version, name: f.doc.name, body: '注册需要邮箱与手机号。\n\n新验收必须防止账户枚举。', reason: 'T020新版本验收' });
  for (const review of doc.documentInfo.reviews.filter(r => r.state === 'needs-review')) doc = await document({ action: 'review', id: doc.ref.stableId, expectedVersion: doc.ref.version, object: review.object });
  doc = await document({ action: 'confirm', id: doc.ref.stableId, expectedVersion: doc.ref.version });
  const requestsBeforeRefusal = server.seen.length; await panel().getByRole('button', { name: '开始 Agent 任务', exact: true }).click(); const refused = panel().getByRole('alert'); await refused.waitFor(); const originalError = await refused.innerText(); assert.match(originalError, /来源已变化|来源内容已变化|资料或记忆策略已变化/);
  await observePolls(); await until(async () => app.evaluate(() => globalThis.__contextAgentReadObserver.reads >= 2));
  assert.equal(await refused.innerText(), originalError); assert.equal(await panel().getByLabel('Agent 任务描述', { exact: true }).inputValue(), staleDraft); assert.equal(server.seen.length, requestsBeforeRefusal);
  const pollReads = await app.evaluate(() => globalThis.__contextAgentReadObserver.reads); await capture('context-stale-refusal-survives-polls.png', refused); await app.evaluate(() => globalThis.__contextAgentReadObserver.restore());
  checks.push({ name: 'actual-stale-context-start-refusal-and-unsent-draft-survive-two-successful-production-polls-with-no-HTTP', result: 'passed', observedPollReads: pollReads });
  await panel().getByRole('button', { name: '读取 Agent 会话与模型', exact: true }).click(); await until(async () => (await panel().getByRole('alert').count()) === 0);
  assert.deepEqual(await readContext(first.context.id), first.context); const fresh = await start('继续实现注册按钮当前确认版本'); assert.equal(fresh.context.items.find(i => i.ref.stableId === doc.ref.stableId).ref.version, doc.ref.version); assert.ok(JSON.stringify(server.seen.at(-1).body).includes('账户枚举')); assert.ok(!JSON.stringify(server.seen[0].body).includes('账户枚举')); await capture('context-new-document-version.png'); checks.push({ name: 'document-edit-review-confirm-old-request-preserved-new-request-uses-effective-version', result: 'passed' });
  await inspector().getByLabel('排除来源', { exact: true }).selectOption(sourceKey(doc.ref)); const excluded = await start('注册按钮任务明确排除需求文档'); assert.ok(!JSON.stringify(server.seen.at(-1).body).includes('账户枚举')); assert.equal(excluded.context.items.find(i => i.ref.stableId === doc.ref.stableId).state, 'omitted'); await capture('context-excluded-source.png'); checks.push({ name: 'visible-source-exclusion-never-reintroduced-in-real-request', result: 'passed' });
  const requests = server.seen.length; await panel().getByLabel('Agent 任务描述', { exact: true }).fill('极低预算的注册按钮任务'); await inspector().getByLabel('上下文总预算', { exact: true }).fill('512'); await prepareContext(panel()); assert.equal(await panel().getByRole('button', { name: '开始 Agent 任务', exact: true }).isDisabled(), true); assert.match(await inspector().getByLabel('固定上下文清单', { exact: true }).innerText(), /关键指令/); assert.equal(server.seen.length, requests); await capture('context-budget-blocked.png'); checks.push({ name: 'inadequate-budget-blocks-HTTP-preserves-critical-object-and-acceptance', result: 'passed' });
  const bad = await page.evaluate(c => window.everyonecode.context(c), contextCommand({ ...f.scope, projectId: f.otherDoc.ref.projectId }, { action: 'read', id: first.context.id })); assert.equal(bad.ok, false);
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await win.loadURL('everyonecode://app/index.html'); return await win.webContents.executeJavaScript(`window.everyonecode.context(${JSON.stringify(command)}).then(()=>false,()=>true)`); } finally { win.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: contextCommand(f.scope, { action: 'catalog' }) }); assert.equal(foreign, true);
  // Explicitly discard this test's unsent low-budget draft after verifying it;
  // normal window draft protection must remain active during cleanup.
  assert.equal(await panel().getByLabel('Agent 任务描述', { exact: true }).inputValue(), '极低预算的注册按钮任务'); await panel().getByLabel('Agent 任务描述', { exact: true }).fill('');
  await app.close(); app = undefined; await launch(); assert.deepEqual(await readContext(first.context.id), first.context); await inspector().getByRole('button', { name: '读取上下文资料目录', exact: true }).click(); await inspector().getByLabel('已保存上下文快照', { exact: true }).selectOption(first.context.id); await inspector().getByRole('button', { name: '核对历史上下文快照', exact: true }).click(); await inspector().getByRole('heading', { name: new RegExp(first.context.id) }).waitFor(); await capture('context-reopened-history.png'); checks.push({ name: 'IPC-scope-foreign-sender-rejection-and-complete-Electron-reopen-immutable-history', result: 'passed' });
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('context:execute')); await inspector().getByRole('button', { name: '读取上下文资料目录', exact: true }).click(); await inspector().getByRole('alert').waitFor(); await capture('context-ipc-failed.png', inspector().getByRole('alert')); checks.push({ name: 'actual-handler-failure-shows-recovery-retains-request-and-history', result: 'passed' });
} catch (error) { checks.push({ name: 'unexpected-failure', result: 'failed', reason: String(error) }); process.exitCode = 1; console.error(error); await page?.screenshot({ path: resolve(evidence, 'context-unexpected-failure.png') }).catch(() => {}); }
finally { if (app) await app.evaluate(() => globalThis.__contextAgentReadObserver?.restore()).catch(() => {}); if (app && process.exitCode) try { const draft = panel().getByLabel('Agent 任务描述', { exact: true }); if (await draft.isEnabled()) await draft.fill(''); } catch { /* preserve original failure; only the isolated fixture's draft is discarded */ } await app?.close(); await server.close(); await writeFile(resolve(evidence, 'context-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, userData: f.directory, scope: f.scope, requests: server.seen, note: 'Source data/SQLite/worker/IPC/Electron/HTTP/history are real. SSE response is an explicit protocol fixture, not real Provider acceptance.' }, null, 2)); }
