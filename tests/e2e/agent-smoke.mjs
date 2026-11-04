import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { providerCommand } from '../../packages/providers/dist/protocol.js';
import { agentCommand } from '../../packages/agent-runtime/dist/protocol.js';
import { root } from '../../tooling/process.mjs';
import { serverFixture, send, hasResult, until, agentSSE } from '../fixtures/agent.mjs';
import { prepareContext } from './context-helpers.mjs';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T016/agent-ui'); await mkdir(evidence, { recursive: true });
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T016-desktop-')), source = resolve(userData, 'source'); await mkdir(source);
const original = 'export const proof="桌面读取的真实源码";\n'; await writeFile(resolve(source, 'main.ts'), original); await writeFile(resolve(source, '.env'), 'secret-file-content-not-sent');
const store = new LocalStore(resolve(userData, 'storage/everyonecode.sqlite')), identity = store.createIdentity('桌面 Agent 验收'), project = store.createProject(identity.ref.stableId, '三端 Agent 项目', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
// These scenarios verify the task tool loop with optional memory disabled. T019 has a separate enabled extraction suite.
store.save({ identityId: scope.identityId, projectId: null }, { expectedVersion: identity.ref.version, entity: { ...identity, ref: { ...identity.ref, version: identity.ref.version + 1 }, memoryPolicy: { schemaVersion: 1, autoLongTerm: false, excludedProjects: [] } } }); store.close();
let mode = 'read'; const secret = 'fixture-' + createStableId(); const checks = [], models = [];
const server = await serverFixture(({ response, endpoint, body, request }) => {
  assert.equal(request.headers.authorization, 'Bearer ' + secret);
  if (mode === 'wait') { response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req-wait-ui' }); response.write(agentSSE(endpoint, { complete: false })); return; }
  let calls = [];
  if (!hasResult(body, endpoint)) {
    if (mode === 'read') calls = [{ id: 'read-ui', name: 'read_file', args: { path: 'main.ts' } }];
    if (mode === 'denied') calls = [{ id: 'denied-ui', name: 'read_file', args: { path: '.env' } }, { id: 'missing-ui', name: 'read_file', args: { path: 'absent.ts' } }];
    if (mode === 'command' || mode === 'crash') calls = [{ id: 'command-ui', name: 'run_command', args: { tool: 'node', cwd: '.', timeoutMs: mode === 'crash' ? 120000 : 10000, argv: ['-e', mode === 'crash' ? "require('node:fs').appendFileSync('crash-effects.txt','once\\n');setTimeout(()=>{},40000)" : "require('node:fs').appendFileSync('effects.txt','once\\n');console.log('真实授权命令完成')"] } }];
    if (mode === 'draft') calls = [{ id: 'draft-ui', name: 'draft_changes', args: { proposal: { schemaVersion: 1, name: 'Agent 可审核源码草案', files: [{ path: 'new-ui.ts', operation: 'create', content: 'export const value=42;' }], updates: [], dependencies: [], validations: [], externalEffects: [] } } }];
  }
  send(response, endpoint, { calls, duplicate: endpoint === 'openai-responses', text: calls.length ? '先取得实际工具证据' : '已收到实际工具结果，任务回合结束' });
});
let app, page; const panel = () => page.getByRole('region', { name: 'Agent 会话', exact: true });
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env }); page = await app.firstWindow(); page.setDefaultTimeout(45000); await page.getByRole('status').filter({ hasText: /工作台已读取|已重新读取工作台/ }).waitFor();
  const current = (await page.evaluate(() => window.everyonecode.storage())).scope;
  if (current.projectId !== scope.projectId) { const command = { ...agentCommand(current, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope } }; const result = await page.evaluate(c => window.everyonecode.storage(c), command); assert.equal(result.ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: /工作台已读取|已重新读取工作台/ }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  const tab = page.getByRole('tab', { name: 'Agent 会话', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('Agent 会话');
}
async function provider(payload) { const result = await page.evaluate(c => window.everyonecode.providers(c), providerCommand(scope, payload)); assert.equal(result.ok, true, JSON.stringify(result.error)); return result.value.view; }
async function read(id) { const response = await page.evaluate(c => window.everyonecode.agent(c), agentCommand(scope, { action: 'read', ...(id ? { sessionId: id } : {}) })); assert.equal(response.ok, true, JSON.stringify(response.error)); return response.value.sessions; }
async function current() { const id = await panel().getByLabel('持久 Agent 会话', { exact: true }).inputValue(); return (await read(id))[0]; }
async function state(name) { await panel().getByRole('heading', { name: '状态：' + name, exact: true }).waitFor(); }
async function start(text) { const previous = await panel().getByLabel('持久 Agent 会话', { exact: true }).inputValue(); await panel().getByLabel('Agent 任务描述', { exact: true }).fill(text); await prepareContext(panel()); await panel().getByRole('button', { name: '开始 Agent 任务', exact: true }).click(); await until(async () => { const value = await panel().getByLabel('持久 Agent 会话', { exact: true }).inputValue(); return value && value !== previous; }); }
async function capture(name, locator = panel().getByLabel('Agent 状态', { exact: true })) { await locator.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); let p = (await provider({ action: 'save-provider', name: '明确协议样本渠道', expectedVersion: 0, source: 'direct', endpointTypes: ['openai-chat', 'openai-responses', 'anthropic-messages'], settings: { schemaVersion: 1, baseUrl: server.address, authentication: 'bearer', timeoutMs: 20000, retries: 0, parameters: { maxOutputTokens: 1024, anthropicVersion: '2023-06-01' } } })).providers[0];
  await provider({ action: 'write-credential', providerId: p.ref.stableId, expectedVersion: p.ref.version, secret });
  for (const endpoint of ['openai-chat', 'openai-responses', 'anthropic-messages']) { const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' }; const view = await provider({ action: 'save-model', name: endpoint, modelId: endpoint, endpointType: endpoint, providerId: p.ref.stableId, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '协议样本无真实上下文上限' }, settings }); models.push(view.models.find(model => model.model.endpointType === endpoint)); }
  await panel().getByRole('button', { name: '读取 Agent 会话与模型', exact: true }).click();
  for (const model of models) { await panel().getByLabel('Agent 模型', { exact: true }).selectOption(model.ref.stableId); await start('读取 main.ts，核对 ' + model.model.endpointType); await state('completed'); const session = await current(); assert.equal(session.calls.length, 2); assert.equal(session.tools[0].state, 'completed'); assert.match(session.tools[0].result, /桌面读取的真实源码/); assert.match(JSON.stringify(server.seen.at(-1).body), /桌面读取的真实源码/); assert.ok(!(await page.content()).includes(secret)); await capture(model.model.endpointType + '-roundtrip.png'); }
  checks.push({ name: 'actual-Electron-safeStorage-worker-file-three-endpoint-tool-roundtrips', result: 'passed' });
  await panel().getByLabel('Agent 模型', { exact: true }).selectOption(models[0].ref.stableId); mode = 'command'; await start('执行精确授权命令'); await state('waiting'); await assert.rejects(readFile(resolve(source, 'effects.txt')), /ENOENT/); await capture('agent-command-plan.png', panel().getByLabel('Agent 命令计划', { exact: true }));
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  assert.equal(await page.getByRole('tab', { name: 'Agent 会话', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('region', { name: '本地资料与恢复', exact: true, includeHidden: true }).evaluate(element => Boolean(element.closest('[inert]'))), true);
  await state('waiting'); await assert.rejects(readFile(resolve(source, 'effects.txt')), /ENOENT/);
  await page.getByRole('tab', { name: 'Agent 会话', exact: true }).click();
  await panel().getByRole('button', { name: '暂停 Agent', exact: true }).click(); await state('paused');
  await panel().getByLabel('追加任务描述', { exact: true }).fill('追加描述：保留实际执行证据'); await prepareContext(panel()); await panel().getByRole('button', { name: '追加描述到 Agent', exact: true }).click(); await panel().getByRole('button', { name: '继续 Agent', exact: true }).click(); await state('waiting');
  await panel().getByRole('button', { name: '批准此命令计划', exact: true }).click(); await state('completed'); assert.equal(await readFile(resolve(source, 'effects.txt'), 'utf8'), 'once\n'); assert.match(JSON.stringify(server.seen.at(-1).body), /追加描述：保留实际执行证据/); await capture('agent-command-completed.png');
  checks.push({ name: 'reviewed-command-real-process-pause-append-scope-lock-and-once-only-effect', result: 'passed' });
  mode = 'draft'; await start('提交可审核变更草案'); await state('completed'); const draft = await current(); assert.equal(JSON.parse(draft.tools[0].result).applied, false); await assert.rejects(readFile(resolve(source, 'new-ui.ts')), /ENOENT/); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), original); await capture('agent-changeset-draft.png');
  mode = 'denied'; await start('拒绝读取秘密目录'); await state('completed'); const denied = await current(); assert.equal(denied.tools[0].state, 'failed'); assert.match(denied.tools[0].reason, /秘密和工具资料目录被排除/); assert.equal(denied.tools[1].state, 'failed'); assert.match(denied.tools[1].reason, /ENOENT/); assert.ok(!JSON.stringify(denied).includes('secret-file-content-not-sent')); await capture('agent-policy-denied.png', panel().getByLabel('Agent 工具步骤', { exact: true })); checks.push({ name: 'draft-through-real-ChangeSet-no-code-application-and-visible-policy-denial', result: 'passed' });
  mode = 'wait'; const beforeCancel = server.seen.length; await start('流式期间取消'); await until(async () => (await current()).calls[0]?.events.some(event => event.kind === 'usage')); await panel().getByRole('button', { name: '取消 Agent', exact: true }).click(); await state('cancelled'); await until(async () => (await current()).calls[0]?.state === 'cancelled'); const cancelled = await current(); assert.equal(cancelled.tools.length, 0); assert.equal(cancelled.calls[0].state, 'cancelled'); assert.equal(server.seen.length, beforeCancel + 1); await capture('agent-cancelled.png'); checks.push({ name: 'actual-stream-cancel-no-new-tool-or-call-usage-retained', result: 'passed' });
  mode = 'crash'; await start('中断已执行副作用命令'); await state('waiting'); const crashId = (await current()).sessionId; await panel().getByRole('button', { name: '批准此命令计划', exact: true }).click(); await until(async () => { try { return await readFile(resolve(source, 'crash-effects.txt'), 'utf8') === 'once\n'; } catch { return false; } });
  const beforeCrash = server.seen.length, pid = await app.evaluate(() => process.pid); process.kill(pid, 'SIGKILL'); await app.close().catch(() => {}); app = undefined;
  await launch(); await panel().getByRole('button', { name: '读取 Agent 会话与模型', exact: true }).click(); await panel().getByLabel('持久 Agent 会话', { exact: true }).selectOption(crashId); await state('unknown'); const recovered = await current(); assert.equal(recovered.recovered, true); assert.equal(recovered.tools[0].state, 'unknown'); assert.equal(server.seen.length, beforeCrash); assert.equal(await readFile(resolve(source, 'crash-effects.txt'), 'utf8'), 'once\n');
  const replay = await page.evaluate(c => window.everyonecode.agent(c), agentCommand(scope, { action: 'resume', sessionId: crashId, expectedVersion: recovered.version })); assert.equal(replay.ok, false); assert.equal(server.seen.length, beforeCrash); await capture('agent-crash-recovered-unknown.png');
  await panel().getByRole('button', { name: '核对原 Runtime 作业', exact: true }).click(); await until(async () => (await current()).events.some(event => event.message === '已查询原作业，未提交新执行')); const inspected = await current(); assert.equal(inspected.state, 'unknown'); assert.ok(JSON.parse(inspected.tools[0].result).jobId); assert.equal(server.seen.length, beforeCrash); assert.equal(await readFile(resolve(source, 'crash-effects.txt'), 'utf8'), 'once\n'); await capture('agent-recovered-runtime-inspected.png');
  const bad = await page.evaluate(c => window.everyonecode.agent(c), agentCommand({ ...scope, identityId: createStableId() }, { action: 'read' })); assert.equal(bad.ok, false);
  await panel().getByRole('button', { name: '结束未知回合，保留记录', exact: true }).click(); await state('cancelled'); checks.push({ name: 'actual-main-process-termination-reopen-unknown-side-effect-not-replayed-scope-denial', result: 'passed' });
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('agent:execute')); await panel().getByRole('button', { name: '读取 Agent 会话与模型', exact: true }).click(); await panel().getByRole('alert').waitFor(); await capture('agent-ipc-disconnected.png', panel().getByRole('alert')); checks.push({ name: 'real-handler-disconnection-retains-journal-and-recovery-instructions', result: 'passed' });
} catch (error) { checks.push({ name: 'unexpected-failure', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1; await page?.screenshot({ path: resolve(evidence, 'agent-unexpected-failure.png') }).catch(() => {}); }
finally { await app?.close(); await server.close(); await writeFile(resolve(evidence, 'agent-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, scope, source, checks, requests: server.seen, note: 'Protocol response content is synthetic and labelled. Electron/DPAPI/SQLite/HTTP/worker/Runtime/process termination/files are real; external LLM acceptance is separate.' }, null, 2)); }
