import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { root } from '../../tooling/process.mjs';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { advanceSavedEntity } from '../../packages/domain/dist/index.js';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/T003'); await mkdir(evidence, { recursive: true });
const runtime = resolve(root, 'artifacts/runtime'); await mkdir(runtime, { recursive: true });
const userData = await mkdtemp(resolve(runtime, 'T003-desktop-')); const database = resolve(userData, 'storage/everyonecode.sqlite');
let app; let page; const checks = [];
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow();
  await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await page.getByRole('button', { name: '读取本地资料', exact: true }).click();
  await page.getByRole('region', { name: '本地资料与恢复' }).getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
}
const panel = () => page.getByRole('region', { name: '本地资料与恢复' });
const success = text => panel().getByRole('status').filter({ hasText: text }).waitFor();
async function createProject(name) { await panel().getByLabel('新身份或项目名称').fill(name); await panel().getByRole('button', { name: '创建项目范围', exact: true }).click(); await success('已创建三端项目资料范围'); }
async function selectScope(identity, project = '') {
  if (await panel().getByLabel('本地身份', { exact: true }).inputValue() !== identity) { await panel().getByLabel('本地身份', { exact: true }).selectOption(identity); await success('已切换身份'); }
  if (project && await panel().getByLabel('资料范围', { exact: true }).inputValue() !== project) { await panel().getByLabel('资料范围', { exact: true }).selectOption(project); await success('已切换项目范围'); }
}
try {
  await launch();
  const initial = await page.evaluate(() => window.everyonecode.storage()); const identity = initial.scope.identityId;
  await createProject('本地验收甲项目'); const first = await page.evaluate(() => window.everyonecode.storage()); const project = first.scope.projectId;
  await panel().getByRole('button', { name: '新建记忆', exact: true }).click(); await success('资料已创建');
  await panel().getByLabel('资料正文', { exact: true }).fill('真实持久化：登录失败，重启后恢复'); await success('已自动保存到 SQLite');
  await panel().getByLabel('资料名称', { exact: true }).fill('验收记忆'); await success('已自动保存到 SQLite');
  const saved = await page.evaluate(() => window.everyonecode.storage()); const memory = saved.records.find(record => record.entity.ref.kind === 'memory').entity;
  assert.equal(memory.ref.version, 3); assert.deepEqual((await readFile(database)).subarray(0, 15).toString(), 'SQLite format 3');
  await panel().getByRole('button', { name: '保存范围快照', exact: true }).click(); await success('当前范围的一致快照已保存');
  await panel().screenshot({ path: resolve(evidence, 'desktop-saved.png') });
  await app.close(); app = undefined; await launch();
  await panel().getByLabel('资料范围', { exact: true }).selectOption(project); await success('已切换项目范围');
  await panel().getByRole('button', { name: /验收记忆 · memory/ }).click();
  assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), memory.body);
  assert.equal((await page.evaluate(() => window.everyonecode.storage())).records.find(record => record.entity.ref.stableId === memory.ref.stableId).entity.ref.version, 3);
  await panel().getByRole('button', { name: '查看版本', exact: true }).click(); await success('版本历史已读取');
  await panel().getByRole('button', { name: '恢复 v1', exact: true }).click(); await success('历史内容已恢复为新版本');
  assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), '');
  await panel().getByRole('button', { name: '恢复此快照', exact: true }).click(); await success('快照已恢复');
  assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), memory.body);
  await panel().getByRole('button', { name: '归档资料', exact: true }).click(); await success('资料已软归档');
  await panel().getByLabel('查看归档', { exact: true }).check(); await success('已读取归档资料');
  await panel().getByRole('button', { name: /验收记忆 · memory/ }).click(); await panel().getByRole('button', { name: '取消归档', exact: true }).click(); await success('已取消归档');
  await panel().getByLabel('查看归档', { exact: true }).uncheck(); await success('已读取活动资料');
  await panel().getByLabel('检索本地资料', { exact: true }).fill('登录'); await panel().getByRole('button', { name: '检索', exact: true }).click(); await success('检索完成');
  assert.equal(await panel().getByRole('button', { name: /验收记忆 · memory/ }).count(), 1);
  await panel().getByRole('button', { name: /验收记忆 · memory/ }).click();
  checks.push({ name: 'desktop-real-sqlite-autosave-restart-history-snapshot-archive-short-chinese-search', result: 'passed', memoryId: memory.ref.stableId, identity, project, screenshot: 'desktop-saved.png' });

  // Update through a second real connection while the UI still has the old version.
  const { LocalStore } = await import('../../packages/storage/dist/index.js'); const external = new LocalStore(database);
  try { const latest = external.get({ identityId: identity, projectId: project }, { kind: 'memory', stableId: memory.ref.stableId }).entity;
    external.save({ identityId: identity, projectId: project }, { entity: { ...advanceSavedEntity(latest, latest.ref.version + 1), body: '其他窗口已成功保存' }, expectedVersion: latest.ref.version });
  } finally { external.close(); }
  await panel().getByLabel('资料正文', { exact: true }).fill('冲突编辑不会覆盖'); await panel().getByRole('alert').filter({ hasText: 'CONFLICT' }).waitFor();
  assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), '冲突编辑不会覆盖');
  await panel().screenshot({ path: resolve(evidence, 'desktop-conflict.png') });
  await panel().getByRole('button', { name: '读取已保存版本', exact: true }).click(); await success('已读取最后成功保存的状态');
  assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), '其他窗口已成功保存');
  await panel().getByLabel('资料正文', { exact: true }).fill('冲突恢复后保存成功'); await success('已自动保存到 SQLite');
  checks.push({ name: 'real-second-writer-conflict-retains-editor-and-explicit-reload-retry', result: 'passed', screenshot: 'desktop-conflict.png' });
  await createProject('本地验收乙项目'); assert.equal(await panel().getByRole('button', { name: /验收记忆 · memory/ }).count(), 0);
  const secondProject = (await page.evaluate(() => window.everyonecode.storage())).scope.projectId;
  await panel().getByLabel('新身份或项目名称').fill('第二本地身份'); await panel().getByRole('button', { name: '创建本地身份', exact: true }).click(); await success('已创建本地身份');
  const secondIdentity = (await page.evaluate(() => window.everyonecode.storage())).scope.identityId;
  assert.equal(await panel().getByRole('button', { name: /验收记忆 · memory/ }).count(), 0); assert.equal(await panel().getByLabel('资料范围', { exact: true }).locator('option').count(), 1);
  const wrong = storageCommand({ identityId: secondIdentity, projectId: project }, { action: 'list' }); assert.equal((await page.evaluate(command => window.everyonecode.storage(command), wrong)).error.code, 'CONFLICT');
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => {
    const window = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    try { await window.loadURL('data:text/html,<html>foreign</html>'); return await window.webContents.executeJavaScript(`window.everyonecode.storage(${JSON.stringify(command)}).then(()=>false,error=>String(error).includes('Rejected IPC sender'))`); }
    finally { window.destroy(); }
  }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: wrong }); assert.equal(foreign, true);
  await panel().screenshot({ path: resolve(evidence, 'desktop-isolation.png') });
  await selectScope(identity, project); await panel().getByRole('button', { name: /验收记忆 · memory/ }).click(); assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), '冲突恢复后保存成功');
  checks.push({ name: 'real-desktop-identity-project-scope-and-foreign-ipc-rejection', result: 'passed', secondIdentity, secondProject, foreignSenderRejected: foreign, screenshot: 'desktop-isolation.png' });
  // Remove the actual IPC handler, verify UI failure then restart and read committed state.
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('storage:execute'));
  await panel().getByRole('button', { name: '读取本地资料', exact: true }).click(); await panel().getByRole('alert').waitFor();
  await panel().screenshot({ path: resolve(evidence, 'desktop-disconnected.png') });
  await app.close(); app = undefined; await launch(); await selectScope(identity, project);
  await panel().getByRole('button', { name: /验收记忆 · memory/ }).click(); assert.equal(await panel().getByLabel('资料正文', { exact: true }).inputValue(), '冲突恢复后保存成功');
  checks.push({ name: 'actual-ipc-outage-and-restart-recovery', result: 'passed', screenshot: 'desktop-disconnected.png' });
  await app.close(); app = undefined;
  // Future schema refusal is a real database error rendered in the desktop, never a success stub.
  const raw = new DatabaseSync(database); raw.exec('PRAGMA user_version=99'); raw.close();
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow();
  await panel().getByRole('button', { name: '读取本地资料', exact: true }).click(); await panel().getByRole('alert').waitFor();
  assert.match(await panel().getByRole('alert').innerText(), /UNAVAILABLE|UNSUPPORTED_VERSION/); await panel().screenshot({ path: resolve(evidence, 'desktop-migration-refused.png') });
  checks.push({ name: 'real-future-database-format-refusal-ui', result: 'passed', screenshot: 'desktop-migration-refused.png' });
  await app.close(); app = undefined;
  const restore = new DatabaseSync(database); restore.exec('PRAGMA user_version=4'); restore.close();
  console.log('Real Electron / SQLite autosave, restart, scope isolation, conflict, archive, snapshots and failure recovery passed.');
} catch (error) {
  await page?.screenshot({ path: resolve(evidence, 'storage-smoke-failure.png') }).catch(() => {});
  checks.push({ name: 'storage-smoke', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1;
} finally {
  await app?.close();
  await writeFile(resolve(evidence, 'storage-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, database,
    migrationFilesRetained: await readdir(resolve(userData, 'storage')).catch(() => []), checks }, null, 2) + '\n');
}
