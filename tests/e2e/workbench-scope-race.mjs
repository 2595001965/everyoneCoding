// Real Electron/IPC/SQLite regression for project transitions and retained drafts.
// The late callback is captured from the real old React panel; no backend result
// or production scope decision is replaced by a protocol fixture.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root } from '../../tooling/process.mjs';

const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/workbench-scope-race'); await mkdir(evidence, { recursive: true });
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/workbench-scope-race-'));
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
let app, page; const checks = [];
try {
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(45000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const storage = page.getByRole('region', { name: '本地资料与恢复', exact: true });
  const design = page.getByRole('region', { name: '跨端设计模型与历史', exact: true });
  async function captureOldDirty() {
    await page.evaluate(() => {
      const panel = document.querySelector('[aria-label="跨端设计模型与历史"]');
      let fiber = panel[Object.keys(panel).find(key => key.startsWith('__reactFiber'))];
      while (fiber && typeof fiber.memoizedProps?.onDirty !== 'function') fiber = fiber.return;
      if (!fiber) throw new Error('Actual design panel dirty callback unavailable');
      window.__oldScopeDirty = fiber.memoizedProps.onDirty;
    });
  }
  async function createAndImmediatelyOpen(name) {
    await storage.getByRole('button', { name: '读取本地资料', exact: true }).click();
    await storage.getByRole('status').filter({ hasText: '资料已读取' }).waitFor();
    await storage.getByLabel('新身份或项目名称', { exact: true }).fill(name);
    await storage.getByRole('button', { name: '创建项目范围', exact: true }).click();
    await storage.getByRole('status').filter({ hasText: '已创建项目资料范围' }).waitFor();
    // No sleep or repeated navigation: the first click after successful creation
    // must work even while hidden panels initialize for the new scope.
    await page.getByRole('tab', { name: '设计模型', exact: true }).click();
    await design.getByRole('button', { name: '读取设计目录', exact: true }).click();
    await design.getByRole('status').filter({ hasText: '设计目录已读取' }).waitFor();
    assert.equal(await page.getByRole('tab', { name: '设计模型', exact: true }).getAttribute('aria-selected'), 'true');
    return (await page.evaluate(() => window.everyonecode.storage())).scope;
  }
  const scopeA = await createAndImmediatelyOpen('快速范围 A'); await captureOldDirty();
  await page.getByRole('tab', { name: '资料', exact: true }).click();
  const scopeB = await createAndImmediatelyOpen('快速范围 B'); assert.notEqual(scopeA.projectId, scopeB.projectId);
  const openWindow = page.getByRole('button', { name: '打开项目窗口', exact: true });
  await page.waitForFunction(() => { const button = [...document.querySelectorAll('button')].find(button => button.textContent === '打开项目窗口'); return button && !button.disabled; });
  await page.evaluate(() => window.__oldScopeDirty(true));
  // A layout roundtrip flushes React and confirms that a late old-scope callback
  // cannot poison the current scope's window/scope protection flags.
  await page.getByLabel('任务终端区域', { exact: true }).uncheck();
  await page.getByRole('status').filter({ hasText: '窗口布局已保存' }).waitFor();
  assert.equal(await openWindow.isDisabled(), false);
  assert.equal((await page.evaluate(() => window.everyonecode.storage())).scope.projectId, scopeB.projectId);
  checks.push({ name: 'immediate-project-navigation-and-old-scope-late-dirty-callback-isolation', result: 'passed', scopeA, scopeB });

  await design.getByLabel('设计名称', { exact: true }).fill('草稿保护'); await design.getByRole('button', { name: '新建设计', exact: true }).click();
  await design.getByRole('status').filter({ hasText: '设计已创建' }).waitFor();
  const saved = JSON.parse(await design.getByLabel('设计 JSON', { exact: true }).inputValue()), changed = { ...saved, name: '保留真实未保存草稿' };
  const draft = JSON.stringify(changed, null, 2); await design.getByLabel('设计 JSON', { exact: true }).fill(draft);
  await page.getByRole('tab', { name: '文档中心', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '先保存或放弃“设计模型”中的编辑' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: '设计模型', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await design.getByLabel('设计 JSON', { exact: true }).inputValue(), draft);
  assert.equal(await openWindow.isDisabled(), true);
  await design.getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await design.getByRole('status').filter({ hasText: '已读取设计保存版本' }).waitFor();
  await page.getByRole('tab', { name: '文档中心', exact: true }).click(); await page.getByRole('heading', { name: '文档中心', exact: true }).waitFor();
  checks.push({ name: 'visible-unsaved-draft-still-blocks-navigation-and-window-switch-until-explicit-discard', result: 'passed' });
  await page.screenshot({ path: resolve(evidence, 'scope-and-draft-protection.png') });
} catch (error) { process.exitCode = 1; checks.push({ name: 'scope-race-regression', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'scope-race-failure.png') }).catch(() => {}); console.error(error); }
finally { await app?.close(); await writeFile(resolve(evidence, 'workbench-scope-race.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData, checks }, null, 2)); }
