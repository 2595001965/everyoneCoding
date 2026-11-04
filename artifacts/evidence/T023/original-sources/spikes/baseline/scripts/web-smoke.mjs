import { chromium } from 'playwright';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

await mkdir('evidence', { recursive: true });
const executablePath = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
].find(existsSync);
let server, browser;
try {
  if (!executablePath) {
    await writeFile('evidence/web.json', JSON.stringify({ result: 'not_run', reason: 'Microsoft Edge executable not found; Web build checked separately' }, null, 2) + '\n');
  } else {
    server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
    const port = server.httpServer.address().port;
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1080, height: 800 } });
    await page.goto(`http://127.0.0.1:${port}`);
    await page.getByRole('heading', { name: '工程基线最小窗口' }).waitFor();
    await page.getByRole('button', { name: '本地计数：0' }).click();
    await page.getByRole('button', { name: '本地计数：1' }).waitFor();
    assert.equal(await page.getByRole('button', { name: '核验后台', exact: true }).isDisabled(), true);
    assert.equal(await page.evaluate(() => typeof window.baseline), 'undefined');
    await page.screenshot({ path: 'evidence/web-window.png', fullPage: true });
    const report = { result: 'passed', version: browser.version(), executablePath, counter: 1, productBridgeAbsent: true, screenshot: 'evidence/web-window.png' };
    await writeFile('evidence/web.json', JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  }
} finally {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
