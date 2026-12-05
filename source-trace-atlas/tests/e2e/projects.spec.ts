import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { startTestAtlas } from './support.js';

const projectConfig = JSON.stringify({ include: ['src/**/*.ts'] });

async function writeProject(parent: string, name: string, entry: string, marker: string) {
  const directory = join(parent, name);
  const src = join(directory, 'src');
  await mkdir(src, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'tsconfig.json'), projectConfig, 'utf8'),
    writeFile(join(src, 'index.ts'), `export function ${entry}() { return greet(); }\nfunction greet() { return '${marker}'; }\n`, 'utf8'),
  ]);
  return directory;
}

async function uploadFolder(page: Page, directory: string) {
  await page.evaluate(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true }));
  await page.getByRole('button', { name: '打开文件夹', exact: true }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '上传文件夹', exact: true }).click(),
  ]);
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/projects/import', { timeout: 25_000 }),
    chooser.setFiles(directory),
  ]);
  expect(response.status(), await response.text()).toBe(201);
}

async function openFolder(page: Page, directory: string, expectedStatus = 201) {
  const pathInput = page.getByRole('textbox', { name: '本机文件夹路径' });
  if (!await pathInput.isVisible()) await page.getByRole('button', { name: '打开文件夹', exact: true }).click();
  await pathInput.fill(directory);
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/projects/open', { timeout: 25_000 }),
    page.getByRole('button', { name: '分析文件夹', exact: true }).click(),
  ]);
  expect(response.request().postDataJSON()).toEqual({ path: directory });
  expect(response.status(), await response.text()).toBe(expectedStatus);
}

test('打开两个源码文件夹，从无路由的调用图定位源码并返回订单示例', async ({ page }) => {
  const atlas = await startTestAtlas();
  try {
    const [firstDirectory, secondDirectory] = await Promise.all([
      writeProject(atlas.tempDir, '目录甲', 'firstProject', '甲项目源码'),
      writeProject(atlas.tempDir, '目录乙', 'secondProject', '乙项目源码'),
    ]);
    await page.goto(atlas.webOrigin);

    const project = page.getByLabel('项目', { exact: true });
    const graph = page.getByTestId('graph-panel');
    const firstNode = graph.getByText('firstProject', { exact: true });
    const secondNode = graph.getByText('secondProject', { exact: true });
    const source = page.getByTestId('source-panel');
    const sourcePath = source.getByTestId('source-selection').getByText('src/index.ts', { exact: true });
    const code = source.getByLabel('源码文本');
    const demo = page.getByRole('button', { name: '查询库存', exact: true });
    const requests = page.getByTestId('run-choice');
    await demo.click();
    await expect(page.getByTestId('mapping-status')).toHaveAttribute('data-mapping-status', 'mapped');
    await expect(requests).toHaveCount(1);
    await expect(requests.first()).toContainText('GET /inventory/:sku');

    let chooserOpened = false;
    page.on('filechooser', () => { chooserOpened = true; });
    await openFolder(page, firstDirectory);
    expect(chooserOpened).toBe(false);
    await expect(project.locator('option:checked')).toHaveText('目录甲');
    await expect(demo).toBeHidden();
    await expect(requests).toHaveCount(0);
    await firstNode.click();
    await expect(sourcePath).toBeVisible();
    await expect(code).toContainText('甲项目源码');

    const secondConfig = join(secondDirectory, 'tsconfig.json');
    await writeFile(secondConfig, '{', 'utf8');
    await openFolder(page, secondDirectory, 422);
    await expect(page.getByRole('alert')).toContainText('无法分析项目');
    await expect(project.locator('option:checked')).toHaveText('目录甲');
    await expect(code).toContainText('甲项目源码');

    await writeFile(secondConfig, projectConfig, 'utf8');
    await openFolder(page, secondDirectory);
    await expect(project.locator('option:checked')).toHaveText('目录乙');
    await page.reload();
    await expect(project.locator('option:checked')).toHaveText('目录乙');
    await expect(firstNode).toBeHidden();
    await expect(code).toBeHidden();
    await secondNode.click();
    await expect(sourcePath).toBeVisible();
    await expect(code).toContainText('乙项目源码');
    await expect(code).not.toContainText('甲项目源码');

    await project.selectOption({ label: '目录甲' });
    await expect(secondNode).toBeHidden();
    await firstNode.click();
    await expect(code).toContainText('甲项目源码');

    await project.selectOption({ label: '订单示例' });
    await expect(firstNode).toBeHidden();
    await expect(demo).toBeVisible();
    await expect(requests).toHaveCount(1);
    await expect(requests.first()).toContainText('GET /inventory/:sku');
  } finally {
    await atlas.close();
  }
});

