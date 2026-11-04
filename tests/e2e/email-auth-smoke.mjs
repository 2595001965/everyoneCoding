import assert from 'node:assert/strict';
import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail } from '../../apps/platform-api/dist/auth/migration.js';
import { localMailSender } from '../../apps/platform-api/dist/auth/mail.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { createInbox } from '../../tooling/local-mail-inbox.mjs';
import { request as httpRequest } from 'node:http';

const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/current/email-ui'); await mkdir(evidence, { recursive: true });
const db = await startTestDatabase(); const inboxDirectory = join(db.directory, 'private-email-ui'); let portalAddress; let api; let browser; let portal; let page; let inbox; const checks = [];
const password = 'portal actual test password'; const newPassword = 'portal changed test password';
const configuration = { encryptionKey: randomBytes(32), sender: { send: mail => localMailSender(inboxDirectory, portalAddress).send(mail) } };
let hold = false; let heldPath = '/v1/auth/email/login'; let release; let gate; let entered; let observe;
const startApi = async port => {
  api = createServer(db.url, configuration);
  api.addHook('onRequest', async request => { if (hold && request.url === heldPath && heldPath !== '/v1/session/refresh') { observe(); await gate; } });
  // Hold the refresh response only after rotation committed. Holding onRequest
  // allowed browser cancellation to prevent the mutation, testing a different
  // outcome from the intended lost-reply/committed-rotation scenario.
  api.addHook('onSend', async (request, _reply, payload) => { if (hold && request.url === heldPath && heldPath === '/v1/session/refresh') { observe(); await gate; } return payload; });
  return api.listen({ host: '127.0.0.1', port });
};
async function waitMail(email, purpose) {
  const until = Date.now() + 10000;
  while (Date.now() < until) {
    const files = await readdir(inboxDirectory).catch(() => []);
    const mails = await Promise.all(files.map(file => readFile(join(inboxDirectory, file), 'utf8').then(JSON.parse)));
    if (mails.some(mail => mail.to === email && mail.text.includes('#email-' + purpose + '='))) return;
    await new Promise(accept => setTimeout(accept, 100));
  }
  throw new Error('Actual local sender did not deliver within test deadline');
}
async function openMail(email, purpose, inboxAddress) {
  await waitMail(email, purpose); await page.goto(inboxAddress);
  await page.locator('article').filter({ hasText: email }).filter({ hasText: purpose === 'verify' ? '邮箱验证' : '密码恢复' }).first().getByRole('link', { name: '打开邮件链接' }).click();
  await page.getByLabel('新密码', { exact: true }).waitFor(); assert.equal(new URL(page.url()).hash, '');
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
}
try {
  await migrateAccounts(db.pool); await migrateEmail(db.pool); const address = await startApi(0);
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: address, rewrite: path => path.replace(/^\/api/, '') } } } });
  portalAddress = portal.resolvedUrls.local[0].replace('localhost', '127.0.0.1');
  inbox = createInbox(inboxDirectory); await new Promise(accept => inbox.listen(0, '127.0.0.1', accept)); const inboxAddress = `http://127.0.0.1:${inbox.address().port}/`;
  browser = await chromium.launch({ channel: 'msedge', headless: true }); page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  await page.goto(portalAddress); const panel = page.getByRole('region', { name: '邮箱账户', exact: true });
  await page.getByRole('button', { name: '邮箱注册', exact: true }).click(); await page.getByLabel('邮箱地址', { exact: true }).fill('portal@example.com'); await page.getByLabel('显示名称', { exact: true }).fill('邮箱验收用户');
  await page.getByRole('button', { name: '发送注册邮件', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '如果该邮箱符合条件' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '发送注册邮件', exact: true }).isDisabled(), true);
  await panel.screenshot({ path: join(evidence, 'email-register-pending.png') }); checks.push({ name: 'actual-register-request-and-visible-resend-cooldown', result: 'passed' });
  await openMail('portal@example.com', 'verify', inboxAddress); await page.getByLabel('新密码', { exact: true }).fill(password); await page.getByRole('button', { name: '验证并启用账户' }).click();
  await panel.getByRole('status').filter({ hasText: '邮箱已验证' }).waitFor(); await page.getByRole('definition').filter({ hasText: '邮箱验收用户' }).waitFor();
  await page.getByRole('button', { name: '查看邮箱账户' }).click(); await panel.getByRole('status').filter({ hasText: '账户已读取' }).waitFor();
  await panel.screenshot({ path: join(evidence, 'email-active.png') }); checks.push({ name: 'local-inbox-link-real-http-verify-active-user-fragment-removed', result: 'passed' });
  await page.getByRole('button', { name: '刷新邮箱登录态' }).click(); await panel.getByRole('status').filter({ hasText: '登录态已刷新' }).waitFor();
  await page.getByRole('button', { name: '退出邮箱账户' }).click(); await panel.getByRole('status').filter({ hasText: '已退出邮箱账户' }).waitFor();
  await page.getByRole('button', { name: '恢复密码', exact: true }).click(); await page.getByLabel('邮箱地址', { exact: true }).fill('portal@example.com');
  await db.pool.query('DELETE FROM platform_rate_limits'); await page.reload(); await page.getByRole('button', { name: '恢复密码', exact: true }).click(); await page.getByLabel('邮箱地址', { exact: true }).fill('portal@example.com');
  await page.getByRole('button', { name: '发送恢复邮件' }).click(); await panel.getByRole('status').filter({ hasText: '如果该邮箱符合条件' }).waitFor();
  await openMail('portal@example.com', 'reset', inboxAddress); await page.getByLabel('新密码', { exact: true }).fill(newPassword); await page.getByRole('button', { name: '更新密码' }).click();
  await panel.getByRole('status').filter({ hasText: '密码已更新' }).waitFor(); await page.getByLabel('邮箱地址', { exact: true }).fill('portal@example.com'); await page.getByLabel('密码', { exact: true }).fill(newPassword);
  await page.getByRole('button', { name: '登录', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '邮箱登录成功' }).waitFor();
  await panel.screenshot({ path: join(evidence, 'email-recovered.png') }); checks.push({ name: 'recover-local-delivery-reset-new-password-login-refresh-logout', result: 'passed' });
  gate = new Promise(accept => { release = accept; }); entered = new Promise(accept => { observe = accept; }); hold = true; heldPath = '/v1/session/refresh';
  const beforeRefresh = Number((await db.pool.query('SELECT count(*) FROM platform_refresh_history')).rows[0].count);
  await page.getByRole('button', { name: '刷新邮箱登录态' }).click(); await entered; await page.getByRole('button', { name: '取消邮箱等待' }).click(); hold = false; release();
  await panel.getByRole('status').filter({ hasText: '已取消等待' }).waitFor();
  const refreshUntil = Date.now() + 5000;
  while (Number((await db.pool.query('SELECT count(*) FROM platform_refresh_history')).rows[0].count) === beforeRefresh && Date.now() < refreshUntil) await page.waitForTimeout(50);
  assert.equal(Number((await db.pool.query('SELECT count(*) FROM platform_refresh_history')).rows[0].count), beforeRefresh + 1);
  assert.equal(await page.getByRole('button', { name: '刷新邮箱登录态' }).count(), 0); assert.equal(await page.getByRole('button', { name: '退出邮箱账户' }).count(), 0);
  await panel.screenshot({ path: join(evidence, 'email-refresh-unknown.png') });
  await page.getByLabel('邮箱地址', { exact: true }).fill('portal@example.com'); await page.getByLabel('密码', { exact: true }).fill(newPassword);
  await page.getByRole('button', { name: '登录', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '邮箱登录成功' }).waitFor();
  checks.push({ name: 'unknown-refresh-commits-server-rotation-drops-old-ui-tokens-relogin', result: 'passed' });
  await page.getByRole('button', { name: '退出邮箱账户' }).click(); await panel.getByRole('status').filter({ hasText: '已退出邮箱账户' }).waitFor();
  await page.getByRole('button', { name: '邮箱注册', exact: true }).click(); await page.getByLabel('邮箱地址', { exact: true }).fill('expired-ui@example.com'); await page.getByLabel('显示名称', { exact: true }).fill('过期验收');
  await page.getByRole('button', { name: '发送注册邮件' }).click(); await waitMail('expired-ui@example.com', 'verify');
  await db.pool.query("UPDATE platform_email_intents SET expires_at=clock_timestamp()-interval '1 second' WHERE email='expired-ui@example.com'");
  await openMail('expired-ui@example.com', 'verify', inboxAddress); await page.getByLabel('新密码', { exact: true }).fill(password); await page.getByRole('button', { name: '验证并启用账户' }).click();
  await panel.getByRole('alert').filter({ hasText: '已过期' }).waitFor(); await panel.screenshot({ path: join(evidence, 'email-expired.png') });
  await page.getByText('没有收到验证邮件', { exact: true }).click(); await page.getByLabel('重发邮箱', { exact: true }).fill('expired-ui@example.com');
  // Registration, inbox navigation and proof verification may straddle the
  // database's natural minute boundary. Saturate this disposable fixture's
  // current and next windows, then assert the real HTTP rejection and UI.
  const limitedKey = createHash('sha256').update('expired-ui@example.com:email-mail').digest('hex');
  const windows = await db.pool.query(`WITH current_window AS MATERIALIZED (
    SELECT floor(extract(epoch FROM clock_timestamp())/60)::bigint AS bucket
  ) INSERT INTO platform_rate_limits(key_hash,bucket,requests)
    SELECT $1,current_window.bucket+n,1 FROM current_window CROSS JOIN generate_series(0,1) AS upcoming(n)
    ON CONFLICT(key_hash,bucket) DO UPDATE SET requests=EXCLUDED.requests RETURNING bucket,requests`, [limitedKey]);
  const rejectedMail = page.waitForResponse(response => response.url().endsWith('/v1/auth/email/resend') && response.request().method() === 'POST');
  await page.getByRole('button', { name: '重发验证邮件' }).click();
  assert.equal((await rejectedMail).status(), 429);
  await panel.getByRole('alert').filter({ hasText: '请求过于频繁' }).waitFor(); await panel.screenshot({ path: join(evidence, 'email-rate-limit.png') });
  await writeFile(join(evidence, 'rate-limit-windows.json'), JSON.stringify({ clock: 'actual PostgreSQL clock_timestamp; no clock override', preparedSaturatedWindows: windows.rows, actualHTTPStatus: 429 }, null, 2));
  await db.pool.query('DELETE FROM platform_rate_limits'); await page.reload(); await page.getByText('没有收到验证邮件', { exact: true }).click(); await page.getByLabel('重发邮箱', { exact: true }).fill('expired-ui@example.com'); await page.getByRole('button', { name: '重发验证邮件' }).click();
  await panel.getByRole('status').filter({ hasText: '如果该邮箱符合条件' }).waitFor();
  checks.push({ name: 'expired-proof-visible-recovery-real-server-rate-limit-and-explicit-resend', result: 'passed' });
  // A real held HTTP operation tests cancellation without fabricating a success response.
  await page.reload(); await page.getByLabel('邮箱地址', { exact: true }).fill('portal@example.com'); await page.getByLabel('密码', { exact: true }).fill(newPassword);
  gate = new Promise(accept => { release = accept; }); entered = new Promise(accept => { observe = accept; }); hold = true; heldPath = '/v1/auth/email/login';
  await page.getByRole('button', { name: '登录', exact: true }).click(); await entered; await page.getByRole('button', { name: '取消邮箱等待' }).click(); hold = false; release();
  await panel.getByRole('status').filter({ hasText: '已取消等待' }).waitFor(); await page.waitForTimeout(400);
  assert.equal(await page.getByRole('button', { name: '退出邮箱账户' }).count(), 0); assert.equal(await page.getByLabel('密码', { exact: true }).inputValue(), '');
  await panel.screenshot({ path: join(evidence, 'email-cancelled.png') }); checks.push({ name: 'cancel-real-request-no-late-session-commit', result: 'passed' });
  await api.close(); await page.getByLabel('密码', { exact: true }).fill(newPassword); await page.getByRole('button', { name: '登录', exact: true }).click();
  await panel.getByRole('alert').waitFor(); await panel.screenshot({ path: join(evidence, 'email-disconnected.png') });
  await startApi(Number(new URL(address).port)); await page.getByRole('button', { name: '登录', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '邮箱登录成功' }).waitFor();
  await page.reload(); assert.equal(await page.getByRole('button', { name: '退出邮箱账户' }).count(), 0); assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  checks.push({ name: 'actual-api-disconnection-restart-explicit-retry-memory-only-session', result: 'passed' });
  // fetch normalizes Host; use a native HTTP request to actually send the
  // alternate Host header for the inbox boundary assertion.
  const refused = await new Promise((accept, reject) => {
    const request = httpRequest(inboxAddress, { headers: { host: 'evil.example' } }, response => { response.resume(); response.once('end', () => accept(response.statusCode)); }); request.once('error', reject); request.end();
  }); assert.equal(refused, 403);
  checks.push({ name: 'private-inbox-host-boundary', result: 'passed' });
  console.log('T008 native PostgreSQL, local inbox, Fastify HTTP and Edge: 8 UI checks passed.');
} catch (error) { process.exitCode = 1; checks.push({ name: 'ui', result: 'failed', reason: String(error) }); await page?.getByRole('region', { name: '邮箱账户', exact: true }).screenshot({ path: join(evidence, 'email-ui-failure.png') }).catch(() => {}); console.error(error); }
finally {
  hold = false; release?.(); await browser?.close(); await api?.close();
  await new Promise(accept => inbox ? inbox.close(accept) : accept()); await new Promise(accept => portal ? portal.httpServer.close(accept) : accept()); await db.close();
  await writeFile(join(evidence, 'email-smoke.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', checks, database: db.version, nativeProcesses: db.log, sender: 'local development only; real external SMTP not_run', releaseReady: false }, null, 2) + '\n');
}
