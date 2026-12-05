import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startTestAtlas } from './support.js';

test('Weft 实时图谱跟随保存、保留历史并从错误恢复', async ({ page }, testInfo) => {
  const workspace = testInfo.outputPath('workspace');
  await mkdir(workspace, { recursive: true });
  const source = join(workspace, 'main.js');
  await writeFile(source, 'function first() { return 1; }\nfirst();\n');
  const atlas = await startTestAtlas({ liveProject: { path: workspace, name: 'Weft' } });
  try {
    const endpoint = `${atlas.webOrigin}/api/projects/live`;
    expect((await page.request.post(endpoint, { data: {} })).status()).toBe(403);
    expect((await page.request.post(`${atlas.webOrigin}/api/projects/open`, {
      headers: { origin: atlas.webOrigin }, data: { path: workspace },
    })).status()).toBe(403);

    await page.goto(`${atlas.webOrigin}/?live=1`);
    const buildPicker = page.getByLabel('构建版本');
    const projectPicker = page.getByLabel('项目');
    const status = page.getByRole('status').filter({ hasText: /实时更新中|源码扫描失败|已暂停跟随/ });
    await expect(projectPicker.locator('option:checked')).toHaveText('Weft');
    await expect(page.getByText('first', { exact: true }).first()).toBeVisible();
    const firstBuild = await buildPicker.inputValue();

    const unchanged = await page.waitForResponse(response => response.url() === endpoint && response.ok());
    expect(await unchanged.json()).toMatchObject({ buildId: firstBuild });
    await expect(buildPicker.locator('option')).toHaveCount(1);

    await writeFile(source, 'function {\n');
    await expect(status).toContainText('源码扫描失败');
    await expect(buildPicker).toHaveValue(firstBuild);
    await expect(page.getByText('first', { exact: true }).first()).toBeVisible();

    await writeFile(source, 'function second() { return 2; }\nsecond();\n');
    await expect(status).toHaveText('实时更新中');
    await expect(page.getByText('second', { exact: true }).first()).toBeVisible();
    await expect(buildPicker).not.toHaveValue(firstBuild);
    const secondBuild = await buildPicker.inputValue();

    await buildPicker.selectOption(firstBuild);
    await expect(status).toHaveText('已暂停跟随');
    await rename(source, join(workspace, 'renamed.js'));
    await expect(buildPicker.locator('option')).toHaveCount(3);
    await expect(buildPicker).toHaveValue(firstBuild);
    await expect(page.getByText('first', { exact: true }).first()).toBeVisible();

    await page.getByRole('button', { name: '跟随最新源码' }).click();
    await expect(status).toHaveText('实时更新中');
    await expect(buildPicker).not.toHaveValue(firstBuild);
    await expect(buildPicker).not.toHaveValue(secondBuild);
    await expect(page.getByLabel('图中入口').getByRole('option', { name: 'renamed.js' })).toHaveCount(1);
    await expect(page.getByText('second', { exact: true }).first()).toBeVisible();
  } finally {
    await page.goto('about:blank');
    await atlas.close();
  }
});
