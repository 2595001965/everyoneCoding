import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { startAuthFixture } from '../fixtures/desktop-auth.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/T011/portal-session'); await mkdir(evidence, { recursive: true });
const fixture = await startAuthFixture(); let browser, portal; const checks = [];
try {
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: fixture.address, rewrite: path => path.replace(/^\/api/, '') } } } });
  browser = await chromium.launch({ channel: 'msedge', headless: true }); const context = await browser.newContext();
  await context.route(/https:\/\/(accounts\.google\.com|github\.com)\//, route => route.fulfill({ contentType: 'text/html', body: '<p>供应商协议测试边界，未执行真实授权</p>' }));
  const page = await context.newPage(); await page.goto(portal.resolvedUrls.local[0]); const panel = page.getByRole('region', { name: 'Google / GitHub 登录与绑定' });
  await panel.getByRole('button', { name: '发起 Google 登录', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '已创建授权事务' }).waitFor();
  await panel.getByLabel('回调 code', { exact: true }).fill('portal-google'); await panel.getByRole('button', { name: '提交回调登录', exact: true }).click(); await panel.getByRole('status').filter({ hasText: 'Google 授权成功' }).waitFor();
  const userId = await panel.locator('dd').innerText(); assert.match(userId, /^[a-f0-9-]{36}$/); checks.push({ name: 'portal-consumes-shared-session-envelope-and-retains-session', result: 'passed' });
  await panel.getByRole('button', { name: 'GitHub', exact: true }).click(); await panel.getByRole('button', { name: '绑定到当前账户', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '已创建授权事务' }).waitFor();
  await panel.getByLabel('回调 code', { exact: true }).fill('portal-github'); await panel.getByRole('button', { name: '提交回调登录', exact: true }).click(); await panel.getByRole('status').filter({ hasText: 'GitHub 授权成功' }).waitFor(); assert.equal(await panel.locator('dd').innerText(), userId);
  const count = await fixture.db.pool.query('SELECT provider FROM platform_login_identities WHERE user_id=$1 ORDER BY provider', [userId]); assert.deepEqual(count.rows.map(r => r.provider), ['github', 'google']);
  await panel.screenshot({ path: resolve(evidence, 'portal-session-and-binding.png') }); checks.push({ name: 'portal-consumes-shared-bind-envelope-without-switching-account', result: 'passed' });
} finally { await writeFile(resolve(evidence, 'oauth-session-smoke.json'), JSON.stringify({ checks, realProviderAuthorization: 'not_run' }, null, 2)); await browser?.close(); await portal?.httpServer.close(); await fixture.close(); }
console.log(JSON.stringify(checks));
