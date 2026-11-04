import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { problemFixture, issue } from '../fixtures/problem-memory.mjs';
import { debugCommand } from '../../packages/debugger/dist/protocol.js';
import { memoryCommand } from '../../packages/memory/dist/service.js';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T040/ui-' + Date.now()); await mkdir(evidence, { recursive: true });
const f = await problemFixture(), results = []; let app, page, last, key, memoryId;
for (const minimum of [19, 18, 17]) last = await f.attempt(minimum);
key = last.problems.groups.find(g => g.issue.errorSignature === issue.errorSignature).key; const id = last.current.id; await f.close();
const panel = () => page.getByRole('region', { name: '局部问题排查', exact: true });
const problems = () => page.getByRole('region', { name: '重复排查问题记忆', exact: true }).filter({ visible: true });
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.debug(c), debugCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function memory(payload) { const r = await page.evaluate(c => window.everyonecode.memory(c), memoryCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  if (state.scope.projectId !== f.scope.projectId) { const c = { ...debugCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck();
  await page.getByRole('tab', { name: '局部排查', exact: true }).click(); await panel().getByRole('button', { name: '读取排查记录与模型', exact: true }).click(); await panel().getByLabel('历史排查', { exact: true }).selectOption(id);
}
async function capture(name) { await problems().getByRole('heading', { name: '重复排查与问题记忆', exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
try {
  await launch(); await problems().getByRole('button', { name: '建立问题记忆', exact: true }).waitFor(); await capture('threshold-prompt.png');
  await problems().getByRole('button', { name: '本次不建', exact: true }).click(); await problems().getByRole('button', { name: '恢复该问题提醒', exact: true }).waitFor(); assert.equal((await memory({ action: 'list' })).memories.some(r => r.memory.name === 'web 实际缺陷'), false);
  await problems().getByRole('button', { name: '恢复该问题提醒', exact: true }).click(); await problems().getByRole('button', { name: '该问题不再提醒', exact: true }).click(); await problems().getByText('该问题不再提醒', { exact: true }).waitFor(); await capture('never-no-formal-memory.png');
  await app.close(); app = undefined; await launch(); assert.equal((await call({ action: 'read' })).problems.groups[0].consent, 'never'); assert.equal(await problems().getByRole('button', { name: '建立问题记忆', exact: true }).count(), 0);
  results.push({ name: 'real-failed-repair-threshold-later-never-no-formal-memory-restart', result: 'passed' });
  await problems().getByRole('button', { name: '恢复该问题提醒', exact: true }).click(); await problems().getByRole('button', { name: '建立问题记忆', exact: true }).click(); await problems().getByRole('button', { name: '重新打开并记录新条件', exact: true }).waitFor();
  let v = await call({ action: 'read' }); memoryId = v.problems.groups[0].memoryId; assert.ok(memoryId); const m = (await memory({ action: 'read', id: memoryId })).current.memory; assert.match(m.body, /minimum = 19/); assert.match(m.body, /minimum = 17/); await capture('accepted-real-memory.png');
  await problems().getByLabel('连续失败提醒阈值', { exact: true }).fill('2'); await call({ action: 'problem', operation: 'threshold', expectedVersion: v.problems.version, threshold: 4 }); await problems().getByRole('button', { name: '保存提醒阈值', exact: true }).click(); await problems().getByRole('alert').filter({ hasText: '状态已变化' }).waitFor(); assert.equal(await problems().getByLabel('连续失败提醒阈值', { exact: true }).inputValue(), '2'); await capture('cas-preserves-threshold.png');
  await problems().getByRole('button', { name: '读取问题记忆与提醒', exact: true }).click(); await problems().getByRole('button', { name: '保存提醒阈值', exact: true }).click(); await problems().getByRole('alert').filter({ hasText: '状态已变化' }).waitFor({ state: 'hidden' });
  await problems().getByLabel('问题补充 ' + key, { exact: true }).fill('切换输入条件后主动重试，保留既有失败方案'); await problems().getByRole('button', { name: '重新打开并记录新条件', exact: true }).click(); await problems().getByText(/复发 \/ 重新打开/).waitFor();
  await page.getByRole('tab', { name: '记忆中心', exact: true }).click(); await problems().getByRole('button', { name: '读取问题记忆与提醒', exact: true }).click(); await problems().getByRole('button', { name: '打开关联对象与继续排查', exact: true }).click();
  await panel().getByRole('heading', { name: /^回归未通过/ }).waitFor(); await page.waitForFunction(({ id, target }) => document.querySelector('select[aria-label="历史排查"]')?.value === id && document.querySelector('select[aria-label="排查对象"]')?.value === target, { id, target: f.feature.ref.stableId }); assert.equal(await panel().getByLabel('历史排查', { exact: true }).inputValue(), id); assert.equal(await panel().getByLabel('排查对象', { exact: true }).inputValue(), f.feature.ref.stableId); await capture('memory-center-object-continue.png');
  results.push({ name: 'explicit-acceptance-confirmed-SQLite-memory-optimistic-conflict-and-object-navigation', result: 'passed' });
  await problems().getByLabel('问题补充 ' + key, { exact: true }).fill('后台断连也必须保留用户补充'); await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('debug:execute')); await problems().getByRole('button', { name: '读取问题记忆与提醒', exact: true }).click(); await problems().getByRole('alert').waitFor(); assert.equal(await problems().getByLabel('问题补充 ' + key, { exact: true }).inputValue(), '后台断连也必须保留用户补充'); await capture('ipc-failure-retains-draft.png');
  results.push({ name: 'actual-IPC-handler-outage-preserves-problem-notes', result: 'passed' });
} catch (error) { process.exitCode = 1; console.error(error); results.push({ name: 'unexpected', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); if (page) await writeFile(resolve(evidence, 'failure.txt'), await page.locator('body').innerText()).catch(() => {}); }
finally { await app?.close(); await writeFile(resolve(evidence, 'problem-memory-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', directory: f.directory, memoryId, realModelRequests: 0, results }, null, 2)); }
