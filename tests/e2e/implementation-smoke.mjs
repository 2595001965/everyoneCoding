import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { implementationFixture } from '../fixtures/implementation.mjs';
import { serverFixture, send } from '../fixtures/agent.mjs';
import { ProviderRepository } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { implementationCommand } from '../../packages/implementation-engine/dist/protocol.js';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T038/ui-' + Date.now()); await mkdir(evidence, { recursive: true });
const f = await implementationFixture(), results = []; let output, app, page;
const upstream = await serverFixture(({ response, endpoint }) => send(response, endpoint, { text: JSON.stringify(output) }));
const repo = new ProviderRepository(f.store), provider = repo.execute(f.scope, { action: 'save-provider', name: '明确协议测试渠道', source: 'direct', endpointTypes: ['openai-chat'], expectedVersion: 0, settings: { schemaVersion: 1, baseUrl: upstream.address, authentication: 'none', timeoutMs: 15000, retries: 0, parameters: { maxOutputTokens: 1024 } } }).providers[0];
const modelSettings = defaultModelSettings(); modelSettings.capabilities = { streaming: 'supported', tools: 'unknown', usage: 'supported', cache: 'unknown', source: 'user-declared' };
const model = repo.execute(f.scope, { action: 'save-model', name: 'protocol-fixture', modelId: 'protocol-fixture', providerId: provider.ref.stableId, endpointType: 'openai-chat', expectedVersion: 0, contextLimit: { status: 'unknown', reason: '协议测试不提供真实模型容量' }, settings: modelSettings }).models[0].model;
const fixed = await f.prepare({ model }); output = f.output(fixed.current); const id = fixed.current.id; await f.close();
const panel = () => page.getByRole('region', { name: '前后端实施引擎', exact: true });
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.implementation(c), implementationCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  if (state.scope.projectId !== f.scope.projectId) { const c = { ...implementationCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '实施计划', exact: true }).click();
  const plan = page.getByRole('region', { name: '实施计划与进度', exact: true }); await plan.getByRole('button', { name: '读取计划与来源', exact: true }).click(); await plan.getByLabel('已保存实施计划', { exact: true }).selectOption(f.planId);
  await panel().getByRole('button', { name: '读取实施记录与模型', exact: true }).click(); await panel().getByLabel('历史实施', { exact: true }).selectOption(id);
}
async function capture(name) { await panel().getByRole('heading', { name: / · v\d+/ }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); await panel().getByRole('button', { name: '使用真实模型生成代码', exact: true }).click(); await panel().getByRole('heading', { name: /^待审阅 ·/ }).waitFor(); assert.equal(upstream.seen.length, 1); await capture('implementation-output-review.png');
  results.push({ name: 'actual-Electron-main-provider-host-SSE-runtime-worker-freeze-and-output-contract', result: 'passed', protocolFixture: true });
  await panel().getByText('结构化输出及修订', { exact: true }).click(); await panel().getByRole('button', { name: '修订本次输出', exact: true }).click(); const textarea = panel().getByLabel('实施输出JSON'); const edited = { ...output, summary: '保留用户未保存的修订' }; await textarea.fill(JSON.stringify(edited));
  let v = await call({ action: 'read', id }); await call({ action: 'correct', id, expectedVersion: v.current.version, raw: JSON.stringify(output) });
  await panel().getByRole('button', { name: '校验实施修订', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByRole('alert').innerText(), /另一写入者/); assert.equal(JSON.parse(await textarea.inputValue()).summary, edited.summary); await capture('implementation-cas-retains-edit.png');
  await panel().getByRole('button', { name: '放弃输出修订', exact: true }).click(); await panel().getByRole('button', { name: '读取实施记录与模型', exact: true }).click();
  const duplicate = await page.evaluate(c => window.everyonecode.changes(c), { ...implementationCommand(f.scope, { action: 'read' }), name: 'changes.execute', payload: { action: 'plan', proposal: output.proposal } });
  assert.equal(duplicate.ok, true, JSON.stringify(duplicate.error));
  await panel().getByLabel('实施验证命令JSON').fill(JSON.stringify([{ name: '实际生成文件语法检查', tool: 'node', argv: ['--check', 'route.mjs'], timeoutMs: 10000 }])); await panel().getByRole('button', { name: '保存实施变更集', exact: true }).click(); await panel().getByRole('heading', { name: /^变更集待应用 ·/ }).waitFor(); await capture('implementation-changeset-diff.png');
  v = await call({ action: 'read', id }); const originalChangeId = v.current.changeId, originalVersion = v.current.version;
  assert.notEqual(duplicate.value.current.ref.stableId, originalChangeId); assert.deepEqual(duplicate.value.current.filePatches, v.changes.current.filePatches);
  await panel().getByText('中断后的原变更集核对', { exact: true }).click();
  await panel().getByLabel('实施恢复变更集ID').fill(duplicate.value.current.ref.stableId);
  await panel().getByRole('button', { name: '核对原变更集并恢复关联', exact: true }).click();
  await panel().getByRole('alert').filter({ hasText: '只能核对原ID' }).waitFor();
  assert.equal(await panel().getByLabel('实施恢复变更集ID').inputValue(), duplicate.value.current.ref.stableId);
  v = await call({ action: 'read', id }); assert.equal(v.current.changeId, originalChangeId); assert.equal(v.current.version, originalVersion);
  await capture('implementation-recovery-refuses-replacement.png');
  await panel().getByLabel('实施恢复变更集ID').fill(originalChangeId);
  await panel().getByRole('button', { name: '核对原变更集并恢复关联', exact: true }).click();
  await panel().getByRole('status').filter({ hasText: '已核对原变更集实际状态' }).waitFor();
  assert.equal(upstream.seen.length, 1); v = await call({ action: 'read', id }); assert.equal(v.current.changeId, originalChangeId); assert.equal(v.current.state, 'drafted'); assert.equal(v.plan.current.progress.generated, 0);
  await capture('implementation-recovery-original-id.png');
  results.push({ name: 'recovery-refuses-identical-patch-replacement-retains-input-and-reconciles-only-recorded-ID-without-replay', result: 'passed' });
  await panel().getByRole('button', { name: '应用实施变更集并关联计划', exact: true }).click(); await panel().getByRole('heading', { name: /^已应用，验收另列 ·/ }).waitFor(); v = await call({ action: 'read', id }); assert.equal(v.plan.current.progress.accepted, 0); assert.equal(v.plan.current.progress.generated, 1); assert.equal(v.changes.current.validations.find(c => c.name === 'project-runtime-validation').result, 'passed'); await capture('implementation-applied-not-accepted.png');
  results.push({ name: 'CAS-retained-draft-real-ChangeSet-diff-runtime-check-and-unaccepted-product', result: 'passed' });
  await app.close(); app = undefined; await launch(); assert.equal((await call({ action: 'read', id })).current.state, 'applied'); assert.equal(upstream.seen.length, 1); results.push({ name: 'full-Electron-restart-keeps-product-without-model-or-process-replay', result: 'passed' });
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, c }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.implementation(${JSON.stringify(c)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), c: implementationCommand(f.scope, { action: 'read', id }) }); assert.equal(foreign, true);
  await panel().getByText('冻结新的实施范围', { exact: true }).click(); await panel().getByLabel('实施描述', { exact: true }).fill('IPC失败时保留这段业务编辑'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('implementation:execute')); await panel().getByRole('button', { name: '读取实施记录与模型', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('实施描述', { exact: true }).inputValue(), 'IPC失败时保留这段业务编辑'); await capture('implementation-ipc-outage.png');
  results.push({ name: 'foreign-sender-denied-and-actual-IPC-outage-keeps-edit', result: 'passed' });
} catch (error) { process.exitCode = 1; results.push({ name: 'unexpected', result: 'failed', reason: String(error) }); console.error(error); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await upstream.close(); await writeFile(resolve(evidence, 'implementation-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', evidence, directory: f.directory, realModelRequests: 0, protocolRequests: upstream.seen.length, results }, null, 2)); }
