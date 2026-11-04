import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron } from 'playwright';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { designCommand } from '../../packages/design-engine/dist/service.js';
import { authoredDesign } from '../fixtures/design.mjs';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/T021'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T021-desktop-')); const database = resolve(userData, 'storage/everyonecode.sqlite'); const checks = [];
let app; let page; let scope; let webId; let ids;
const panel = () => page.getByRole('region', { name: '跨端设计模型与历史' });
const success = value => panel().getByRole('status').filter({ hasText: value }).waitFor();
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await page.getByRole('status').filter({ hasText: '工作台已读取；布局按身份和项目保存' }).waitFor();
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
}
async function capture(name, focus = panel().getByRole('heading', { name: '跨端设计模型与历史', exact: true })) { await focus.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
const savedJson = async () => JSON.parse(await panel().getByLabel('设计 JSON', { exact: true }).inputValue());
async function save(design) { await panel().getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(design, null, 2)); await panel().getByRole('button', { name: '保存设计事务', exact: true }).click(); await success('设计事务已保存'); }
async function openDesign() {
  const tab = page.getByRole('tab', { name: '设计模型', exact: true });
  if (!await tab.count()) await page.getByLabel('打开工作台标签', { exact: true }).selectOption('设计模型'); else await tab.click();
  await panel().getByRole('button', { name: '读取设计目录', exact: true }).click(); await success('设计目录已读取');
}
try {
  await launch(); const storage = page.getByRole('region', { name: '本地资料与恢复' });
  await storage.getByRole('button', { name: '读取本地资料', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
  await storage.getByLabel('新身份或项目名称').fill('三端设计模型验收'); await storage.getByRole('button', { name: '创建项目范围', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '已创建项目资料范围' }).waitFor();
  scope = (await page.evaluate(() => window.everyonecode.storage())).scope; await openDesign();
  await panel().getByLabel('设计名称', { exact: true }).fill('Web事项设计'); await panel().getByRole('button', { name: '新建设计', exact: true }).click(); await success('设计已创建');
  const created = await savedJson(); webId = created.ref.stableId; const fixture = authoredDesign(created.ref); ids = fixture.ids; await save(fixture.design);
  assert.match(await panel().innerText(), /共 3 个页面实例/); const shared = panel().locator('summary').filter({ hasText: '共享卡片' }); await shared.click(); assert.match(await panel().innerText(), new RegExp(ids.unusedInstance)); await shared.click();
  await panel().getByRole('button', { name: '转换前预检', exact: true }).click(); await success('转换预检完成'); await panel().getByRole('heading', { name: '契约预检通过；尚未生成或构建源码', exact: true }).waitFor();
  await capture('design-web.png');
  checks.push({ name: 'real-electron-sqlite-web-transaction-component-instances-and-conversion-contract', result: 'passed', id: webId, screenshot: 'design-web.png' });

  await panel().getByRole('button', { name: '保存设计快照', exact: true }).click(); await success('设计快照已保存');
  const original = await savedJson(); const changed = structuredClone(original); changed.nodes.find(node => node.id === ids.text).props.text = '实际桌面修改'; await save(changed);
  await panel().getByRole('button', { name: '撤销设计', exact: true }).click(); await success('已撤销'); assert.equal((await savedJson()).nodes.find(node => node.id === ids.text).props.text, '模板标题');
  await panel().getByRole('button', { name: '重做设计', exact: true }).click(); await success('已重做'); assert.equal((await savedJson()).nodes.find(node => node.id === ids.text).props.text, '实际桌面修改');
  await panel().getByRole('button', { name: '恢复设计快照', exact: true }).click(); await success('设计快照已恢复'); assert.equal((await savedJson()).nodes.find(node => node.id === ids.text).props.text, '模板标题');
  await capture('design-history.png', panel().getByRole('button', { name: '恢复设计快照', exact: true })); checks.push({ name: 'real-ui-undo-redo-and-snapshot-restoration', result: 'passed', screenshot: 'design-history.png' });

  const unsupported = await savedJson(); unsupported.nodes.find(node => node.id === ids.text).layout.mode = 'grid'; unsupported.nodes.find(node => node.id === ids.button).events.push({ trigger: 'custom', action: 'custom', payload: '不执行的资料' }); await save(unsupported);
  await panel().getByRole('button', { name: '转换前预检', exact: true }).click(); await success('转换预检完成'); await panel().getByRole('heading', { name: '转换被阻止', exact: true }).waitFor();
  const diagnostic = panel().getByLabel('转换契约诊断', { exact: true }); assert.match(await diagnostic.innerText(), /UNSUPPORTED_LAYOUT/); assert.match(await diagnostic.innerText(), /UNSUPPORTED_EVENT/); assert.match(await diagnostic.innerText(), /可转换语义节点 0/);
  await capture('design-unsupported.png', diagnostic); checks.push({ name: 'actual-unsupported-layout-event-preflight-ui-with-zero-output', result: 'passed', screenshot: 'design-unsupported.png' });
  await panel().getByRole('button', { name: '撤销设计', exact: true }).click(); await success('已撤销');

  const external = new LocalStore(database); try { const engine = new DesignEngine(external); const state = engine.read(scope, webId).state; const next = structuredClone(state.design); next.name = '第二连接保存'; engine.commit(scope, webId, state.design.ref.version, next); } finally { external.close(); }
  const stale = await savedJson(); stale.name = '不会覆盖的冲突草稿'; await panel().getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(stale, null, 2)); await panel().getByRole('button', { name: '保存设计事务', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'CONFLICT' }).waitFor();
  assert.match(await panel().getByRole('alert').innerText(), /expectedVersion|version/);
  assert.equal((await savedJson()).name, '不会覆盖的冲突草稿'); await capture('design-conflict.png', panel().getByRole('alert'));
  await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await success('已读取设计保存版本'); assert.equal((await savedJson()).name, '第二连接保存');
  const broken = await savedJson(); broken.nodes[0].children.push(broken.nodes[0].id); await panel().getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(broken, null, 2)); await panel().getByRole('button', { name: '保存设计事务', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByRole('alert').innerText(), /CONFLICT/);
  await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await success('已读取设计保存版本');
  checks.push({ name: 'second-real-sqlite-writer-cas-conflict-draft-retention-and-invalid-graph-refusal', result: 'passed', screenshot: 'design-conflict.png' });

  // Block the real SQLite writer, cancel only the UI wait, release the lock and check the actual commit.
  const cancelDraft = await savedJson(); cancelDraft.name = '取消等待后已提交'; const blocker = new DatabaseSync(database); blocker.exec('BEGIN IMMEDIATE');
  try {
    await panel().getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(cancelDraft, null, 2)); await panel().getByRole('button', { name: '保存设计事务', exact: true }).click();
    await panel().getByRole('button', { name: '取消等待', exact: true }).click(); await success('已取消等待'); blocker.exec('ROLLBACK');
  } finally { blocker.close(); }
  await page.waitForFunction(async ({ scope, id, version }) => {
    const raw = await window.everyonecode.storage(); const record = raw.records.find(record => record.entity.ref.stableId === id); return raw.scope.projectId === scope.projectId && record?.entity.ref.version === version + 1;
  }, { scope, id: webId, version: cancelDraft.ref.version });
  assert.match(await panel().getByRole('status', { name: '设计事务状态', exact: true }).innerText(), /已取消等待/);
  await capture('design-cancel.png', panel().getByRole('status', { name: '设计事务状态', exact: true }));
  await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await success('已读取设计保存版本'); assert.equal((await savedJson()).name, '取消等待后已提交');
  checks.push({ name: 'real-sqlite-contention-cancelled-wait-does-not-claim-rollback-and-explicit-reload', result: 'passed', screenshot: 'design-cancel.png' });

  const appleOption = panel().getByLabel('设计目标', { exact: true }).locator('option[value="ios"]');
  const appleOptionState = await appleOption.evaluate(option => ({ html: option.outerHTML, disabled: option.disabled, selected: option.selected, url: location.href }));
  await writeFile(resolve(evidence, 'apple-option.json'), JSON.stringify(appleOptionState, null, 2));
  assert.equal(await appleOption.evaluate(option => option.disabled && option.matches(':disabled')), true, JSON.stringify(appleOptionState));
  const targetSelect = panel().getByLabel('设计目标', { exact: true }); await targetSelect.focus(); await targetSelect.press('End'); assert.equal(await targetSelect.inputValue(), 'android', 'native keyboard must skip suspended iOS'); await targetSelect.press('Home');
  const refusedApple = await page.evaluate(command => window.everyonecode.design(command), designCommand(scope, { action: 'create', name: '应被拒绝的 Apple 设计', target: 'ios' })); assert.equal(refusedApple.ok, false); assert.equal(refusedApple.error.code, 'UNSUPPORTED_FEATURE');
  checks.push({ name: 'Apple-option-native-disabled-keyboard-skips-and-backend-rejects-new-design', result: 'passed' });
  for (const target of ['android']) {
    await panel().getByLabel('设计名称', { exact: true }).fill(target + '事项设计'); await panel().getByLabel('设计目标', { exact: true }).selectOption(target); await panel().getByRole('button', { name: '新建设计', exact: true }).click(); await success('设计已创建');
    const created = await savedJson(); await save(authoredDesign(created.ref, target).design); await panel().getByRole('button', { name: '转换前预检', exact: true }).click(); await success('转换预检完成'); await panel().getByRole('heading', { name: '契约预检通过；尚未生成或构建源码', exact: true }).waitFor();
    assert.match(await panel().getByLabel('转换契约诊断', { exact: true }).innerText(), new RegExp('flutter · ' + target)); await capture('design-' + target + '.png', panel().getByLabel('转换契约诊断', { exact: true }));
  }
  checks.push({ name: 'android-persisted-semantic-design-and-apple-disabled-contracts-no-native-runtime-claim', result: 'passed', screenshots: ['design-android.png'] });

  const wrong = designCommand({ ...scope, projectId: scope.identityId }, { action: 'read', id: webId }); assert.equal((await page.evaluate(command => window.everyonecode.design(command), wrong)).error.code, 'CONFLICT');
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => {
    const window = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    try { await window.loadURL('data:text/html,<html>foreign</html>'); return await window.webContents.executeJavaScript(`window.everyonecode.design(${JSON.stringify(command)}).then(()=>false,error=>String(error).includes('Rejected IPC sender'))`); } finally { window.destroy(); }
  }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: wrong }); assert.equal(foreign, true);
  checks.push({ name: 'real-desktop-foreign-ipc-and-cross-project-rejection', result: 'passed' });

  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('design:execute'));
  await panel().getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await panel().getByRole('alert').waitFor(); await capture('design-disconnected.png', panel().getByRole('alert'));
  await app.close(); app = undefined; await launch(); await openDesign(); await panel().getByRole('button', { name: /取消等待后已提交 · web/ }).click(); await success('已读取设计保存版本');
  const restored = await savedJson(); assert.equal(restored.ref.stableId, webId); assert.equal(restored.nodes.find(node => node.id === ids.text).props.text, '模板标题'); assert.ok(restored.nodes.find(node => node.id === ids.text).platformExtensions.ios.semanticsLabel);
  assert.match(await panel().innerText(), /共 3 个页面实例/); await capture('design-reopened.png');
  checks.push({ name: 'actual-handler-outage-and-full-electron-restart-recovery-with-identities-and-extensions', result: 'passed', screenshots: ['design-disconnected.png', 'design-reopened.png'] });
  console.log('Real design model / SQLite / Electron transactions, diagnostics, history, conflict, cancellation, isolation and restart passed.');
} catch (error) { await page?.screenshot({ path: resolve(evidence, 'design-smoke-failure.png') }).catch(() => {}); checks.push({ name: 'design-smoke', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1; }
finally { await app?.close(); await writeFile(resolve(evidence, 'design-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, database, scope, checks }, null, 2) + '\n'); }