test('导入多服务目录后可以分别打开同名路由的源码', async ({ page }) => {
  const atlas = await startTestAtlas();
  try {
    const directory = join(atlas.tempDir, '多服务目录');
    await mkdir(directory);
    const services = [
      { file: 'platform.ts', handler: 'platformHealth' },
      { file: 'template.ts', handler: 'templateHealth' },
    ];
    await Promise.all(services.map(({ file, handler }) => writeFile(join(directory, file), `import Fastify from 'fastify';
const app = Fastify();
function ${handler}() { return 'live'; }
app.get('/health/live', ${handler});`, 'utf8')));
    await page.goto(atlas.webOrigin);
    await uploadFolder(page, directory);

    const entry = page.getByLabel('图中入口', { exact: true });
    const graph = page.getByTestId('graph-panel');
    const selection = page.getByTestId('source-selection');
    await expect(entry).toHaveValue('*');
    await expect(graph).toContainText('全部 2 个源码文件');
    for (const { handler } of services) await expect(graph.getByText(handler, { exact: true })).toBeVisible();

    const fileOption = entry.getByRole('option', { name: 'platform.ts', exact: true });
    await entry.selectOption({ value: (await fileOption.getAttribute('value'))! });
    await expect(graph.getByText('platformHealth', { exact: true })).toBeVisible();
    await expect(graph.getByText('templateHealth', { exact: true })).toHaveCount(0);

    for (const { file, handler } of services) {
      const option = entry.getByRole('option', { name: new RegExp(`/health/live.*${file}`) });
      await expect(option).toHaveCount(1);
      await entry.selectOption({ value: await option.getAttribute('value') ?? '' });
      await graph.getByText(handler, { exact: true }).click();
      await expect(selection.getByText(file, { exact: true })).toBeVisible();
    }
  } finally {
    await atlas.close();
  }
});

test('导入大型调用图后只绘制视口内元素，并可定位源码', async ({ page }) => {
  const atlas = await startTestAtlas();
  try {
    const directory = join(atlas.tempDir, '大型源码目录');
    await mkdir(directory);
    const source = Array.from({ length: 1800 }, (_, index) =>
      `export function call${index}() { return Math.abs(${index}); }`,
    ).join('\n');
    await writeFile(join(directory, 'generated.ts'), source, 'utf8');
    await page.goto(atlas.webOrigin);
    await openFolder(page, directory);
    await expect(page.getByLabel('项目', { exact: true }).locator('option:checked')).toHaveText('大型源码目录');

    const graph = page.getByTestId('graph-panel');
    const nodes = graph.locator('.react-flow__node');
    const visibleFunction = graph.locator('.canvas-node--function').nth(3);
    await expect(visibleFunction).toBeVisible();
    await expect.poll(() => nodes.count()).toBeLessThan(300);
    const labels = graph.locator('.canvas-node--function strong');
    const initial = new Set(await labels.allTextContents());
    await visibleFunction.hover();
    const start = await visibleFunction.boundingBox();
    if (!start) throw new Error('可见函数节点没有显示');
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 180, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByTestId('source-selection')).toHaveCount(0);

    const newLabels = async () => (await labels.allTextContents()).filter(label => !initial.has(label));
    await expect.poll(async () => (await newLabels()).length).toBeGreaterThan(0);
    const revealed = await newLabels();
    const label = revealed[Math.floor(revealed.length / 2)]!;
    await graph.getByText(label, { exact: true }).click();
    const sourcePanel = page.getByTestId('source-panel');
    await expect(sourcePanel.getByTestId('source-selection')).toContainText('generated.ts');
    await expect(sourcePanel.locator('.code-line--selected')).toContainText(`function ${label}()`);

    const readPeakNodeCount = await graph.evaluateHandle(panel => {
      const count = () => panel.querySelectorAll('.react-flow__node').length;
      let peak = count();
      const observer = new MutationObserver(() => { peak = Math.max(peak, count()); });
      observer.observe(panel, { childList: true, subtree: true });
      return () => { observer.disconnect(); return peak; };
    });
    const overview = graph.getByLabel('全图概览', { exact: true });
    for (const endpoint of ['call0', 'call1799']) {
      const target = graph.getByText(endpoint, { exact: true });
      await expect(target).toHaveCount(0);
      await graph.getByRole('button', { name: '适应画布' }).click();
      await expect(overview).toBeVisible();
      const bounds = await overview.boundingBox();
      if (!bounds) throw new Error('全图概览没有显示');
      const y = endpoint === 'call0' ? 1 : bounds.height - 1;
      await overview.click({ position: { x: bounds.width / 4, y } });
      await expect(overview).toBeHidden();
      await expect(target).toBeInViewport();
      await target.click();
      await expect(sourcePanel.locator('.code-line--selected')).toContainText(`function ${endpoint}()`);
    }
    expect(await readPeakNodeCount.evaluate(read => read())).toBeLessThan(300);
  } finally {
    await atlas.close();
  }
});

