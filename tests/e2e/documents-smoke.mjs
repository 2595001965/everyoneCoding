import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DocumentCenter, hash } from '../../packages/documents/dist/index.js';
import { documentCommand } from '../../packages/documents/dist/service.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T017'); await mkdir(evidence, { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T017-desktop-')); const database = resolve(userData, 'storage/everyonecode.sqlite'); const checks = [];
let app, page, scope, id, techId, anchorId, preMoveVersion;
const panel = () => page.getByRole('region', { name: '文档中心', exact: true });
const success = text => panel().getByRole('status').filter({ hasText: text }).waitFor();
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('heading', { name: '开发环境', exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: '工作台已读取；布局按身份和项目保存' }).waitFor();
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
}
async function open() { const tab = page.getByRole('tab', { name: '文档中心', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('文档中心'); await panel().getByRole('button', { name: '读取文档目录', exact: true }).click(); await success('文档目录已读取'); }
async function saved(docId = id) { const store = new LocalStore(database); try { return new DocumentCenter(store).read(scope, docId); } finally { store.close(); } }
async function create(name, type = 'requirements') {
  await panel().getByLabel('新文档名称', { exact: true }).fill(name); await panel().getByLabel('资料类别', { exact: true }).selectOption(type);
  await panel().getByRole('button', { name: '新建文档', exact: true }).click(); await success('文档已创建');
  const view = await page.evaluate(() => window.everyonecode.storage()); return view.records.find(r => r.entity.name === name).entity.ref.stableId;
}
async function choose(docId) { const doc = await saved(docId); await panel().getByRole('button', { name: new RegExp('^' + doc.name + ' · ') }).click(); await success('已读取文档保存版本'); }
async function edit(body) { await panel().getByLabel('文档正文', { exact: true }).fill(body); await panel().getByRole('button', { name: '保存文档', exact: true }).click(); await success('文档已保存'); }
async function capture(name, focus = panel().getByRole('heading', { name: '文档中心', exact: true })) {
  // Initial window preference reads are asynchronous; apply the screenshot layout after they settle.
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  await focus.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) });
}
async function importPath(path, cancelled = false) {
  await app.evaluate(({ dialog }, { path, cancelled }) => { globalThis.originalDocumentDialog ??= dialog.showOpenDialog; dialog.showOpenDialog = async () => ({ canceled: cancelled, filePaths: cancelled ? [] : [path] }); }, { path, cancelled });
  try { await panel().getByRole('button', { name: '导入本地资料', exact: true }).click(); await success(cancelled ? '文件选择已取消' : '文件已导入'); }
  finally { await app.evaluate(({ dialog }) => { dialog.showOpenDialog = globalThis.originalDocumentDialog; }); }
}
try {
  await launch(); const storage = page.getByRole('region', { name: '本地资料与恢复' }); await storage.getByRole('button', { name: '读取本地资料', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
  await storage.getByLabel('新身份或项目名称').fill('T017真实资料验收'); await storage.getByRole('button', { name: '创建项目范围', exact: true }).click(); await storage.getByRole('status').filter({ hasText: '已创建项目资料范围' }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await open(); id = await create('三端登录需求'); const original = '# 登录要求\n\n用户输入邮箱。\n\n必须验证身份。';
  await panel().getByLabel('文档正文', { exact: true }).fill(original); await success('文档已自动保存'); await panel().getByRole('button', { name: '确认当前文档', exact: true }).click(); await success('当前正文版本和哈希已明确确认');
  let doc = await saved(); assert.equal(doc.status, 'confirmed'); assert.equal(doc.documentInfo.confirmation.contentHash, hash(original)); assert.equal(doc.documentInfo.confirmation.version, doc.ref.version);
  await capture('documents-confirmed.png'); checks.push({ name: 'actual-ui-create-autosave-explicit-hash-version-confirmation', result: 'passed', screenshot: 'documents-confirmed.png' });

  techId = await create('登录技术方案', 'technical'); await panel().getByLabel('自动保存文档', { exact: true }).uncheck(); await edit('# 技术\n\n实现邮箱验证接口。');
  await panel().getByLabel('关联对象', { exact: true }).selectOption('document:' + id); await panel().getByRole('button', { name: '关联选定对象', exact: true }).click(); await success('对象与来源版本已关联');
  await panel().getByRole('button', { name: '确认当前文档', exact: true }).click(); await success('当前正文版本和哈希已明确确认');
  await panel().getByRole('button', { name: '打开关联对象', exact: true }).click(); await success('关联对象已打开'); assert.match(await panel().getByLabel('关联对象详情', { exact: true }).innerText(), /三端登录需求/);
  await choose(id); doc = await saved(); anchorId = doc.documentInfo.anchors.find(a => a.index === 1).id;
  await panel().getByLabel('备注段落', { exact: true }).selectOption(anchorId); await panel().getByLabel('文档备注', { exact: true }).fill('邮箱段落备注'); await panel().getByRole('button', { name: '添加文档备注', exact: true }).click(); await success('备注已保存');
  preMoveVersion = (await saved()).ref.version;
  await edit('# 登录要求\n\n必须验证身份。\n\n用户输入邮箱。'); assert.equal((await saved()).status, 'review_required'); assert.equal((await saved(techId)).status, 'review_required');
  await panel().getByRole('button', { name: '定位备注段落', exact: true }).click(); await success('段落定位完成'); assert.match(await panel().getByLabel('段落定位结果', { exact: true }).innerText(), /^exact/);
  assert.equal(await panel().locator('.document-anchor-selected').innerText().then(text => text.includes('用户输入邮箱。')), true);
  await capture('documents-anchor-review.png', panel().getByLabel('段落定位结果', { exact: true }));
  await panel().getByRole('button', { name: '确认当前文档', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'Review affected' }).waitFor();
  await panel().getByRole('button', { name: '标记已复核', exact: true }).click(); await success('复核记录已保存');
  await panel().getByRole('button', { name: '确认当前文档', exact: true }).click(); await success('当前正文版本和哈希已明确确认');
  checks.push({ name: 'real-object-navigation-dependent-technical-review-and-moved-paragraph-note', result: 'passed', screenshot: 'documents-anchor-review.png' });

  await edit('# 登录要求\n\n必须验证身份。\n\n邮箱改为账号。'); await panel().getByRole('button', { name: '定位备注段落', exact: true }).click(); await success('段落定位完成'); assert.match(await panel().getByLabel('段落定位结果', { exact: true }).innerText(), /^stale/);
  await panel().getByLabel('文档历史版本', { exact: true }).selectOption(String(preMoveVersion)); await panel().getByRole('button', { name: '比较历史版本', exact: true }).click(); await success('历史版本已读取');
  assert.match(await panel().getByLabel('文档版本差异', { exact: true }).innerText(), /− 用户输入邮箱。/); assert.match(await panel().getByLabel('文档版本差异', { exact: true }).innerText(), /\+ 邮箱改为账号。/);
  await capture('documents-history.png', panel().getByLabel('文档版本差异', { exact: true }));
  await panel().getByRole('button', { name: '恢复此历史版本', exact: true }).click(); await success('历史内容已恢复为新版本'); assert.equal((await saved()).body, original); assert.equal((await saved()).status, 'review_required');
  checks.push({ name: 'invalid-anchor-displayed-and-history-diff-restore-as-new-review-version', result: 'passed', screenshot: 'documents-history.png' });

  const markdownPath = resolve(userData, 'import.md'); const attachmentPath = resolve(userData, 'unparsed.html');
  const script = '# 导入要求\n\n<script>globalThis.importRan=true;fetch("https://invalid.example")</script>\n\n中文全文检索'; const attachment = Buffer.from('<script>never-run</script>\0原附件');
  await writeFile(markdownPath, script); await writeFile(attachmentPath, attachment); const originalHashes = [hash(await readFile(markdownPath)), hash(await readFile(attachmentPath))];
  await importPath(markdownPath); assert.equal(await panel().getByLabel('文档正文', { exact: true }).inputValue(), script); assert.equal(await page.evaluate(() => globalThis.importRan), undefined); assert.equal(await panel().locator('script').count(), 0);
  await importPath(attachmentPath); assert.match(await panel().getByLabel('保留的原附件', { exact: true }).innerText(), /Unsupported file format/); await capture('documents-attachment.png', panel().getByLabel('保留的原附件', { exact: true }));
  assert.deepEqual([hash(await readFile(markdownPath)), hash(await readFile(attachmentPath))], originalHashes); const store = new LocalStore(database); try { const center = new DocumentCenter(store); const doc = center.catalog(scope).find(d => d.name === 'unparsed.html'); assert.deepEqual(center.attachmentBytes(center.read(scope, doc.ref.stableId)), attachment); } finally { store.close(); }
  await importPath('', true);
  await panel().getByLabel('文档搜索', { exact: true }).fill('全文检索'); await panel().getByRole('button', { name: '全文搜索', exact: true }).click(); await success('全文搜索完成'); assert.equal(await panel().getByRole('button', { name: /^import.md · / }).count(), 1);
  await panel().getByLabel('文档搜索', { exact: true }).fill(''); await panel().getByRole('button', { name: '全文搜索', exact: true }).click(); await success('全文搜索完成'); await choose(id);
  checks.push({ name: 'real-selected-file-read-import-script-as-data-attachment-bytes-search-and-dialog-cancel', result: 'passed', screenshot: 'documents-attachment.png', sourceHashes: originalHashes });

  const connection = new LocalStore(database); try { const center = new DocumentCenter(connection); const current = center.read(scope, id); center.edit(scope, id, current.ref.version, current.name, '第二连接保存内容', '并发写入'); } finally { connection.close(); }
  await panel().getByLabel('文档正文', { exact: true }).fill('界面冲突草稿不丢失'); await panel().getByRole('button', { name: '保存文档', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'CONFLICT' }).waitFor();
  assert.equal(await panel().getByLabel('文档正文', { exact: true }).inputValue(), '界面冲突草稿不丢失'); assert.equal((await saved()).body, '第二连接保存内容'); await capture('documents-conflict.png', panel().getByRole('alert'));
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  assert.equal(await page.getByRole('tab', { name: '文档中心', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('region', { name: '本地资料与恢复', includeHidden: true }).evaluate(e => Boolean(e.closest('[inert]'))), true);
  assert.equal(await panel().getByLabel('文档正文', { exact: true }).inputValue(), '界面冲突草稿不丢失');
  await page.getByRole('tab', { name: '文档中心', exact: true }).click(); await panel().getByRole('button', { name: '读取文档保存版本', exact: true }).click(); await success('已读取文档保存版本');
  checks.push({ name: 'second-real-sqlite-writer-cas-conflict-draft-retention-and-scope-switch-lock', result: 'passed', screenshot: 'documents-conflict.png' });

  const before = await saved(); const blocker = new DatabaseSync(database); blocker.exec('BEGIN IMMEDIATE');
  try { await panel().getByLabel('文档正文', { exact: true }).fill('取消等待后实际提交'); await panel().getByRole('button', { name: '保存文档', exact: true }).click(); await panel().getByRole('button', { name: '取消等待', exact: true }).click(); await success('已取消等待'); blocker.exec('ROLLBACK'); } finally { blocker.close(); }
  await page.waitForFunction(async ({ id, version }) => { const raw = await window.everyonecode.storage(); return raw.records.find(r => r.entity.ref.stableId === id)?.entity.ref.version === version + 1; }, { id, version: before.ref.version });
  assert.match(await panel().getByRole('status').innerText(), /已取消等待/); await capture('documents-cancel.png', panel().getByRole('status'));
  await panel().getByRole('button', { name: '读取文档保存版本', exact: true }).click(); await success('已读取文档保存版本'); assert.equal(await panel().getByLabel('文档正文', { exact: true }).inputValue(), '取消等待后实际提交');
  checks.push({ name: 'real-sqlite-contention-cancel-wait-uncertain-state-and-confirmed-readback', result: 'passed', screenshot: 'documents-cancel.png' });

  const command = documentCommand(scope, { action: 'read', id }); const wrong = documentCommand({ ...scope, projectId: scope.identityId }, { action: 'read', id }); assert.equal((await page.evaluate(c => window.everyonecode.documents(c), wrong)).error.code, 'CONFLICT');
  const future = { ...command, protocolVersion: { major: 2, minor: 0 } }; assert.equal(await page.evaluate(c => window.everyonecode.documents(c).then(() => false, () => true), future), true);
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } }); try { await win.loadURL('everyonecode://app/index.html'); return await win.webContents.executeJavaScript(`window.everyonecode.documents(${JSON.stringify(command)}).then(()=>false,error=>String(error).includes('Rejected IPC sender'))`); } finally { win.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command });
  assert.equal(foreign, true); assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process]), ['undefined', 'undefined']);
  checks.push({ name: 'exact-product-url-foreign-sender-cross-project-and-major-version-rejected', result: 'passed' });

  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('documents:execute')); await panel().getByRole('button', { name: '读取文档保存版本', exact: true }).click(); await panel().getByRole('alert').waitFor(); await capture('documents-disconnected.png', panel().getByRole('alert'));
  await app.close(); app = undefined; await launch(); await open(); await choose(id); assert.equal(await panel().getByLabel('文档正文', { exact: true }).inputValue(), '取消等待后实际提交'); assert.equal((await saved()).documentInfo.notes[0].anchorId, anchorId); assert.equal((await saved()).ref.stableId, id);
  await capture('documents-reopened.png'); checks.push({ name: 'actual-handler-outage-and-full-client-restart-recover-durable-content-identity-notes-and-history', result: 'passed', screenshots: ['documents-disconnected.png', 'documents-reopened.png'] });
  console.log('T017 actual Electron, selected-file read, SQLite, confirmations, anchors, history, errors, cancellation, scope isolation and restart passed.');
} catch (error) { await page?.screenshot({ path: resolve(evidence, 'documents-smoke-failure.png') }).catch(() => {}); checks.push({ name: 'documents-smoke', result: 'failed', reason: String(error) }); console.error(error); process.exitCode = 1; }
finally { await app?.close(); await writeFile(resolve(evidence, 'documents-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, database, scope, checks }, null, 2) + '\n'); }
