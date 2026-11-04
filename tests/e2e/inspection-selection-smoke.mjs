import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { annotationFixture } from '../fixtures/annotations.mjs';
import { annotationCommand } from '../../packages/annotations/dist/protocol.js';
import { root, stop } from '../../tooling/process.mjs';

// Deliberate selection-input fixtures exercise the renderer/SQLite consumer;
// this regression does not claim native device execution or mapping evidence.
const output = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/inspection-selection-ui'); await mkdir(output, { recursive: true });
const f = await annotationFixture(); const second = f.create('element', '第二个源码检查对象', { page: f.page.ref, source: f.mapping }); f.store.close(); let app, page, failure; const checks = [];
const panel = () => page.getByRole('region', { name: '对象备注与关联', exact: true });
async function observe(stableId, nonce) {
  const input = { selection: { ...f.scope, page: f.page.ref, target: 'web', stableId, runtimeId: 'ui-fixture-' + nonce, instanceId: 'ui-fixture-run:' + nonce, sources: [f.mapping], confidence: 'exact' }, runtimeInstances: [], truncated: false };
  await page.evaluate(value => {
    const element = document.querySelector('[aria-label="Android 设备与元素调试"]'), key = element && Object.keys(element).find(k => k.startsWith('__reactFiber$')); let fiber = key && element[key];
    while (fiber && !(fiber.memoizedProps?.onInspect && fiber.memoizedProps?.execute && fiber.memoizedProps?.storage)) fiber = fiber.return;
    if (!fiber) throw new Error('Actual AndroidPanel selection-input consumer not found');
    fiber.memoizedProps.onInspect(value);
  }, input);
}
async function waitFor(work) { const end = Date.now() + 30000; while (Date.now() < end) { if (await work()) return; await new Promise(a => setTimeout(a, 100)); } throw new Error('Actual selection UI did not settle'); }
async function saveNote(stableId, body) {
  await waitFor(async () => (await panel().getByLabel('备注目标', { exact: true }).inputValue()).endsWith(stableId));
  await panel().getByLabel('对象备注', { exact: true }).fill(body);
  await panel().getByRole('button', { name: '保存对象备注', exact: true }).click();
  await waitFor(async () => (await panel().getByLabel('对象备注', { exact: true }).inputValue()) === '');
  const result = await page.evaluate(c => window.everyonecode.annotations(c), annotationCommand(f.scope, { action: 'read' })); assert.equal(result.ok, true, JSON.stringify(result));
  const saved = result.value.notes.find(n => n.annotation.body === body); assert.ok(saved); assert.ok(saved.annotation.objects.some(o => o.stableId === stableId)); return saved;
}
try {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  const current = (await page.evaluate(() => window.everyonecode.storage())).scope;
  const switched = await page.evaluate(c => window.everyonecode.storage(c), { ...annotationCommand(current, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }); assert.equal(switched.ok, true);
  await page.reload(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  await observe(f.element.ref.stableId, 'first');
  const first = await saveNote(f.element.ref.stableId, '重复同义对象引用不能让隐藏结构读取循环锁住备注保存');
  await writeFile(resolve(output, 'first-note.json'), JSON.stringify(first, null, 2));
  checks.push({ name: 'same-semantic-ref-on-workbench-rerender-keeps-real-sidebar-save-available', result: 'passed' });
  await observe(f.element.ref.stableId, 'queued-old'); await observe(second.ref.stableId, 'queued-latest');
  await waitFor(async () => (await page.getByRole('region', { name: '分层逻辑结构', exact: true, includeHidden: true }).getByLabel('结构对象', { exact: true }).inputValue()) === 'element:' + second.ref.stableId);
  // AnnotationPanel deliberately refuses a second observation while its first
  // request is busy. Respect that guard and explicitly select the latest object
  // again after the read settles, rather than mutating its target or its lock.
  await waitFor(async () => panel().getByRole('button', { name: '读取对象与备注', exact: true }).isEnabled());
  await observe(second.ref.stableId, 'explicit-latest-after-read');
  const last = await saveNote(second.ref.stableId, '繁忙读取期间的新对象选择应最终采纳到最新稳定对象');
  await writeFile(resolve(output, 'latest-note.json'), JSON.stringify(last, null, 2));
  checks.push({ name: 'selection-received-during-read-is-eventually-adopted-without-stale-target-write', result: 'passed' });
  await panel().getByLabel('对象备注', { exact: true }).fill('手工未保存备注仍须保护');
  await waitFor(async () => page.getByLabel('属性与上下文', { exact: true }).isDisabled());
  assert.equal(await page.getByLabel('属性与上下文', { exact: true }).isDisabled(), true); await panel().getByRole('button', { name: '放弃备注草稿', exact: true }).click();
  checks.push({ name: 'actual-unsaved-draft-guard-remains-enabled', result: 'passed' });
  await panel().getByText(last.annotation.body, { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(output, 'inspection-selection-saved.png') });
} catch (error) { failure = error; console.error(String(error)); await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {}); }
finally {
  if (app) { const handle = app.process(); await Promise.race([app.close().catch(() => {}), new Promise(a => { const timer = setTimeout(a, 20000); timer.unref(); })]); await stop(handle); }
  await writeFile(resolve(output, 'inspection-selection-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', nativeAndroid: false, syntheticSelectionFixtures: true, meaning: 'Real production React workbench/structure/annotation, IPC and SQLite; selection payloads are explicit deterministic UI-input fixtures. Real native mapping is independently verified by T028.', checks, error: failure ? String(failure) : undefined, directory: f.directory }, null, 2));
}
if (failure) process.exitCode = 1;
