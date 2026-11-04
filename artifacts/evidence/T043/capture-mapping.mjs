import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron } from 'playwright';
import { root } from '../../../tooling/process.mjs';
const path = process.argv[2]; const source = JSON.parse(await readFile(resolve(path, 'transfer-smoke.json'), 'utf8'));
assert.equal(source.result, 'passed'); const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: resolve(source.directory, 'userData') }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env });
try { const page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); await page.getByRole('tab', { name: '项目控制台', exact: true }).click();
  await page.getByLabel('任务终端区域', { exact: true }).uncheck(); await page.getByLabel('属性与上下文', { exact: true }).uncheck(); const panel = page.getByRole('region', { name: '源码与完整资料导出恢复', exact: true });
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, resolve(source.directory, 'complete-archive.zip'));
  await panel.getByRole('button', { name: '选择 ZIP 并预览恢复', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '预览已完成' }).waitFor();
  const table = panel.getByRole('table'); await table.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })); await table.screenshot({ path: resolve(path, 'transfer-id-map-readable.png') }); await page.screenshot({ path: resolve(path, 'transfer-id-map-window.png') });
  await writeFile(resolve(path, 'mapping-visual-qa.json'), JSON.stringify({ at: new Date().toISOString(), result: 'passed', rows: await table.getByRole('row').count(), text: await table.innerText(), action: 'Only native ZIP selection and preview; no restore or file application' }, null, 2));
} finally { await app.close(); }
