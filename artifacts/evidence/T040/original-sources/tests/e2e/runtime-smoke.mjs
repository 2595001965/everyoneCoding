import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root } from '../../tooling/process.mjs';
import { runtimeCommand } from '../../packages/runtime/dist/service.js';

const evidence = process.env.EVERYONECODE_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/T004'); await mkdir(evidence, { recursive: true });
const runtime = resolve(root, 'artifacts/runtime'); await mkdir(runtime, { recursive: true });
const userData = await mkdtemp(resolve(runtime, 'T004-desktop-')); const cwd = await mkdtemp(resolve(runtime, 'T004-界面 中文-'));
let app; let page; let scope; const checks = [];
const panel = () => page.getByRole('region', { name: '后台任务与进程' }); const storage = () => page.getByRole('region', { name: '本地资料与恢复' });
const detail = () => panel().locator('[aria-label="选中任务详情"]');
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); await page.getByRole('heading', { name: '开发环境' }).waitFor();
  await storage().getByRole('button', { name: '读取本地资料', exact: true }).click(); await storage().getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
}
async function prepare(argv, strategy = 'manual') {
  await panel().getByLabel('参数数组 JSON', { exact: true }).fill(JSON.stringify(argv)); await panel().getByLabel('中断后的处理', { exact: true }).selectOption(strategy);
  await panel().getByRole('button', { name: '检查执行命令', exact: true }).click(); await panel().getByRole('heading', { name: '待授权的执行计划' }).waitFor();
}
async function submit() { await panel().getByRole('button', { name: '授权并执行', exact: true }).click(); await detail().waitFor(); }
async function data() { const result = await page.evaluate(command => window.everyonecode.runtime(command), runtimeCommand(scope, { action: 'list' })); assert.equal(result.ok, true); return result.value; }
try {
  await launch();
  await panel().getByRole('button', { name: '读取已保存任务', exact: true }).click(); await panel().getByRole('alert').waitFor(); assert.match(await panel().getByRole('alert').innerText(), /项目|project/);
  await storage().getByLabel('新身份或项目名称').fill('任务内核验收'); await storage().getByRole('button', { name: '创建项目范围', exact: true }).click(); await storage().getByRole('status').filter({ hasText: '已创建三端项目资料范围' }).waitFor();
  scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await panel().getByRole('button', { name: '读取已保存任务', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取持久任务' }).waitFor();
  // Supply the chosen path at the native picker boundary. Actual IPC, worker, SQLite, executable and output remain real.
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, cwd);
  await panel().getByRole('button', { name: '选择允许执行的目录', exact: true }).click(); await panel().getByLabel('工作目录', { exact: true }).waitFor();
  await panel().getByRole('status').filter({ hasText: '执行草稿已修改' }).waitFor();
  assert.equal(await panel().getByLabel('工作目录', { exact: true }).inputValue(), cwd);
  await prepare(['-e', 'console.log("界面真实日志"); setTimeout(()=>console.log("末尾日志"),1000)'], 'safe_retry');
  assert.ok((await panel().locator('.runtime-review').innerText()).includes(cwd)); assert.match(await panel().locator('.runtime-review').innerText(), /node.exe/i);
  assert.equal((await data()).jobs.length, 0); // preparation/preview is not execution
  await panel().screenshot({ path: resolve(evidence, 'desktop-plan.png') }); await submit();
  await detail().getByRole('heading', { name: /已完成/ }).waitFor({ timeout: 20000 }); await panel().getByRole('button', { name: '读取最后日志', exact: true }).click();
  await panel().getByLabel('任务事件与日志', { exact: true }).filter({ hasText: '界面真实日志' }).waitFor(); assert.match(await panel().getByLabel('任务事件与日志').innerText(), /末尾日志/);
  assert.match(await detail().innerText(), /退出码 0/); assert.match(await detail().innerText(), /内存/); const completed = (await data()).jobs[0]; assert.equal(completed.state, 'completed');
  await panel().screenshot({ path: resolve(evidence, 'desktop-completed.png') }); checks.push({ name: 'native-electron-review-authorization-real-worker-process-logs-resources', result: 'passed', completed, picker: 'native picker return supplied with test directory', screenshots: ['desktop-plan.png', 'desktop-completed.png'] });
  await panel().getByLabel('工作目录', { exact: true }).fill(resolve(cwd, '..')); await panel().getByRole('button', { name: '检查执行命令', exact: true }).click(); await panel().getByRole('alert').filter({ hasText: 'outside' }).waitFor();
  assert.equal(await panel().getByLabel('工作目录', { exact: true }).inputValue(), resolve(cwd, '..')); assert.equal((await data()).jobs.length, 1); await panel().screenshot({ path: resolve(evidence, 'desktop-policy-refused.png') });
  await panel().getByLabel('工作目录', { exact: true }).fill(cwd); await prepare(['-e', 'console.error("真实进程失败末尾"); process.exit(9)']); await submit();
  await detail().getByRole('heading', { name: /失败/ }).waitFor({ timeout: 20000 }); await panel().getByRole('button', { name: '读取最后日志', exact: true }).click();
  await panel().getByLabel('任务事件与日志', { exact: true }).filter({ hasText: '真实进程失败末尾' }).waitFor();
  assert.match(await detail().innerText(), /退出码 9/); assert.match(await panel().getByLabel('任务事件与日志').innerText(), /真实进程失败末尾/); await panel().screenshot({ path: resolve(evidence, 'desktop-nonzero.png') }); checks.push({ name: 'ui-policy-refusal-retains-draft-and-real-nonzero-failure', result: 'passed', screenshots: ['desktop-policy-refused.png', 'desktop-nonzero.png'] });
  const pidPath = resolve(cwd, 'cancel-pid.json');
  await prepare(['-e', `require("node:fs").writeFileSync(${JSON.stringify(pidPath)},JSON.stringify(process.pid)); console.log("可取消的真实进程"); setInterval(()=>{},1000)`]); await submit();
  await panel().getByLabel('任务事件与日志').filter({ hasText: '可取消的真实进程' }).waitFor({ timeout: 20000 }); const pid = JSON.parse(await readFile(pidPath, 'utf8'));
  await panel().getByRole('button', { name: '取消任务', exact: true }).click(); await detail().getByRole('heading', { name: /已取消/ }).waitFor({ timeout: 15000 }); assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }); await panel().screenshot({ path: resolve(evidence, 'desktop-cancelled.png') });
  checks.push({ name: 'actual-desktop-cancel-terminates-owned-process', result: 'passed', pid, screenshot: 'desktop-cancelled.png' });
  const remotePath = resolve(cwd, 'unknown-pid.json');
  await prepare(['-e', `require("node:fs").writeFileSync(${JSON.stringify(remotePath)},JSON.stringify(process.pid)); console.log("已持久保存远程未知模式的进度"); setInterval(()=>{},1000)`], 'remote_unknown'); await submit();
  await panel().getByLabel('任务事件与日志').filter({ hasText: '已持久保存远程未知' }).waitFor({ timeout: 20000 }); const remote = (await data()).jobs[0]; const remotePid = JSON.parse(await readFile(remotePath, 'utf8'));
  // Abruptly kill only the application's own parent process. The independent guardian must kill the target.
  // Playwright 1.64 launches Electron through cmd.exe on Windows; its process() is that wrapper.
  // Kill the actual application PID obtained from its main process, rather than orphaning it by killing cmd.
  const applicationPid = await app.evaluate(() => process.pid); process.kill(applicationPid, 'SIGKILL');
  await new Promise(r => setTimeout(r, 1000)); assert.throws(() => process.kill(applicationPid, 0), { code: 'ESRCH' }); app = undefined;
  await launch(); await storage().getByLabel('资料范围', { exact: true }).selectOption(scope.projectId); await storage().getByRole('status').filter({ hasText: '已切换项目范围' }).waitFor();
  await panel().getByRole('button', { name: '读取已保存任务', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已读取持久任务' }).waitFor();
  await panel().getByRole('button', { name: new RegExp(remote.spec.jobId.slice(0, 8)) }).click(); await detail().getByRole('heading', { name: /等待恢复核对/ }).waitFor();
  await panel().getByLabel('任务事件与日志').filter({ hasText: '已持久保存远程未知' }).waitFor();
  assert.match(await detail().innerText(), /远程结果未知/); assert.equal(await panel().getByRole('button', { name: '检查恢复计划', exact: true }).count(), 0); assert.match(await panel().getByLabel('任务事件与日志').innerText(), /已持久保存远程未知/);
  await new Promise(r => setTimeout(r, 4000)); assert.throws(() => process.kill(remotePid, 0), { code: 'ESRCH' }); const recovered = (await data()).jobs.find(j => j.spec.jobId === remote.spec.jobId); assert.equal(recovered.state, 'waiting'); assert.equal(recovered.attempt, 1);
  await panel().screenshot({ path: resolve(evidence, 'desktop-crash-unknown.png') }); checks.push({ name: 'real-electron-crash-reopen-persisted-unknown-remote-refuses-retry', result: 'passed', remotePid, recovered, screenshot: 'desktop-crash-unknown.png', remoteService: 'not called; recovery classification fixture only' });
  const invalid = runtimeCommand({ ...scope, projectId: completed.spec.scope.projectId }, { action: 'list' });
  const foreign = await app.evaluate(async ({ BrowserWindow }, { command, preload }) => {
    const other = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, nodeIntegration: false, contextIsolation: true } });
    try { await other.loadURL('data:text/html,<html>foreign</html>'); return await other.webContents.executeJavaScript(`window.everyonecode.runtime(${JSON.stringify(command)}).then(()=>false,error=>String(error).includes('Rejected IPC sender'))`); } finally { other.destroy(); }
  }, { command: invalid, preload: resolve(root, 'apps/desktop/dist/node/preload.cjs') }); assert.equal(foreign, true);
  const wrong = await page.evaluate(command => window.everyonecode.runtime(command), runtimeCommand({ ...scope, projectId: null }, { action: 'list' })); assert.equal(wrong.ok, false);
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('runtime:execute')); await panel().getByRole('button', { name: '读取已保存任务', exact: true }).click(); await panel().getByRole('alert').waitFor(); await panel().screenshot({ path: resolve(evidence, 'desktop-disconnected.png') });
  checks.push({ name: 'foreign-ipc-inactive-scope-and-real-handler-outage', result: 'passed', foreignSenderRejected: foreign, screenshot: 'desktop-disconnected.png' });
  assert.ok(existsSync(resolve(userData, 'storage/everyonecode.sqlite')));
  console.log('T004 actual Electron task review, authorization, logs, failures, cancellation, crash recovery and IPC boundaries passed.');
} catch (error) { if (page && app) await panel().screenshot({ path: resolve(evidence, 'failed-ui.png') }).catch(() => {}); throw error; }
finally { await app?.close(); await writeFile(resolve(evidence, 'runtime-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: checks.length === 5 ? 'passed' : 'failed', checks, userData, cwd }, null, 2) + '\n'); }
