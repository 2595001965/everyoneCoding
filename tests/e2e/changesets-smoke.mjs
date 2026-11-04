import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { command } from '../fixtures/changeset-service.mjs';
import { root, run } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/changesets-ui'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T037-desktop-')); const database = resolve(userData, 'storage/everyonecode.sqlite'); const source = resolve(userData, 'source'); await mkdir(source);
const original = 'export const value = "原始源码";\r\n'; await writeFile(resolve(source, 'main.ts'), original); const store = new LocalStore(database); const identity = store.createIdentity('变更集验收'); const project = store.createProject(identity.ref.stableId, '三端变更集', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
const doc = new DocumentCenter(store).create(scope, '真实需求', 'requirements', '原始需求', 'text'); const memory = new MemoryCenter(store).execute(scope, { action: 'create', category: 'project', name: '真实记忆', body: '原始记忆', objects: [] }).current.memory; store.close();
let app, page; const checks = []; const panel = () => page.getByRole('region', { name: '变更集中心', exact: true });
const state = text => panel().getByRole('status').filter({ hasText: text }).waitFor();
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('heading', { name: '开发环境', exact: true }).waitFor();
  const active = await page.evaluate(() => window.everyonecode.storage());
  if (active.scope.projectId !== scope.projectId) {
    const select = { ...command(active.scope, { action: 'select-scope', scope }), name: 'storage.execute' }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), select)).ok, true);
    await page.getByRole('button', { name: '重新读取工作台', exact: true }).click();
  }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  const tab = page.getByRole('tab', { name: '变更集', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('变更集');
  await panel().getByRole('button', { name: '读取变更集', exact: true }).click(); await panel().getByRole('status').filter({ hasText: /变更集目录|存在未完成/ }).waitFor();
}
async function capture(name, focus = panel().getByRole('heading', { name: '变更集中心', exact: true })) { await focus.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
async function addFile(content) {
  await panel().getByText('准备局部修改', { exact: true }).click(); // current plan collapses the editor
  await panel().getByLabel('源码相对路径', { exact: true }).fill('main.ts'); await panel().getByRole('button', { name: '读取文件基线', exact: true }).click(); await state('变更集目录');
  await panel().getByLabel('文件修改内容', { exact: true }).fill(content); await panel().getByRole('button', { name: '加入文件修改', exact: true }).click();
}
async function current() { return (await page.evaluate(c => window.everyonecode.changes(c), command(scope, { action: 'list' }))).value.catalog.at(-1); }
try {
  await launch();
  // Editor is open initially; load the actual source from the controlled worker.
  await panel().getByLabel('源码相对路径', { exact: true }).fill('main.ts'); await panel().getByRole('button', { name: '读取文件基线', exact: true }).click(); await state('变更集目录'); assert.equal(await panel().getByLabel('文件修改内容', { exact: true }).inputValue(), original.replaceAll('\r\n', '\n')); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), original);
  await panel().getByLabel('文件修改内容', { exact: true }).fill('export const value = "修改源码";\n'); await panel().getByRole('button', { name: '加入文件修改', exact: true }).click();
  await panel().getByLabel('修改资料', { exact: true }).selectOption('document:' + doc.ref.stableId); await panel().getByLabel('资料修改内容', { exact: true }).fill('修改需求'); await panel().getByRole('button', { name: '加入资料修改', exact: true }).click();
  await panel().getByLabel('修改资料', { exact: true }).selectOption('memory:' + memory.ref.stableId); await panel().getByLabel('资料修改内容', { exact: true }).fill('修改记忆'); await panel().getByRole('button', { name: '加入资料修改', exact: true }).click();
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '先保存或放弃“变更集”中的编辑' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: '变更集', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('region', { name: '本地资料与恢复', includeHidden: true }).evaluate(e => Boolean(e.closest('[inert]'))), true);
  assert.equal(await panel().getByLabel('文件修改内容', { exact: true }).inputValue(), 'export const value = "修改源码";\n');
  await page.getByRole('tab', { name: '变更集', exact: true }).click();
  await panel().getByRole('button', { name: '生成差异预览', exact: true }).click(); await state('差异已保存'); assert.equal(await panel().getByRole('checkbox', { name: /^接受 / }).count(), 3); await capture('changes-preview.png', panel().getByRole('heading', { name: '审核 局部修改' }));
  await panel().getByRole('button', { name: '应用所选修改', exact: true }).click(); await state('已应用'); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), 'export const value = "修改源码";\n');
  let saved = new LocalStore(database); try { assert.equal(new DocumentCenter(saved).read(scope, doc.ref.stableId).body, '修改需求'); assert.equal(new MemoryCenter(saved).read(scope, memory.ref.stableId).memory.body, '修改记忆'); } finally { saved.close(); }
  await capture('changes-applied.png', panel().getByRole('button', { name: '撤销本次变更', exact: true }));
  await panel().getByRole('button', { name: '撤销本次变更', exact: true }).click(); await state('已撤销'); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), original);
  saved = new LocalStore(database); try { assert.equal(new DocumentCenter(saved).read(scope, doc.ref.stableId).body, '原始需求'); assert.equal(new MemoryCenter(saved).read(scope, memory.ref.stableId).memory.body, '原始记忆'); } finally { saved.close(); }
  checks.push({ name: 'actual-editor-diff-worker-source-doc-memory-apply-undo-draft-scope-lock', result: 'passed', screenshots: ['changes-preview.png', 'changes-applied.png'] });

  await addFile('用户审核后的修改'); await panel().getByRole('button', { name: '生成差异预览', exact: true }).click(); await state('差异已保存'); const stale = await current(); await writeFile(resolve(source, 'main.ts'), '外部作者修改'); await panel().getByRole('button', { name: '应用所选修改', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: '文件基线' }).waitFor(); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), '外部作者修改'); await capture('changes-conflict.png', panel().getByRole('alert')); await writeFile(resolve(source, 'main.ts'), original);
  checks.push({ name: 'actual-post-review-external-file-edit-refused-with-visible-recovery', result: 'passed', screenshot: 'changes-conflict.png' });

  const wrong = await page.evaluate(c => window.everyonecode.changes(c), command({ ...scope, projectId: createStableId() }, { action: 'list' })); assert.equal(wrong.error.code, 'CONFLICT');
  const future = { ...command(scope, { action: 'list' }), protocolVersion: { major: 2, minor: 0 } }; assert.equal(await page.evaluate(c => window.everyonecode.changes(c).then(() => false, () => true), future), true);
  const denied = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const other = new BrowserWindow({ show: false, webPreferences: { preload, nodeIntegration: false, contextIsolation: true, sandbox: true } }); try { await other.loadURL('everyonecode://app/index.html'); return await other.webContents.executeJavaScript(`window.everyonecode.changes(${JSON.stringify(command)}).then(()=>false,e=>String(e).includes('Rejected IPC sender'))`); } finally { other.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: command(scope, { action: 'list' }) }); assert.equal(denied, true); assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process]), ['undefined', 'undefined']);
  checks.push({ name: 'actual-ipc-foreign-sender-scope-future-major-and-renderer-isolation', result: 'passed' });

  // Plan still has the original baseline: crash a separate real native host during its apply.
  await app.close(); app = undefined; const crash = await run(process.execPath, ['tests/fixtures/changeset-crash.mjs', database, JSON.stringify(scope), resolve(userData, 'storage/changesets'), stale.ref.stableId, 'file:0'], { echo: false }); assert.equal(crash.exitCode, 73, crash.output);
  await launch(); await panel().getByRole('button', { name: /^局部修改 · applying/ }).click(); await state('已处理文件'); await capture('changes-interrupted.png'); await panel().getByRole('button', { name: '恢复中断变更', exact: true }).click(); await state('已恢复到开始前'); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), original); await capture('changes-recovered.png', panel().getByRole('button', { name: '恢复中断变更', exact: true }));
  checks.push({ name: 'native-process-crash-full-desktop-restart-read-journal-and-visible-recovery', result: 'passed', crashExitCode: crash.exitCode, screenshots: ['changes-interrupted.png', 'changes-recovered.png'] });

  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('changes:execute')); await panel().getByRole('button', { name: '核对持久结果', exact: true }).click(); await panel().getByRole('alert').waitFor(); await capture('changes-disconnected.png', panel().getByRole('alert')); await app.close(); app = undefined;
  await launch(); await panel().getByRole('button', { name: /^局部修改 · recovered/ }).first().click(); await panel().getByLabel('恢复日志', { exact: true }).waitFor(); await capture('changes-reopened.png'); assert.equal(await readFile(resolve(source, 'main.ts'), 'utf8'), original);
  checks.push({ name: 'actual-handler-outage-uncertain-result-and-full-client-restart-history', result: 'passed', screenshots: ['changes-disconnected.png', 'changes-reopened.png'] });
  console.log('T037 actual Electron/worker/SQLite/files/diff/undo/crash recovery/isolation passed.');
} catch (error) { await page?.screenshot({ path: resolve(evidence, 'changes-smoke-failure.png') }).catch(() => {}); checks.push({ name: 'changesets-smoke', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1; }
finally { await app?.close(); await writeFile(resolve(evidence, 'changesets-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), userData, database, scope, result: process.exitCode ? 'failed' : 'passed', checks }, null, 2)); }
