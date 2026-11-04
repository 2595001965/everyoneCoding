import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { annotationFixture } from '../fixtures/annotations.mjs';
import { annotationCommand, objectKey } from '../../packages/annotations/dist/protocol.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/annotations-ui'); await mkdir(evidence, { recursive: true });
const f = await annotationFixture(); f.store.close(); let app, page; const checks = [], notes = [];
const panel = () => page.getByRole('region', { name: '对象备注与关联', exact: true });
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory, TEMP: f.directory, TMP: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const state = await page.evaluate(() => window.everyonecode.storage()); if (state.scope.projectId !== f.scope.projectId) {
    const command = { ...annotationCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } };
    assert.equal((await page.evaluate(c => window.everyonecode.storage(c), command)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor();
  }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).check();
  await panel().getByRole('button', { name: '读取对象与备注', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
}
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.annotations(c), annotationCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r)); return r.value; }
async function select(id) { await panel().getByLabel('备注目标', { exact: true }).selectOption('element:' + id); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor(); }
async function capture(name) { await panel().getByRole('heading', { name: '对象备注与关联', exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch();
  for (const info of f.designs) {
    await select(info.buttonId); await panel().getByLabel('对象备注', { exact: true }).fill(info.target + '验收备注：失败可恢复');
    assert.equal(await page.getByLabel('属性与上下文', { exact: true }).isDisabled(), true);
    await panel().getByRole('button', { name: '保存对象备注', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="对象备注"]')?.value === '');
    const v = await call({ action: 'read' }), n = v.notes.find(n => n.annotation.objects.some(r => r.stableId === info.buttonId)); assert.equal(n.state, 'associated'); notes.push(n.annotation); await capture('annotation-' + info.target + '-design.png');
  }
  checks.push({ name: 'actual-Electron-SQLite-worker-IPC-three-target-DESIGN-selection-and-note-save', result: 'passed', nativeMobile: false });
  await panel().getByText('登记普通源码的页面检查范围', { exact: true }).click();
  await panel().getByLabel('页面范围名称', { exact: true }).fill('普通源码的用户检查范围'); await panel().getByLabel('页面范围路径', { exact: true }).fill('/manual-scope'); await panel().getByLabel('页面范围平台', { exact: true }).selectOption('android');
  assert.equal(await page.getByLabel('属性与上下文', { exact: true }).isDisabled(), true, 'page scope draft cannot be hidden');
  await panel().getByRole('button', { name: '登记页面范围', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
  const manual = (await call({ action: 'read' })).catalog.find(c => c.name === '普通源码的用户检查范围'); assert.equal(manual.targetPlatform, 'android'); assert.equal(await panel().getByLabel('备注目标', { exact: true }).inputValue(), objectKey(manual.target.ref));
  await panel().getByText('登记普通源码的页面检查范围', { exact: true }).click();
  checks.push({ name: 'explicit-user-page-inspection-scope-visual-create-draft-guard-and-real-SQLite-catalog', result: 'passed' });
  // Mutate the actual design through its normal narrow IPC, never a fake UI bridge.
  for (const info of f.designs) {
    const designCommand = payload => ({ ...annotationCommand(f.scope, { action: 'read' }), name: 'design.execute', payload });
    const read = await page.evaluate(c => window.everyonecode.design(c), designCommand({ action: 'read', id: info.design.ref.stableId })); assert.equal(read.ok, true);
    const d = structuredClone(read.value.state.design); d.nodes.find(n => n.id === info.buttonId).name = '重命名后仍关联';
    const saved = await page.evaluate(c => window.everyonecode.design(c), designCommand({ action: 'commit', id: d.ref.stableId, expectedVersion: d.ref.version, design: d }));
    if (info.target === 'ios') {
      assert.equal(saved.ok, false); assert.equal(saved.error.code, 'UNSUPPORTED_FEATURE');
      const preserved = await page.evaluate(c => window.everyonecode.design(c), designCommand({ action: 'read', id: d.ref.stableId }));
      assert.deepEqual(preserved.value.state.design, read.value.state.design, 'Paused Apple history must remain readable and unchanged');
    } else assert.equal(saved.ok, true, JSON.stringify(saved));
  }
  await panel().getByRole('button', { name: '读取对象与备注', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
  for (const n of notes) assert.equal((await call({ action: 'read', id: n.ref.stableId })).notes.find(x => x.annotation.ref.stableId === n.ref.stableId).state, 'associated');
  checks.push({ name: 'Web-Android-design-rename-and-readonly-Apple-history-preserve-stable-associations', result: 'passed' });
  await select(f.designs[0].buttonId);
  await panel().getByRole('button', { name: '编辑备注与历史', exact: true }).click(); await panel().getByLabel('对象备注', { exact: true }).fill('用户未提交的竞争草稿');
  await call({ action: 'edit', id: notes[0].ref.stableId, expectedVersion: 1, body: '另一个实际写入者', status: 'open' });
  await panel().getByRole('button', { name: '保存对象备注', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('对象备注', { exact: true }).inputValue(), '用户未提交的竞争草稿'); await capture('annotation-conflict.png');
  await panel().getByRole('button', { name: '读取对象与备注', exact: true }).click(); await panel().getByRole('button', { name: '采用最新版本继续编辑草稿', exact: true }).click(); await panel().getByRole('button', { name: '保存对象备注', exact: true }).click(); await page.waitForFunction(() => document.querySelector('[aria-label="对象备注"]')?.value === '');
  assert.equal((await call({ action: 'read', id: notes[0].ref.stableId })).current.ref.version, 3); checks.push({ name: 'real-second-writer-CAS-failure-draft-retained-explicit-version-recovery', result: 'passed' });
  await panel().getByLabel('关联功能', { exact: true }).selectOption(objectKey(f.feature.ref)); await panel().getByLabel('关联页面', { exact: true }).selectOption('page:' + f.designs[0].design.pages[0].id); await panel().getByRole('button', { name: '关联功能与页面', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
  const v = await call({ action: 'read' }); const target = v.catalog.find(c => c.target.ref.stableId === f.designs[0].buttonId).target;
  assert.ok((await call({ action: 'read', target })).edges.some(e => e.label === 'feature_page')); await capture('annotation-relations.png'); checks.push({ name: 'visual-feature-page-link-and-expand-real-graph', result: 'passed' });
  await panel().getByRole('button', { name: '读取对象与备注', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
  const projectNode = '三端对象备注项目 · ' + f.scope.projectId.slice(0, 8);
  await panel().getByLabel('对象关联图', { exact: true }).getByRole('button', { name: projectNode, exact: true }).first().click();
  await page.waitForFunction(id => document.querySelector('[aria-label="备注目标"]')?.value === 'project:' + id, f.scope.projectId);
  await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
  assert.match(await panel().getByLabel('对象关联图', { exact: true }).innerText(), /项目包含/); assert.match(await panel().getByLabel('对象关联图', { exact: true }).innerText(), /事项创建/); await capture('annotation-project-graph.png');
  const android = f.designs[1], dc = payload => ({ ...annotationCommand(f.scope, { action: 'read' }), name: 'design.execute', payload });
  const actual = await page.evaluate(c => window.everyonecode.design(c), dc({ action: 'read', id: android.design.ref.stableId })); assert.equal(actual.ok, true);
  const changed = structuredClone(actual.value.state.design), replacementId = createStableId(), removed = changed.nodes.find(n => n.id === android.buttonId);
  changed.nodes = changed.nodes.filter(n => n.id !== android.buttonId); changed.nodes.push({ ...removed, id: replacementId }); changed.nodes[0].children = changed.nodes[0].children.map(id => id === android.buttonId ? replacementId : id);
  assert.equal((await page.evaluate(c => window.everyonecode.design(c), dc({ action: 'commit', id: changed.ref.stableId, expectedVersion: changed.ref.version, design: changed }))).ok, true);
  await panel().getByRole('button', { name: '读取对象与备注', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor(); await capture('annotation-pending-deletion.png');
  assert.equal((await call({ action: 'read' })).notes.find(n => n.annotation.ref.stableId === notes[1].ref.stableId).state, 'pending');
  await select(replacementId); await panel().getByLabel('重新绑定原因', { exact: true }).fill('核对删除后的新定义，显式重新绑定'); await panel().getByRole('button', { name: '重新绑定此备注', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取保存结果' }).waitFor();
  const rebound = (await call({ action: 'read', id: notes[1].ref.stableId })).current; assert.equal(rebound.objects[0].stableId, replacementId); assert.equal(rebound.annotationInfo.provenance.at(-1).previous[0].stableId, android.buttonId); assert.equal(rebound.source, notes[1].source); await capture('annotation-explicit-rebind.png'); checks.push({ name: 'real-design-delete-same-name-replacement-pending-and-visual-explicit-rebind-retains-original-source', result: 'passed' });
  const wrong = await page.evaluate(c => window.everyonecode.annotations(c), annotationCommand({ ...f.scope, projectId: createStableId() }, { action: 'read' })); assert.equal(wrong.ok, false);
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('everyonecode://app/index.html'); return await w.webContents.executeJavaScript(`window.everyonecode.annotations(${JSON.stringify(command)}).then(()=>false,()=>true)`); } finally { w.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: annotationCommand(f.scope, { action: 'read' }) }); assert.equal(foreign, true);
  await app.close(); app = undefined; await launch(); const reopened = await call({ action: 'read' }); assert.equal(reopened.notes.length, 3); assert.equal(reopened.notes.find(n => n.annotation.ref.stableId === notes[0].ref.stableId).annotation.body, '用户未提交的竞争草稿'); await capture('annotation-reopened.png'); checks.push({ name: 'scope-foreign-sender-rejection-and-real-full-Electron-reopen', result: 'passed' });
  await select(f.designs[0].buttonId); await panel().getByLabel('对象备注', { exact: true }).fill('断连后应保留草稿'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('annotations:execute')); await panel().getByRole('button', { name: '保存对象备注', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.equal(await panel().getByLabel('对象备注', { exact: true }).inputValue(), '断连后应保留草稿'); await capture('annotation-disconnected.png'); checks.push({ name: 'actual-missing-IPC-handler-reports-failure-retains-draft', result: 'passed' });
} catch (error) { console.error(error); process.exitCode = 1; checks.push({ name: 'unexpected-failure', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'annotation-failure.png') }).catch(() => {}); }
finally { await app?.close(); await writeFile(resolve(evidence, 'annotations-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, directory: f.directory, nativeAndroid: false, nativeApple: false, note: 'Actual Electron design selections/SQLite/IPC; no native mobile runtime claimed. Native Apple checks inherited from T030.' }, null, 2)); }
