import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { memoryCommand } from '../../packages/memory/dist/service.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/memory-ui'); await mkdir(evidence, { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T018-desktop-')); const database = resolve(userData, 'storage/everyonecode.sqlite'); const checks = [];
let app, page, scope, ids = {}, document, targets;
const panel = () => page.getByRole('region', { name: '记忆中心', exact: true });
const success = text => panel().getByRole('status').filter({ hasText: text }).waitFor();
async function connection(work) { const store = new LocalStore(database); try { return await work(new MemoryCenter(store), new DocumentCenter(store), store); } finally { store.close(); } }
const saved = id => connection(center => center.read(scope, id).memory);
async function launch() { const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE; app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('heading', { name: '开发环境', exact: true }).waitFor(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); }
async function open() { const tab = page.getByRole('tab', { name: '记忆中心', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('记忆中心'); await panel().getByRole('button', { name: '读取记忆目录', exact: true }).click(); await success('记忆目录已读取'); }
async function choose(id) { const memory = await saved(id); await panel().getByRole('button', { name: new RegExp('^' + memory.name + ' · ') }).click(); await success('已读取记忆保存版本'); }
async function reload() { await panel().getByRole('button', { name: '读取记忆保存版本', exact: true }).click(); await success('已读取记忆保存版本'); }
async function create(category, name, body, target) {
  await panel().getByLabel('新记忆名称', { exact: true }).fill(name); await panel().getByLabel('记忆类别', { exact: true }).selectOption(category); await panel().getByRole('button', { name: '新建记忆', exact: true }).click(); await success('记忆已创建');
  await panel().getByLabel('自动保存记忆', { exact: true }).uncheck(); await panel().getByLabel('记忆正文', { exact: true }).fill(body);
  if (target) await panel().getByLabel('记忆关联对象', { exact: true }).selectOption(target.kind + ':' + target.stableId);
  await panel().getByRole('button', { name: '保存记忆', exact: true }).click(); await success('记忆已保存');
  return await connection(center => center.execute(scope, { action: 'list', show: 'all' }).memories.find(r => r.memory.name === name).memory.ref.stableId);
}
async function screenshot(name, focus = panel().getByRole('heading', { name: '记忆中心', exact: true })) { await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await focus.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
async function link(id, anchor) { await choose(id); await panel().getByLabel('关联记忆的文档', { exact: true }).selectOption(document.ref.stableId); await panel().getByLabel('关联记忆的段落', { exact: true }).selectOption(anchor ?? ''); await panel().getByRole('button', { name: '关联文档到记忆', exact: true }).click(); await success('文档版本和引用范围已关联'); }
try {
  await launch(); const storage = page.locator('section[aria-label="本地资料与恢复"]:visible'); await storage.getByRole('button', { name: '读取本地资料', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
  const scopeName = page.locator('input[aria-label="新身份或项目名称"]:visible').last(); await scopeName.fill('T018五类记忆真实验收'); assert.equal(await scopeName.inputValue(), 'T018五类记忆真实验收'); const createScope = page.locator('section[aria-label="本地资料与恢复"]:visible').getByRole('button', { name: '创建项目范围', exact: true }); assert.equal(await createScope.isEnabled(), true, await storage.innerText()); await createScope.click(); await storage.getByRole('status').filter({ hasText: '已创建项目资料范围' }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  targets = await connection((_center, docs, store) => {
    const entities = ['feature', 'page', 'task'].map(kind => ({ schemaVersion: 1, ref: { ...scope, kind, stableId: createStableId(), version: 1 }, name: '真实' + kind, ...(kind === 'page' ? { target: 'web', route: '/' } : kind === 'feature' ? { description: '' } : { dependencies: [], objects: [], status: 'pending' }) }));
    for (const entity of entities) store.save(scope, { entity, expectedVersion: 0 }); document = docs.create(scope, '真实关联需求', 'requirements', '第一条约束\n\n第二条约束', 'text'); return entities.map(e => e.ref);
  });
  await open();
  for (const category of ['long_term', 'project', 'feature', 'page', 'problem']) {
    const target = category === 'feature' ? targets[0] : category === 'page' || category === 'problem' ? targets[1] : undefined;
    ids[category] = await create(category, '验收' + category, '中文规则：' + category, target); await panel().getByRole('button', { name: '确认记忆', exact: true }).click(); await success('记忆当前版本已明确确认'); assert.equal((await saved(ids[category])).status, 'active');
    await panel().getByRole('button', { name: '删除记忆', exact: true }).click(); await success('记忆已软删除'); assert.equal((await saved(ids[category])).memoryInfo.deleted, true);
    await panel().getByRole('button', { name: '恢复记忆', exact: true }).click(); await success('记忆已恢复'); assert.equal((await saved(ids[category])).memoryInfo.deleted, false);
  }
  await panel().getByLabel('记忆搜索', { exact: true }).fill('中文规则'); await panel().getByRole('button', { name: '搜索记忆', exact: true }).click(); await success('记忆全文搜索完成'); assert.equal(await panel().locator('.storage-records > li').count(), 5);
  await panel().getByLabel('记忆搜索', { exact: true }).fill('规则：page'); await panel().getByRole('button', { name: '搜索记忆', exact: true }).click(); await success('记忆全文搜索完成'); assert.equal(await panel().locator('.storage-records > li').count(), 1);
  await panel().getByLabel('记忆搜索', { exact: true }).fill(''); await panel().getByRole('button', { name: '搜索记忆', exact: true }).click(); await success('记忆全文搜索完成');
  await screenshot('memory-five-categories.png'); checks.push({ name: 'five-real-ui-categories-create-target-edit-confirm-search-soft-delete-recover', result: 'passed', screenshot: 'memory-five-categories.png' });

  await link(ids.project); await link(ids.problem); const manual = (await saved(ids.project)).body;
  document = await connection((_center, docs) => docs.edit(scope, document.ref.stableId, document.ref.version, document.name, '真实更新的约束\n\n第二条约束', '实际更改文档'));
  await choose(ids.project); assert.match(await panel().innerText(), /stale.*Document version\/content\/path changed/s); assert.equal(await panel().getByLabel('记忆正文', { exact: true }).inputValue(), manual);
  await screenshot('memory-stale.png', panel().locator('.memory-excerpt'));
  await panel().getByRole('button', { name: '刷新文档摘录', exact: true }).click(); await success('摘录已按真实文档重新生成'); assert.equal((await saved(ids.project)).body, manual); assert.match((await saved(ids.project)).memoryInfo.links[0].excerpt, /真实更新/);
  await link(ids.page, document.documentInfo.anchors.find(a => a.index === 1).id);
  document = await connection((_center, docs) => docs.edit(scope, document.ref.stableId, document.ref.version, document.name, '删掉第二段', '段落删除'));
  await reload(); await panel().getByRole('button', { name: '刷新文档摘录', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'ambiguous' }).waitFor(); assert.equal((await saved(ids.page)).body, '中文规则：page'); await screenshot('memory-anchor-failure.png', panel().getByRole('alert'));
  await reload(); await panel().getByRole('button', { name: '解除文档引用', exact: true }).click(); await success('已解除文档引用'); checks.push({ name: 'real-many-to-many-document-invalidation-refresh-and-missing-paragraph-failure-preserve-manual-text', result: 'passed', screenshots: ['memory-stale.png', 'memory-anchor-failure.png'] });

  const candidate = await create('project', '冲突候选', '新的项目规则'); await choose(ids.project); await panel().getByLabel('冲突候选记忆', { exact: true }).selectOption(candidate); await panel().getByLabel('明确合并正文', { exact: true }).fill('明确合并的新项目规则');
  assert.match(await panel().getByLabel('记忆正文差异', { exact: true }).innerText(), /新的项目规则/);
  await panel().getByRole('button', { name: '保存明确合并正文', exact: true }).click(); await success('冲突已处理'); assert.equal((await saved(candidate)).status, 'archived'); assert.equal((await saved(ids.project)).memoryInfo.provenance.at(-1).operation, 'merge');
  await panel().getByLabel('记忆历史版本', { exact: true }).selectOption('2'); await panel().getByRole('button', { name: '比较记忆历史', exact: true }).click(); await success('记忆历史已读取'); await screenshot('memory-history.png', panel().getByLabel('记忆正文差异', { exact: true }));
  await panel().getByRole('button', { name: '恢复记忆历史版本', exact: true }).click(); await success('旧内容已恢复'); assert.equal((await saved(ids.project)).body, '中文规则：project');
  checks.push({ name: 'real-ui-conflict-diff-merge-two-histories-and-old-version-restore', result: 'passed', screenshot: 'memory-history.png' });

  await panel().getByLabel('自动长期记忆', { exact: true }).uncheck(); await success('自动长期记忆设置已保存');
  const automatic = memoryCommand(scope, { action: 'automatic', category: 'long_term', name: '真实自动来源', body: '以后使用中文', objects: [], source: targets[2] }); assert.equal((await page.evaluate(c => window.everyonecode.memory(c), automatic)).ok, false);
  await panel().getByLabel('自动长期记忆', { exact: true }).check(); await success('自动长期记忆设置已保存'); assert.equal((await page.evaluate(c => window.everyonecode.memory(c), automatic)).ok, true);
  await panel().getByLabel('排除当前项目自动写入', { exact: true }).check(); await success('项目自动写入范围已保存'); assert.equal((await page.evaluate(c => window.everyonecode.memory(c), automatic)).ok, false);
  await choose(ids.long_term); await panel().getByLabel('当前项目排除此记忆', { exact: true }).check(); await success('长期记忆适用项目范围已保存'); assert.equal(await connection(center => center.applicable(scope).some(r => r.memory.ref.stableId === ids.long_term)), false);
  await screenshot('memory-policy.png', panel().getByRole('heading', { name: '使用与范围限制', exact: true }));
  await panel().getByLabel('导出验收long_term', { exact: true }).check(); await panel().getByLabel('导出验收project', { exact: true }).check(); await panel().getByRole('button', { name: '批量导出记忆', exact: true }).click(); await success('所选记忆已生成');
  const output = JSON.parse(await panel().getByLabel('记忆导出 JSON', { exact: true }).innerText()); assert.equal(output.memories.length, 2);
  const exportPath = resolve(userData, 'actual-export.json'); await app.evaluate(({ session }, path) => { session.defaultSession.once('will-download', (_event, item) => { item.setSavePath(path); item.once('done', (_e, state) => { globalThis.memoryDownloadState = state; }); }); }, exportPath);
  await panel().getByRole('button', { name: '下载记忆 JSON', exact: true }).click(); await app.evaluate(async () => { for (let i = 0; i < 100 && !globalThis.memoryDownloadState; i++) await new Promise(r => setTimeout(r, 50)); if (globalThis.memoryDownloadState !== 'completed') throw new Error('download failed'); }); assert.deepEqual(JSON.parse(await readFile(exportPath, 'utf8')), output);
  checks.push({ name: 'real-automatic-task-source-policy-refusal-range-exclusion-and-actual-json-download', result: 'passed', screenshot: 'memory-policy.png', exportPath });

  await choose(ids.project); await panel().getByLabel('自动保存记忆', { exact: true }).check(); await panel().getByLabel('记忆正文', { exact: true }).fill('自动保存后重开内容'); await success('记忆已保存'); await panel().getByLabel('自动保存记忆', { exact: true }).uncheck();
  await connection(center => { const m = center.read(scope, ids.project).memory; center.execute(scope, { action: 'edit', id: m.ref.stableId, expectedVersion: m.ref.version, name: m.name, body: '第二连接内容', objects: m.objects, reason: '实际外部写入' }); });
  await panel().getByLabel('记忆正文', { exact: true }).fill('冲突草稿保留'); await panel().getByRole('button', { name: '保存记忆', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'CONFLICT' }).waitFor(); assert.equal(await panel().getByLabel('记忆正文', { exact: true }).inputValue(), '冲突草稿保留');
  await screenshot('memory-conflict.png', panel().getByRole('alert')); await page.getByRole('tab', { name: '资料', exact: true }).click();
  assert.equal(await page.getByRole('tab', { name: '记忆中心', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('region', { name: '本地资料与恢复', exact: true, includeHidden: true }).evaluate(e => Boolean(e.closest('[inert]'))), true);
  assert.equal(await panel().getByLabel('记忆正文', { exact: true }).inputValue(), '冲突草稿保留');
  await page.getByRole('tab', { name: '记忆中心', exact: true }).click(); await reload();
  await panel().getByLabel('记忆正文', { exact: true }).fill('API_KEY = should-never-save'); await panel().getByRole('button', { name: '保存记忆', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'Credential-like' }).waitFor(); assert.equal((await saved(ids.project)).body, '第二连接内容'); assert.ok(!(await panel().getByRole('alert').innerText()).includes('should-never-save')); await reload();
  checks.push({ name: 'real-autosave-cas-conflict-draft-lock-and-credential-filter-no-secret-in-error', result: 'passed', screenshot: 'memory-conflict.png' });

  const before = await saved(ids.project); const blocker = new DatabaseSync(database); blocker.exec('BEGIN IMMEDIATE');
  try { await panel().getByLabel('记忆正文', { exact: true }).fill('取消等待后的真实提交'); await panel().getByRole('button', { name: '保存记忆', exact: true }).click(); await panel().getByRole('button', { name: '取消等待记忆', exact: true }).click(); await success('已取消等待'); blocker.exec('ROLLBACK'); } finally { blocker.close(); }
  await page.waitForFunction(async ({ id, version }) => { const value = await window.everyonecode.storage(); return value.records.find(r => r.entity.ref.stableId === id)?.entity.ref.version === version + 1; }, { id: ids.project, version: before.ref.version });
  await screenshot('memory-cancel.png', panel().getByRole('status').filter({ hasText: '已取消等待' })); await reload(); assert.equal(await panel().getByLabel('记忆正文', { exact: true }).inputValue(), '取消等待后的真实提交'); checks.push({ name: 'actual-sqlite-write-lock-cancel-wait-and-durable-readback', result: 'passed', screenshot: 'memory-cancel.png' });

  const wrong = memoryCommand({ ...scope, projectId: scope.identityId }, { action: 'list' }); assert.equal((await page.evaluate(c => window.everyonecode.memory(c), wrong)).ok, false);
  const command = memoryCommand(scope, { action: 'read', id: ids.project }); assert.equal(await page.evaluate(c => window.everyonecode.memory(c).then(() => false, () => true), { ...command, protocolVersion: { major: 2, minor: 0 } }), true);
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } }); try { await win.loadURL('everyonecode://app/index.html'); return await win.webContents.executeJavaScript(`window.everyonecode.memory(${JSON.stringify(command)}).then(()=>false,error=>String(error).includes('Rejected IPC sender'))`); } finally { win.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command }); assert.equal(foreign, true); assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process]), ['undefined', 'undefined']);
  checks.push({ name: 'actual-product-url-foreign-sender-cross-project-and-future-major-rejected', result: 'passed' });

  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('memory:execute')); await panel().getByRole('button', { name: '读取记忆保存版本', exact: true }).click(); await panel().getByRole('alert').waitFor(); await screenshot('memory-disconnected.png', panel().getByRole('alert'));
  await app.close(); app = undefined; await launch(); await open(); await choose(ids.project); assert.equal(await panel().getByLabel('记忆正文', { exact: true }).inputValue(), '取消等待后的真实提交'); assert.equal(await panel().getByLabel('排除当前项目自动写入', { exact: true }).isChecked(), true); await screenshot('memory-reopened.png');
  checks.push({ name: 'actual-handler-failure-and-full-electron-restart-retain-five-types-settings-history-and-content', result: 'passed', screenshots: ['memory-disconnected.png', 'memory-reopened.png'] });
  console.log('T018 actual Electron/SQLite/IPC five memory categories, document links, conflict/history, exclusion/export, failure/cancellation and restart passed.');
} catch (error) { await page?.screenshot({ path: resolve(evidence, 'memory-smoke-failure.png') }).catch(() => {}); checks.push({ name: 'memory-smoke', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1; }
finally { await app?.close(); await writeFile(resolve(evidence, 'memory-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, database, scope, ids, checks }, null, 2) + '\n'); }
