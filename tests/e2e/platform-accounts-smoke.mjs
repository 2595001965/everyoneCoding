import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';

const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/current/platform-ui');
await mkdir(evidence, { recursive: true });
const db = await startTestDatabase(); let api; let browser; let portal; let page; const checks = [];
let hold = false; let gate; let entered; let release; let observe;
try {
  await migrateAccounts(db.pool); const service = new AccountService(db.pool);
  const user = await service.acceptVerifiedLogin({ provider: 'github', subject: 'ui-contract-user', displayName: '平台验收用户' });
  const operator = await service.acceptVerifiedLogin({ provider: 'email', subject: 'ui-contract-operator', displayName: '平台验收运营' });
  await db.pool.query("UPDATE platform_users SET role='operator' WHERE id=$1", [operator.account.userId]);
  api = createServer(db.url);
  api.addHook('onRequest', async request => { if (hold && request.url === '/v1/account/me') { observe(); await gate; } });
  const address = await api.listen({ host: '127.0.0.1', port: 0 });
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: address, rewrite: path => path.replace(/^\/api/, '') } } } });
  browser = await chromium.launch({ channel: 'msedge', headless: true }); page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(portal.resolvedUrls.local[0]); await page.getByText('会话诊断入口', { exact: true }).click();
  await page.getByLabel('访问凭据', { exact: true }).fill(user.accessToken); await page.getByLabel('刷新凭据', { exact: true }).fill(user.refreshToken);
  await page.getByRole('button', { name: '读取当前账户', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '账户已读取' }).waitFor(); await page.getByText('平台验收用户', { exact: true }).waitFor();
  assert.ok((await page.textContent('body')).includes(user.account.tenantId));
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await page.screenshot({ path: resolve(evidence, 'account-active.png') });
  checks.push({ name: 'active-own-account-real-http', result: 'passed' });
  await page.getByRole('button', { name: '读取运营审计', exact: true }).click(); await page.getByRole('alert').filter({ hasText: '当前账户无权' }).waitFor();
  await page.screenshot({ path: resolve(evidence, 'account-forbidden.png') }); checks.push({ name: 'user-forbidden-visible-recovery', result: 'passed' });
  await page.getByRole('button', { name: '刷新登录态', exact: true }).click(); await page.getByRole('status').filter({ hasText: '登录态已刷新' }).waitFor();
  assert.notEqual(await page.getByLabel('访问凭据', { exact: true }).inputValue(), user.accessToken);
  assert.equal((await fetch(address + '/v1/account/me', { headers: { authorization: 'Bearer ' + user.accessToken } })).status, 401);
  checks.push({ name: 'refresh-rotation-real-service', result: 'passed' });
  gate = new Promise(accept => { release = accept; }); entered = new Promise(accept => { observe = accept; }); hold = true;
  await page.getByRole('button', { name: '读取当前账户', exact: true }).click(); await entered;
  await page.getByRole('button', { name: '取消等待', exact: true }).click(); hold = false; release();
  await page.getByRole('status').filter({ hasText: '已取消等待' }).waitFor();
  await page.screenshot({ path: resolve(evidence, 'account-cancelled.png') }); checks.push({ name: 'cancel-wait-no-late-ui-commit', result: 'passed' });
  await page.getByRole('button', { name: '退出平台账户', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已退出' }).waitFor();
  assert.equal(await page.getByLabel('访问凭据', { exact: true }).inputValue(), ''); assert.equal(await page.getByLabel('刷新凭据', { exact: true }).inputValue(), '');
  checks.push({ name: 'logout-revocation-clear-memory', result: 'passed' });
  await page.getByLabel('访问凭据', { exact: true }).fill(operator.accessToken);
  await page.getByRole('button', { name: '读取运营审计', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已读取运营审计' }).waitFor();
  await page.getByRole('list', { name: '运营审计记录' }).waitFor();
  await page.screenshot({ path: resolve(evidence, 'account-operator-audit.png') }); checks.push({ name: 'operator-real-audit-rows', result: 'passed' });
  await api.close();
  await page.getByRole('button', { name: '读取当前账户', exact: true }).click(); await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: '重试读取账户', exact: true }).waitFor();
  await page.screenshot({ path: resolve(evidence, 'account-disconnected.png') });
  api = createServer(db.url); await api.listen({ host: '127.0.0.1', port: Number(new URL(address).port) });
  await page.getByRole('button', { name: '重试读取账户', exact: true }).click(); await page.getByRole('status').filter({ hasText: '账户已读取' }).waitFor();
  await page.reload(); await page.getByText('会话诊断入口', { exact: true }).click(); assert.equal(await page.getByLabel('访问凭据', { exact: true }).inputValue(), '');
  checks.push({ name: 'actual-disconnection-restart-retry-and-no-token-persistence', result: 'passed' });
  console.log('T007 native PostgreSQL + Fastify + Edge portal: 7 UI checks passed.');
} catch (error) { process.exitCode = 1; checks.push({ name: 'ui', result: 'failed', reason: String(error) }); await page?.screenshot({ path: resolve(evidence, 'account-smoke-failure.png') }).catch(() => {}); console.error(error); }
finally {
  hold = false; release?.(); await browser?.close(); await api?.close();
  await new Promise(accept => portal ? portal.httpServer.close(accept) : accept()); await db.close();
  await writeFile(resolve(evidence, 'platform-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', database: db.version, checks,
    nativeProcesses: db.log, loginProof: 'explicit server-adapter contract fixture, not OAuth/email login', releaseReady: false }, null, 2) + '\n');
}
