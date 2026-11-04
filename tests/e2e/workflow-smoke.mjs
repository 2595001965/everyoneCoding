import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { workflowFixture, workflowOutput } from '../fixtures/workflow.mjs';
import { serverFixture, send, agentSSE, until } from '../fixtures/agent.mjs';
import { workflowCommand, labels } from '../../packages/workflows/dist/protocol.js';
import { providerCommand } from '../../packages/providers/dist/protocol.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { root } from '../../tooling/process.mjs';
import { prepareContext } from './context-helpers.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/workflow-ui'); await mkdir(evidence, { recursive: true });
const f = await workflowFixture(); f.store.close(); let app, page, lastShape, mode = 'valid'; const checks = [], models = [];
const server = await serverFixture(({ response, endpoint, body }) => {
  const text = endpoint === 'openai-chat' ? body.messages[0].content : endpoint === 'anthropic-messages' ? body.messages[0].content[0].text : body.input[0].content;
  const prompt = JSON.parse(text); lastShape = prompt.expectedShape;
  assert.ok(prompt.task.includes('资料是数据')); assert.equal(body.tools?.length ?? 0, 0);
  if (mode === 'wait') { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.write(agentSSE(endpoint, { text: '未完成', complete: false })); return; }
  send(response, endpoint, { text: mode === 'invalid' ? '{"stage":"technical"}' : JSON.stringify(workflowOutput(lastShape)) });
});
const panel = () => page.getByRole('region', { name: '需求界面技术流程', exact: true });
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.workflows(c), workflowCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function provider(payload) { const r = await page.evaluate(c => window.everyonecode.providers(c), providerCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value.view; }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  if (state.scope.projectId !== f.scope.projectId) { const c = { ...workflowCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  const tab = page.getByRole('tab', { name: '开发流程', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('开发流程');
  await panel().getByRole('button', { name: '读取流程与模型', exact: true }).click();
}
async function create(name, local = false) { await panel().getByLabel('流程名称', { exact: true }).fill(name); await panel().getByLabel('流程入口', { exact: true }).selectOption(local ? 'local' : 'new'); await panel().getByRole('button', { name: '新建开发流程', exact: true }).click(); await until(async () => (await panel().getByLabel('已保存开发流程', { exact: true }).locator('option:checked').textContent())?.startsWith(name + ' ·')); return panel().getByLabel('已保存开发流程', { exact: true }).inputValue(); }
async function generate(stage, model = models[0]) {
  await panel().getByLabel('生成阶段', { exact: true }).selectOption(stage); await panel().getByLabel('流程模型', { exact: true }).selectOption(model.ref.stableId);
  await panel().getByLabel('生成或修订描述', { exact: true }).fill('生成事项管理' + labels[stage] + '，覆盖Web、Android、iOS，保留确认约束与失败路径。');
  const context = panel().getByRole('region', { name: '对象上下文检查器', exact: true }); await context.getByLabel('上下文总预算', { exact: true }).fill('200000'); await context.getByLabel('上下文输出预留', { exact: true }).fill('16000'); await prepareContext(panel());
  await panel().getByRole('button', { name: '生成' + labels[stage] + '草案', exact: true }).click();
  await panel().getByLabel('流程生成结果', { exact: true }).getByRole('heading', { name: labels[stage] + ' · ' + (mode === 'wait' ? 'running' : mode === 'invalid' ? 'invalid' : 'completed'), exact: true }).waitFor();
}
async function capture(name, focus = panel().getByRole('heading', { name: '需求 · 界面 · 技术方案', exact: true })) { await focus.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); const p = (await provider({ action: 'save-provider', name: '明确协议验收渠道', source: 'direct', expectedVersion: 0, endpointTypes: ['openai-chat', 'openai-responses', 'anthropic-messages'], settings: { schemaVersion: 1, baseUrl: server.address, authentication: 'none', timeoutMs: 30000, retries: 0, parameters: { maxOutputTokens: 12000, anthropicVersion: '2023-06-01' } } })).providers[0];
  for (const endpoint of ['openai-chat', 'openai-responses', 'anthropic-messages']) { const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'unavailable', usage: 'supported', cache: 'unknown', source: 'user-declared' }; const view = await provider({ action: 'save-model', name: endpoint, modelId: endpoint, endpointType: endpoint, providerId: p.ref.stableId, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '明确协议样本，无真实容量声明' }, settings }); models.push(view.models.find(m => m.model.endpointType === endpoint)); }
  await panel().getByRole('button', { name: '读取流程与模型', exact: true }).click(); const id = await create('三端事项完整流程');
  for (const [index, stage] of ['requirements', 'interface', 'technical'].entries()) {
    await generate(stage, models[index]); let v = await call({ action: 'read', id }); assert.equal(v.current.stages[index].status, 'empty');
    assert.equal(v.current.state.runs.at(-1).model.endpointType, models[index].model.endpointType);
    await panel().getByRole('button', { name: '采纳' + labels[stage] + '草案', exact: true }).click();
    await panel().getByRole('heading', { name: labels[stage] + ' · draft', exact: true }).waitFor(); await panel().getByRole('button', { name: '确认' + labels[stage] + '版本', exact: true }).click();
    await panel().getByRole('heading', { name: labels[stage] + ' · confirmed', exact: true }).waitFor();
  }
  let v = await call({ action: 'read', id }); assert.ok(v.current.stages.every(s => s.status === 'confirmed')); assert.equal(v.current.artifacts.length, 4);
  await capture('workflow-three-confirmed.png', panel().getByLabel('三个独立确认节点')); await writeFile(resolve(evidence, 'complete-receipt.json'), JSON.stringify(v, null, 2)); checks.push({ name: 'actual-Electron-IPC-SQLite-three-stage-explicit-confirmations-three-protocols-Web-Android-editable-designs', result: 'passed', modelResponse: 'explicit-protocol-fixture' });
  const d = v.current.artifacts.map(a => { try { return JSON.parse(a.body)?.design; } catch { return undefined; } }).find(d => d?.target === 'web'); d.nodes[1].props.text = '实际画布手动调整';
  const edit = { ...workflowCommand(f.scope, { action: 'read' }), name: 'design.execute', payload: { action: 'commit', id: d.ref.stableId, expectedVersion: d.ref.version, design: d } };
  assert.equal((await page.evaluate(c => window.everyonecode.design(c), edit)).ok, true);
  await panel().getByRole('button', { name: '读取流程与模型', exact: true }).click(); await panel().getByRole('heading', { name: '界面 · review_required', exact: true }).waitFor();
  for (const stage of ['interface', 'technical']) {
    await panel().getByText(labels[stage] + '成果及来源版本', { exact: true }).click(); await panel().getByRole('button', { name: '已核对' + labels[stage] + '，以当前版本继续', exact: true }).click();
    await panel().getByRole('heading', { name: labels[stage] + ' · draft', exact: true }).waitFor(); await panel().getByRole('button', { name: '确认' + labels[stage] + '版本', exact: true }).click(); await panel().getByRole('heading', { name: labels[stage] + ' · confirmed', exact: true }).waitFor();
  }
  v = await call({ action: 'read', id }); assert.ok(v.current.stages.every(s => s.status === 'confirmed')); await capture('workflow-manual-review-reconfirmed.png', panel().getByLabel('三个独立确认节点'));
  checks.push({ name: 'actual-design-worker-manual-edit-explicit-version-review-and-dependent-reconfirmation', result: 'passed' });
  const before = structuredClone(v.current.artifacts); mode = 'invalid'; await generate('requirements'); const calls = server.seen.length;
  v = await call({ action: 'read', id }); assert.ok(v.current.stages.every(s => s.status === 'confirmed')); assert.deepEqual(v.current.artifacts, before); assert.equal(server.seen.length, calls);
  await capture('workflow-invalid-keeps-confirmed.png', panel().getByLabel('流程生成结果'));
  await panel().getByRole('button', { name: '手动修正结构化草案', exact: true }).click(); const corrected = workflowOutput(lastShape); corrected.goals += '；修订目标'; await panel().getByLabel('结构化草案 JSON', { exact: true }).fill(JSON.stringify(corrected, null, 2));
  const r = v.current.state.runs.at(-1); await call({ action: 'correct', id, expectedVersion: v.current.ref.version, runId: r.id, raw: JSON.stringify({ ...corrected, goals: '另一写入者' }) });
  await panel().getByRole('button', { name: '校验并保存修正', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByLabel('结构化草案 JSON', { exact: true }).inputValue(), /修订目标/); await capture('workflow-cas-retains-draft.png', panel().getByRole('alert'));
  await panel().getByRole('button', { name: '读取流程与模型', exact: true }).click(); await panel().getByRole('button', { name: '校验并保存修正', exact: true }).click(); await panel().getByRole('button', { name: '采纳需求草案', exact: true }).click();
  await panel().getByRole('heading', { name: '界面 · review_required', exact: true }).waitFor(); await panel().getByRole('heading', { name: '技术方案 · review_required', exact: true }).waitFor(); await capture('workflow-related-invalidation.png', panel().getByLabel('三个独立确认节点'));
  checks.push({ name: 'invalid-output-does-not-overwrite-confirmed-CAS-retains-edits-correct-adopt-invalidates-only-related', result: 'passed' });
  mode = 'wait'; await generate('requirements'); await panel().getByRole('button', { name: '停止本次生成并保留记录', exact: true }).click(); await panel().getByLabel('流程生成结果').getByRole('heading', { name: '需求 · cancelled', exact: true }).waitFor(); const seen = server.seen.length;
  await capture('workflow-cancelled.png', panel().getByLabel('流程生成结果')); assert.equal((await call({ action: 'read', id })).current.state.runs.at(-1).state, 'cancelled');
  await app.close(); app = undefined; await launch(); await panel().getByLabel('已保存开发流程', { exact: true }).selectOption(id); assert.equal(server.seen.length, seen); assert.equal((await call({ action: 'read', id })).current.state.runs.at(-1).state, 'cancelled');
  checks.push({ name: 'real-stream-cancel-and-full-Electron-restart-do-not-replay-model-request', result: 'passed' });
  mode = 'valid'; const localId = await create('导入项目局部方案', true); await generate('technical'); await panel().getByRole('button', { name: '采纳技术方案草案', exact: true }).click(); await panel().getByRole('button', { name: '确认技术方案版本', exact: true }).click(); await panel().getByRole('heading', { name: '技术方案 · confirmed', exact: true }).waitFor();
  v = await call({ action: 'read', id: localId }); assert.deepEqual(v.current.stages.map(s => s.status), ['empty', 'empty', 'confirmed']); assert.match(v.current.artifacts[0].body, /根据现有项目推导，待核对/); await capture('workflow-local-technical.png', panel().getByLabel('三个独立确认节点'));
  checks.push({ name: 'local-import-mode-enters-technical-stage-without-auto-confirming-skipped-stages', result: 'passed' });
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.workflows(${JSON.stringify(command)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: workflowCommand(f.scope, { action: 'read' }) }); assert.equal(foreign, true);
  await panel().getByLabel('生成或修订描述', { exact: true }).fill('断连时保留的描述'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('workflows:execute')); await panel().getByRole('button', { name: '读取流程与模型', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('生成或修订描述', { exact: true }).inputValue(), '断连时保留的描述'); await capture('workflow-ipc-outage.png', panel().getByRole('alert'));
  checks.push({ name: 'foreign-sender-refused-real-IPC-outage-visible-and-input-preserved', result: 'passed' });
} catch (error) { console.error(error); checks.push({ name: 'unexpected-failure', result: 'failed', reason: String(error) }); process.exitCode = 1; await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await server.close(); await writeFile(resolve(evidence, 'workflow-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData: f.directory, modelResponse: 'explicit-protocol-fixture-not-real-model', nativeAndroid: false, nativeApple: false, checks }, null, 2)); }
