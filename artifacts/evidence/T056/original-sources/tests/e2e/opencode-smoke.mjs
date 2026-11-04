import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { openCodeFixture, nativeSample } from '../fixtures/importers/opencode.mjs';
import { importCommand } from '../../packages/importers/core/dist/protocol.js';
import { until } from '../fixtures/agent.mjs';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T059/ui-attempt'); await mkdir(evidence, { recursive: true });
const f = await openCodeFixture(), future = await nativeSample(); future.info.version = '99.0.0'; await writeFile(resolve(f.source, 'future.opencode.json'), JSON.stringify(future)); f.close();
let app, page; const checks = [];
const panel = () => page.getByRole('region', { name: '外部会话与 skill 导入', exact: true });
async function pick(path) { await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, path); }
async function call(payload) { const r = await page.evaluate(c => window.everyonecode.importers(c), importCommand(f.scope, payload)); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
async function idle() { await until(async () => !(await panel().getByRole('button', { name: '读取导入记录', exact: true }).isDisabled())); }
async function capture(name, locator = panel()) { await locator.scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(evidence, name) }); }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const state = await page.evaluate(() => window.everyonecode.storage());
  if (state.scope.projectId !== f.scope.projectId) { const c = { ...importCommand(state.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }; assert.equal((await page.evaluate(c => window.everyonecode.storage(c), c)).ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); const tab = page.getByRole('tab', { name: '项目控制台', exact: true }); if (await tab.count()) await tab.click(); else await page.getByLabel('打开工作台标签', { exact: true }).selectOption('项目控制台');
  await panel().getByRole('button', { name: '读取导入记录', exact: true }).click(); await idle();
}
try {
  await launch(); await panel().getByLabel('资料来源', { exact: true }).selectOption('opencode'); await panel().getByLabel('OpenCode skill 来源作用域', { exact: true }).selectOption('project'); await pick(f.source);
  const original = await readFile(f.file); await panel().getByRole('button', { name: '选择导入目录并预览', exact: true }).click(); await panel().getByRole('heading', { name: '冻结预览 · 尚未提交', exact: true }).waitFor();
  assert.equal(await panel().getByRole('checkbox').count(), 2); await panel().getByText(/仅验证 OpenCode 1.18.32 官方 export JSON/).waitFor(); await capture('opencode-preview.png', panel().getByLabel('外部导入预览'));
  await panel().getByRole('button', { name: '导入选定资料', exact: true }).click(); await idle(); let v = await call({ action: 'read' }); assert.equal(v.records.length, 2); assert.equal(v.batches[0].state.diagnostics.length, 1); assert.ok(original.equals(await readFile(f.file)));
  await panel().getByRole('button', { name: 'release-check · skill', exact: true }).click(); await idle(); await panel().getByText('待检查 / 禁用', { exact: false }).waitFor(); const raw = JSON.parse(await panel().getByLabel('导入原始副本与资源', { exact: true }).innerText()); assert.equal(raw.item.scope, 'project'); assert.equal(raw.resources.find(r => r.path === 'references/missing.md').state, 'missing'); await capture('opencode-skill.png', panel().getByLabel('导入原始副本与资源'));
  await panel().getByRole('button', { name: 'T059 real OpenCode shell transcript · session', exact: true }).click(); await idle(); await panel().getByLabel('历史会话参考', { exact: true }).waitFor(); const reference = JSON.parse(await panel().getByLabel('历史会话参考', { exact: true }).inputValue()); assert.deepEqual(reference.session.messages.map(m => m.role), ['user', 'assistant', 'tool']); await capture('opencode-session.png', panel().getByLabel('历史会话参考')); checks.push({ name: 'actual-Electron-registered-adapter-official-export-role-tool-preview-skill-resources-and-version-failure', result: 'passed' });
  await pick(f.source); await panel().getByRole('button', { name: '选择导入目录并预览', exact: true }).click(); await panel().getByRole('heading', { name: '冻结预览 · 尚未提交', exact: true }).waitFor(); await panel().getByRole('button', { name: '导入选定资料', exact: true }).click(); await idle(); v = await call({ action: 'read' }); assert.equal(v.records.length, 2); assert.ok(v.batches.at(-1).state.results.every(r => r.state === 'skipped')); checks.push({ name: 'repeat-original-source-zero-new-records-with-persisted-per-item-report', result: 'passed' });
  await app.close(); app = undefined; await launch(); v = await call({ action: 'read' }); assert.equal(v.records.length, 2); const first = v.batches[0]; await panel().getByRole('button', { name: '撤销本批次 ' + first.ref.stableId.slice(0, 8), exact: true }).click(); await idle(); assert.equal((await call({ action: 'read' })).records.length, 0); await capture('opencode-undo.png', panel().getByRole('heading', { name: '本次导入报告与撤销', exact: true })); checks.push({ name: 'full-Electron-restart-retains-native-import-and-atomic-undo', result: 'passed' });
} catch (error) { console.error(error); process.exitCode = 1; checks.push({ name: 'unexpected-failure', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {}); }
finally { await app?.close(); await writeFile(resolve(evidence, 'opencode-smoke.json'), JSON.stringify({ at: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', userData: f.directory, actualCLIExportVersion: '1.18.32', fileDialogBoundaryInjected: true, externalModelCalls: 0, checks }, null, 2)); }