test('大量调用边穿过视口时仍可拖动，并可点击批量绘制的连线定位源码', async ({ page }) => {
  const atlas = await startTestAtlas();
  try {
    const directory = join(atlas.tempDir, '交叉调用');
    await mkdir(directory);
    const size = 1600;
    const sinks = Array.from({ length: size }, (_, i) => `function sink${i}() { return ${i}; }`);
    // 两列错开半列配对，每条边都穿过中线，同时交点分布在两列之间。
    const calls = Array.from({ length: size }, (_, i) => `export function call${i}() { return sink${(i + size / 2) % size}(); }`);
    await writeFile(join(directory, 'crossings.ts'), [...sinks, ...calls].join('\n'), 'utf8');
    await page.goto(atlas.webOrigin);
    await openFolder(page, directory);
    const graph = page.getByTestId('graph-panel');
    await expect(graph).toContainText('1,600 条边');
    await graph.getByRole('button', { name: '适应画布' }).click();
    const overview = graph.getByLabel('全图概览', { exact: true });
    await overview.click();
    await expect(overview).toBeHidden();

    const drawing = graph.getByTestId('dense-edges');
    await expect(drawing).toBeVisible();
    await expect.poll(() => graph.locator('.react-flow__edge').count()).toBeLessThan(500);
    const position = await drawing.evaluate(element => {
      const canvas = element as HTMLCanvasElement;
      const area = canvas.getBoundingClientRect();
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      for (let dy = 20; dy < area.height - 20; dy += 5) {
        for (let dx = 20; dx < area.width - 50; dx++) {
          const col = Math.floor(dx * canvas.width / area.width);
          const row = Math.floor(dy * canvas.height / area.height);
          if (data[(row * canvas.width + col) * 4 + 3]! < 32) continue;
          const x = area.x + dx, y = area.y + dy;
          // 仅选屏幕上的 Canvas 笔画，排除覆盖它的 SVG 边、节点和控件。
          if (document.elementFromPoint(x, y)?.matches('.react-flow__pane')) return { x, y };
        }
      }
      throw new Error('没有找到可独立点击的批量连线');
    });

    const anchor = graph.getByText('call800', { exact: true });
    const start = await anchor.boundingBox();
    if (!start) throw new Error('中线附近的函数节点没有显示');
    await page.mouse.move(position.x, position.y);
    await page.mouse.down();
    await page.mouse.move(position.x + 32, position.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await anchor.boundingBox())!.x - start.x)).toBe(32);
    await expect(page.getByTestId('source-selection')).toHaveCount(0);

    const click = { x: position.x + 32, y: position.y + 10 };
    await page.mouse.click(click.x, click.y);
    const source = page.getByTestId('source-panel');
    const selection = source.getByTestId('source-selection');
    await expect(selection).toHaveAttribute('data-edge-id', /.+/);
    await expect(selection).toContainText('crossings.ts');
    await expect(source.locator('.code-line--selected mark')).toHaveText(/^sink\d+\(\)$/);
    const selectedId = await selection.getAttribute('data-edge-id');
    const selectedPath = graph.getByTestId(`rf__edge-${selectedId}`).locator('.react-flow__edge-interaction');
    expect(await selectedPath.evaluate((element, point) => {
      const path = element as SVGPathElement;
      return path.isPointInStroke(new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!.inverse()));
    }, click)).toBe(true);
  } finally {
    await atlas.close();
  }
});
