import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail } from '../../apps/platform-api/dist/auth/migration.js';
import { migrateOAuth } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { migrateWechat } from '../../apps/platform-api/dist/modules/auth/providers/wechat/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';

const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/current/wechat-ui'); await mkdir(evidence, { recursive: true });
const network = [];
const db = await startTestDatabase(); let api; let browser; let portal; let page; let release; let enter; let entered; let gate; const checks = []; const errors = []; let exchanges = 0;
const config = { appId: 'wx0011223344556677', appSecret: 'only-test-server-secret', redirectUri: 'https://configured.test/auth/wechat/callback', embeddedCss: 'https://configured.test/wx.css' };
const remote = async url => {
  const parsed = new URL(url);
  if (parsed.pathname.endsWith('access_token')) {
    exchanges++; const code = parsed.searchParams.get('code');
    if (code === 'networkfail') throw Error('simulated remote timeout');
    if (code.startsWith('delayed')) { enter(); await gate; }
    const id = code === 'conflict' ? 'other-owned' : 'ui-alice';
    return Response.json({ access_token: 'test-upstream-' + id, refresh_token: 'only-upstream-refresh', expires_in: 7200, scope: 'snsapi_login', openid: 'openid-' + id, unionid: 'unionid-' + id });
  }
  const openid = parsed.searchParams.get('openid'); return Response.json({ openid, unionid: openid.replace('openid-', 'unionid-'), nickname: '微信协议测试账户' });
};
try {
  await migrateAccounts(db.pool); await migrateEmail(db.pool); await migrateOAuth(db.pool); await migrateWechat(db.pool);
  const accounts = new AccountService(db.pool);
  await accounts.acceptVerifiedLogin({ provider: 'wechat', subject: 'unionid:unionid-other-owned', displayName: '另一个测试账户' });
  api = createServer(db.url, undefined, undefined, config, remote); const address = await api.listen({ host: '127.0.0.1', port: 0 });
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: address, rewrite: path => path.replace(/^\/api/, '') } } } });
  const base = portal.resolvedUrls.local[0];
  browser = await chromium.launch({ channel: 'msedge', headless: true }); const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  // Deliberate external protocol simulation: never scans a QR or contacts WeChat.
  await context.route('https://open.weixin.qq.com/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>外部微信页面协议模拟；未访问真实微信</h1>' }));
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); await page.goto(base);
  context.on('response', response => { const url = new URL(response.url()); if (url.origin === new URL(base).origin) network.push({ path: url.pathname, status: response.status(), method: response.request().method() }); });
  const panel = page.locator('section[aria-labelledby="wechat-title"]');
  const screenshot = async name => { await panel.scrollIntoViewIfNeeded(); await panel.screenshot({ path: resolve(evidence, name + '.png') }); };
  async function start(binding = false) {
    const response = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/wechat/start') && r.request().method() === 'POST');
    await panel.getByRole('button', { name: binding ? '绑定其他微信到当前账户' : '发起微信授权（登录/注册）', exact: true }).click();
    const pending = await (await response).json(); await panel.getByRole('button', { name: '打开微信授权页面', exact: true }).waitFor(); return pending;
  }
  async function manual(pending, code) {
    const details = panel.locator('details'); if (await details.getAttribute('open') === null) await panel.getByText('手动提交回调', { exact: true }).click();
    await panel.getByLabel('微信回调 code', { exact: true }).fill(code); await panel.getByLabel('微信回调 state', { exact: true }).fill(pending.state);
    await panel.getByRole('button', { name: '提交微信回调', exact: true }).click();
  }
  let pending = await start();
  const popupPromise = page.waitForEvent('popup'); await panel.getByRole('button', { name: '打开微信授权页面', exact: true }).click(); const popup = await popupPromise; await popup.waitForLoadState();
  await popup.goto(base + 'auth/wechat/callback?code=ui-first&state=' + 'x'.repeat(43));
  await popup.getByRole('status').filter({ hasText: '未找到同一站点' }).waitFor(); assert.equal(exchanges, 0);
  const callbackStartedAt = Date.now();
  const callbackResponse = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/wechat/callback') && r.request().method() === 'POST', { timeout: 60000 });
  await popup.goto(base + 'auth/wechat/callback?code=ui-first&state=' + pending.state);
  const completedCallback = await callbackResponse; assert.equal(completedCallback.status(), 200);
  const callbackResponseAt = Date.now(); assert.equal((await completedCallback.json()).status, 'registered');
  // The callback page tells the user to return to the initiating tab. Activate
  // that real tab before visibility/rAF assertions; background tabs may pause.
  const beforeReturnVisibility = await page.evaluate(() => document.visibilityState);
  await page.bringToFront();
  await panel.getByRole('status').filter({ hasText: '已注册并登录' }).waitFor(); assert.equal(new URL(popup.url()).search, '');
  await writeFile(resolve(evidence, 'callback-phase-timing.json'), JSON.stringify({callbackStartedAt,callbackResponseAt,callbackUIAt:Date.now(),responseStatus:200,beforeReturnVisibility,returnedVisibility:await page.evaluate(()=>document.visibilityState),result:'passed'},null,2));
  assert.equal(await popup.evaluate(() => localStorage.length + sessionStorage.length), 0); await popup.close();
  await panel.getByRole('button', { name: '查看微信绑定', exact: true }).click(); await panel.getByText('共 1 个微信绑定（唯一登录方式，不可解绑）', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('button', { name: '解除微信绑定', exact: true }).isDisabled(), true);
  await screenshot('wechat-browser-return-and-bindings'); checks.push({ name: 'browser-popup-return-state-gate-and-bearer-bindings', result: 'passed' });
  pending = await start(); await panel.getByRole('button', { name: '取消微信事务', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '事务已取消' }).waitFor();
  checks.push({ name: 'cancel-pending-authorization', result: 'passed' });
  pending = await start(); await db.pool.query("UPDATE platform_wechat_transactions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [pending.transactionId]);
  await panel.getByRole('button', { name: '查询状态', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '授权已过期' }).waitFor();
  await screenshot('wechat-expired'); checks.push({ name: 'expiry-and-restart-visible', result: 'passed' });
  pending = await start(true); await manual(pending, 'conflict'); await panel.getByRole('alert').filter({ hasText: '已绑定到另一个账户' }).waitFor();
  await screenshot('wechat-bind-conflict'); checks.push({ name: '409-conflict-safe-visible-recovery', result: 'passed' });
  pending = await start(); await manual(pending, 'networkfail'); await panel.getByRole('alert').filter({ hasText: '微信授权服务暂不可用' }).waitFor();
  await panel.getByRole('button', { name: '查询状态', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '上游结果未知' }).waitFor();
  await screenshot('wechat-unknown'); checks.push({ name: 'unknown-remote-result-visible-no-replay', result: 'passed' });
  gate = new Promise(resolve => { release = resolve; }); entered = new Promise(resolve => { enter = resolve; });
  pending = await start(); await manual(pending, 'delayed'); await entered;
  // Leave the foreground exchange outstanding beyond the poll interval. A poll
  // must never change its sequence or discard the accepted session response.
  await new Promise(resolve => setTimeout(resolve, 3300)); release();
  await panel.getByRole('status').filter({ hasText: '登录成功' }).waitFor();
  checks.push({ name: 'slow-foreground-callback-not-invalidated-by-polling', result: 'passed' });
  gate = new Promise(resolve => { release = resolve; }); entered = new Promise(resolve => { enter = resolve; });
  pending = await start(); await manual(pending, 'delayed-cancel'); await entered;
  await panel.getByRole('button', { name: '取消等待', exact: true }).click(); release();
  await page.waitForFunction(async id => {
    const response = await fetch('/api/v1/auth/wechat/transactions/' + id);
    return (await response.json()).status === 'consumed';
  }, pending.transactionId, { polling: 200 });
  assert.match(await panel.getByRole('status').textContent(), /已取消等待/);
  assert.equal(await panel.locator('dd').count(), 0);
  await screenshot('wechat-cancelled-wait'); checks.push({ name: 'cancel-wait-discards-late-session-while-durable-result-remains-queryable', result: 'passed' });
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  const port = new URL(address).port; await api.close(); api = createServer(db.url); await api.listen({ host: '127.0.0.1', port: Number(port) });
  await page.reload(); await panel.getByRole('button', { name: '发起微信授权（登录/注册）', exact: true }).click();
  await panel.getByRole('alert').filter({ hasText: '微信授权服务暂不可用' }).waitFor(); await screenshot('wechat-unconfigured');
  checks.push({ name: 'missing-application-config-visible-retry', result: 'passed' });
  assert.deepEqual(errors, []);
  await writeFile(resolve(evidence, 'wechat-ui.json'), JSON.stringify({ result: 'passed', browser: await browser.version(), checks, pageErrors: errors, realWechatAuthorization: 'not_run', externalTransport: 'protocol_double' }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: resolve(evidence, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(resolve(evidence, 'failure-state.json'), JSON.stringify({ error: String(error), network, pageErrors: errors, exchanges, pageClosed: page?.isClosed(), pageUrl: page ? new URL(page.url()).origin + new URL(page.url()).pathname : null, body: page && !page.isClosed() ? (await page.locator('body').innerText().catch(() => 'unavailable')).slice(0,10000) : 'closed', panel: page ? await page.locator('section[aria-labelledby="wechat-title"]').innerText().catch(() => 'unavailable') : 'unavailable' }, null, 2));
  throw error;
} finally { release?.(); await browser?.close(); await portal?.httpServer.close(); await api?.close(); await db.close(); }
console.log(`WeChat browser UI: ${checks.length} passed; real WeChat authorization: not_run`);
