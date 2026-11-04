import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { _electron } from 'playwright';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T027'); const smoke = JSON.parse(await readFile(resolve(evidence, 'preview-web-smoke.json')));
const directory = resolve(smoke.directory); const boundary = relative(resolve(root, 'artifacts/runtime'), directory); assert.ok(!isAbsolute(boundary) && !boundary.startsWith('..') && boundary.startsWith('T027-desktop-'));
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(directory, 'profile') }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env });
try {
  const page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); await page.getByRole('tab', { name: '项目预览', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Web 元素与源码检查' }); await panel.getByRole('button', { name: '读取元素与已保存备注', exact: true }).click(); await panel.getByText('创建前先保留真实校验', { exact: true }).waitFor();
  const notes = panel.locator('[aria-label="预览备注记录"]'); assert.equal(await notes.getByText('待关联 · v1', { exact: true }).count(), 2); assert.ok((await readFile(resolve(directory, 'ordinary-web/src/App.tsx'), 'utf8')).includes('创建按钮已移除'));
  await notes.screenshot({ path: resolve(evidence, 'preview-persistent-pending-notes.png') }); await writeFile(resolve(evidence, 'preview-notes-capture.json'), JSON.stringify({ result: 'passed', recordedAt: new Date().toISOString(), directory, noteCount: 2, deletedSourceChecked: true, screenshots: ['preview-persistent-pending-notes.png'] }, null, 2));
} finally { await app.close(); }
