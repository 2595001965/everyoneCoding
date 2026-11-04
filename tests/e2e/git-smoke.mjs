import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rename } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { commandSchema } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T041'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T041-UI 中文 空格-')); const userData = resolve(directory, 'userData'); const source = resolve(directory, '项目 中文'); await mkdir(source); const remote = resolve(directory, 'UI 本地远端.git'); await mkdir(remote); execFileSync('git', ['init', '--bare', '--initial-branch=main'], { cwd: remote, windowsHide: true });
let app; let page; let scope; const checks = []; const panel = () => page.getByRole('region', { name: 'Git 可视化操作' });
const cmd = payload => commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'git.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload });
async function launch() { const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE; app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(60000); await page.getByRole('heading', { name: '开发环境', exact: true }).waitFor(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); }
async function openGit() { if (!await page.getByRole('tab', { name: 'Git', exact: true }).count()) await page.getByLabel('打开工作台标签', { exact: true }).selectOption('Git'); await page.getByRole('tab', { name: 'Git', exact: true }).click(); }
async function read() { await panel().getByRole('button', { name: '读取 Git 状态', exact: true }).click(); await panel().getByRole('status').filter({ hasText: /Git 已读取|此目录没有/ }).waitFor(); }
async function apply(button) { await panel().getByRole('button', { name: button, exact: true }).click(); await panel().getByRole('region', { name: 'Git 待执行计划' }).waitFor(); await panel().getByRole('button', { name: '执行已检查的 Git 操作', exact: true }).click(); await panel().getByRole('status').filter({ hasText: 'Git 操作完成' }).waitFor(); }
async function view() { const result = await page.evaluate(c => window.everyonecode.git(c), cmd({ action: 'read' })); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; }
async function captureGitWindow(name) { await panel().getByRole('heading', { name: 'Git 源码管理', exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); const projects = page.getByRole('region', { name: '项目管理与运行控制台' }); await projects.getByRole('status', { name: '项目控制台状态', exact: true }).filter({ hasText: '已读取' }).waitFor();
  await app.evaluate(({ dialog }, source) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] }); }, source); await projects.getByRole('button', { name: '打开源码目录', exact: true }).click(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click(); await projects.getByRole('heading', { name: /^当前项目/ }).waitFor(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await openGit(); await read(); await panel().getByLabel('初始分支').fill('main'); await apply('检查初始化'); execFileSync('git', ['config', '--local', 'core.autocrlf', 'false'], { cwd: source, windowsHide: true });
  await panel().getByText('仓库身份、远端与凭据设置', { exact: true }).click(); await panel().getByLabel('Git 作者', { exact: true }).fill('UI验收作者'); await panel().getByLabel('Git 邮箱', { exact: true }).fill('ui@example.invalid'); await panel().getByLabel('Git 凭据辅助器', { exact: true }).selectOption('none'); await apply('检查仓库身份设置');
  await writeFile(resolve(source, 'UI 中文文件.txt'), '真实界面文件\n'); await read(); await panel().getByRole('button', { name: '工作区差异 UI 中文文件.txt', exact: true }).click(); await panel().getByLabel('真实文件差异').filter({ hasText: '真实界面文件' }).waitFor(); await panel().getByLabel('真实文件差异').screenshot({ path: resolve(evidence, 'git-untracked-diff.png') });
  await panel().getByLabel('选择文件 UI 中文文件.txt', { exact: true }).check(); await apply('检查暂存所选'); await panel().getByRole('button', { name: '暂存区差异 UI 中文文件.txt', exact: true }).click(); await panel().getByLabel('真实文件差异').filter({ hasText: '真实界面文件' }).waitFor(); await panel().getByLabel('Git 提交说明', { exact: true }).fill('UI真实提交 中文'); await apply('检查提交暂存内容');
  assert.equal((await view()).files.length, 0); await panel().getByRole('button', { name: '取消说明草稿', exact: true }).click();
  const renamedPath = '改名 [b] 中文.txt';
  execFileSync('git', ['mv', '--', 'UI 中文文件.txt', renamedPath], { cwd: source, windowsHide: true });
  await writeFile(resolve(source, renamedPath), '改名后仍未暂存的界面修改\n'); await read();
  await panel().getByRole('button', { name: '暂存区差异 ' + renamedPath, exact: true }).click();
  await panel().getByLabel('真实文件差异').filter({ hasText: 'rename from UI 中文文件.txt' }).waitFor();
  assert.match(await panel().getByLabel('真实文件差异').innerText(), /rename to 改名 \[b\] 中文\.txt/);
  await panel().getByRole('heading', { name: '暂存区差异 · ' + renamedPath, exact: true }).waitFor();
  await panel().getByRole('region', { name: '文件差异审阅', exact: true }).screenshot({ path: resolve(evidence, 'git-rename-complete-diff.png') });
  await panel().getByLabel('Git 提交说明', { exact: true }).fill('刷新差异时保留的说明'); await read();
  assert.equal(await panel().getByLabel('真实文件差异').count(), 0);
  assert.equal(await panel().getByLabel('Git 提交说明', { exact: true }).inputValue(), '刷新差异时保留的说明');
  await panel().getByLabel('选择文件 ' + renamedPath, { exact: true }).check();
  await panel().getByRole('button', { name: '检查取消暂存所选', exact: true }).click();
  const renamePlan = panel().getByRole('region', { name: 'Git 待执行计划' }); await renamePlan.waitFor();
  assert.match(await renamePlan.innerText(), /UI 中文文件\.txt/); assert.match(await renamePlan.innerText(), /改名 \[b\] 中文\.txt/);
  await renamePlan.screenshot({ path: resolve(evidence, 'git-rename-unstage-plan.png') });
  await panel().getByRole('button', { name: '执行已检查的 Git 操作', exact: true }).click(); await panel().getByRole('status').filter({ hasText: 'Git 操作完成' }).waitFor();
  assert.equal(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: source, encoding: 'utf8', windowsHide: true }), '');
  assert.equal(await readFile(resolve(source, renamedPath), 'utf8'), '改名后仍未暂存的界面修改\n');
  await panel().getByRole('button', { name: '暂存区差异 ' + renamedPath, exact: true }).click();
  await panel().getByLabel('真实文件差异').filter({ hasText: '所选区域没有差异' }).waitFor();
  await panel().getByRole('button', { name: '工作区差异 ' + renamedPath, exact: true }).click();
  await panel().getByLabel('真实文件差异').filter({ hasText: '改名后仍未暂存的界面修改' }).waitFor();
  checks.push({ name: 'actual-UI-rename-full-diff-paired-unstage-fresh-review-and-preserved-draft-bytes', result: 'passed' });
  // Restore only this isolated fixture's filename/content for the remaining existing scenarios.
  await rename(resolve(source, renamedPath), resolve(source, 'UI 中文文件.txt')); await writeFile(resolve(source, 'UI 中文文件.txt'), '真实界面文件\n'); await read();
  await panel().getByRole('button', { name: '取消说明草稿', exact: true }).click(); await panel().getByLabel('Git 远端地址', { exact: true }).fill(remote); await apply('检查设置远端');
  await panel().getByLabel('新分支名称', { exact: true }).fill('UI功能'); await apply('检查创建分支'); await panel().getByLabel('Git 目标分支', { exact: true }).selectOption('UI功能'); await apply('检查切换分支');
  await panel().getByRole('button', { name: '检查推送当前分支', exact: true }).click(); await panel().getByRole('region', { name: 'Git 待执行计划' }).waitFor(); const plan = await panel().getByRole('region', { name: 'Git 待执行计划' }).innerText(); assert.match(plan, /UI功能/); assert.match(plan, /作用范围/); await panel().getByRole('region', { name: 'Git 待执行计划' }).screenshot({ path: resolve(evidence, 'git-push-plan.png') }); await panel().getByRole('button', { name: '执行已检查的 Git 操作', exact: true }).click(); await panel().getByRole('status').filter({ hasText: 'Git 操作完成' }).waitFor();
  assert.equal(execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/UI功能'], { encoding: 'utf8', windowsHide: true }).trim(), (await view()).head); checks.push({ name: 'actual-UI-init-identity-all-diffs-stage-editable-message-commit-branch-and-local-push', result: 'passed', source, remote });
  await writeFile(resolve(source, 'UI 中文文件.txt'), '界面未提交改变\n'); await writeFile(resolve(source, '新 中文文件.txt'), '未跟踪内容不能丢失\n'); await read(); await panel().getByLabel('Git 目标分支', { exact: true }).selectOption('main'); await panel().getByRole('button', { name: '检查切换分支', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: '本地有未提交变更' }).waitFor(); assert.equal(await readFile(resolve(source, 'UI 中文文件.txt'), 'utf8'), '界面未提交改变\n'); await panel().getByRole('alert').screenshot({ path: resolve(evidence, 'git-dirty-cancel.png') });
  await panel().getByLabel('本地变更处理', { exact: true }).selectOption('stash'); await apply('检查切换分支'); let current = await view(); assert.equal(current.branch, 'main'); assert.equal(current.stashes.length, 1); await panel().getByRole('button', { name: '检查恢复贮藏 ' + current.stashes[0].revision.slice(0, 8), exact: true }).click(); await panel().getByRole('button', { name: '执行已检查的 Git 操作', exact: true }).click(); await panel().getByRole('status').filter({ hasText: 'Git 操作完成' }).waitFor(); assert.equal(await readFile(resolve(source, '新 中文文件.txt'), 'utf8'), '未跟踪内容不能丢失\n'); await captureGitWindow('git-stash-restored.png'); checks.push({ name: 'actual-UI-dirty-refusal-stash-switch-and-explicit-restore-preserve-files', result: 'passed' });
  await panel().getByRole('button', { name: '查看历史（每页 100）', exact: true }).click(); await panel().getByLabel('真实提交历史').filter({ hasText: 'UI真实提交 中文' }).waitFor(); current = await view(); await panel().getByLabel('Git 提交哈希', { exact: true }).fill(current.head); await panel().getByRole('button', { name: '查看提交详情', exact: true }).click(); await panel().getByLabel('真实提交历史').filter({ hasText: 'UI验收作者' }).waitFor(); await panel().getByLabel('真实提交历史').screenshot({ path: resolve(evidence, 'git-history-detail.png') });
  await panel().getByRole('button', { name: '检查贮藏', exact: true }).click(); await panel().getByRole('region', { name: 'Git 待执行计划' }).waitFor(); await writeFile(resolve(source, 'UI 中文文件.txt'), '检查后外部编辑\n'); await panel().getByRole('button', { name: '执行已检查的 Git 操作', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: '文件/索引/分支已变化' }).waitFor(); assert.equal(await readFile(resolve(source, 'UI 中文文件.txt'), 'utf8'), '检查后外部编辑\n'); await panel().getByRole('alert').screenshot({ path: resolve(evidence, 'git-stale-plan.png') }); checks.push({ name: 'actual-UI-history-detail-and-byte-changed-plan-refused', result: 'passed' });
  await page.getByRole('tab', { name: '项目控制台', exact: true }).click();
  const unsavedConfig = '{"schemaVersion":1,"services":[]} ';
  const beforeDirtyHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8', windowsHide: true });
  await projects.getByLabel('运行配置 JSON', { exact: true }).fill(unsavedConfig); await page.getByRole('tab', { name: 'Git', exact: true }).click();
  const dirtyNotice = page.getByRole('alert').filter({ hasText: /先保存或放弃.*项目控制台.*再切换标签/ }); await dirtyNotice.waitFor();
  assert.equal(await panel().isVisible(), false); assert.equal(await projects.isVisible(), true);
  assert.equal(await projects.getByLabel('运行配置 JSON', { exact: true }).inputValue(), unsavedConfig);
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8', windowsHide: true }), beforeDirtyHead);
  assert.equal(await readFile(resolve(source, 'UI 中文文件.txt'), 'utf8'), '检查后外部编辑\n');
  await dirtyNotice.screenshot({ path: resolve(evidence, 'git-unsaved-data.png') });
  await projects.getByRole('button', { name: '保存运行配置', exact: true }).click(); await projects.getByRole('status', { name: '项目控制台状态', exact: true }).filter({ hasText: '运行配置已保存' }).waitFor();
  await openGit(); assert.equal(await panel().getByRole('button', { name: '检查切换分支', exact: true }).isEnabled(), true);
  checks.push({ name: 'actual-unsaved-project-config-blocks-Git-entry-preserves-draft-and-repository-until-saved', result: 'passed' });
  const wrong = await page.evaluate(c => window.everyonecode.git(c), { ...cmd({ action: 'read' }), identityId: createStableId() }); assert.equal(wrong.ok, false);
  const foreign = await app.evaluate(async ({ BrowserWindow }, { preload, command }) => { const win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await win.loadURL('everyonecode://app/index.html'); return await win.webContents.executeJavaScript('window.everyonecode.git(' + JSON.stringify(command) + ').then(()=>false,e=>String(e).includes("Rejected IPC sender"))'); } finally { win.destroy(); } }, { preload: resolve(root, 'apps/desktop/dist/node/preload.cjs'), command: cmd({ action: 'read' }) }); assert.equal(foreign, true); assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process]), ['undefined', 'undefined']); checks.push({ name: 'actual-IPC-scope-foreign-sender-and-Node-isolation', result: 'passed' });
  await app.close(); app = undefined; await launch(); scope = (await page.evaluate(() => window.everyonecode.storage())).scope; await openGit(); await read(); assert.equal((await view()).branch, 'main'); assert.equal(await readFile(resolve(source, 'UI 中文文件.txt'), 'utf8'), '检查后外部编辑\n'); await captureGitWindow('git-reopened.png');
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('git:execute')); await panel().getByRole('button', { name: '读取 Git 状态', exact: true }).click(); await panel().getByRole('alert').waitFor(); await panel().getByRole('alert').screenshot({ path: resolve(evidence, 'git-disconnected.png') }); checks.push({ name: 'real-client-restart-files-log-retention-and-actual-IPC-outage', result: 'passed' });
} catch (error) { console.error(error); await page?.screenshot({ path: resolve(evidence, 'git-failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'git-failure.txt'), await panel().innerText().catch(() => 'panel unavailable')); process.exitCode = 1; }
finally { await app?.close(); await writeFile(resolve(evidence, 'git-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), directory, result: process.exitCode ? 'failed' : 'passed', checks, nativePickerBoundary: 'Native directory picker supplied isolated fixture selection; all Git/SQLite/IPC/UI operations are real', externalAI: 'not_run' }, null, 2) + '\n'); }
