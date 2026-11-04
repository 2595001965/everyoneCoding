import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron, chromium } from 'playwright';
import { preview } from 'vite';
import { root } from '../../tooling/process.mjs';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { providerCommand } from '../../packages/providers/dist/protocol.js';
import { startAuthFixture, testPassword } from '../fixtures/desktop-auth.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/T011/desktop-ui'); await mkdir(evidence, { recursive: true });
const userData = await mkdtemp(resolve(root, 'artifacts/runtime/T011-desktop-'));
let app, page, fixture, portal, browser; const checks = [], errors = []; let opened;
async function authTab() { await page.waitForFunction(() => [...document.querySelectorAll('[role=status]')].some(e => /工作台已读取|已重新读取工作台|窗口布局已保存/.test(e.textContent))); await page.getByRole('tab', { name: '账户设置', exact: true }).click(); await page.getByRole('heading', { name: '账户与本地身份', exact: true }).waitFor(); }
const panel = () => page.getByRole('region', { name: '账户与本地身份', exact: true });
const auth = request => page.evaluate(request => window.everyonecode.auth(request), request);
const storage = () => page.evaluate(() => window.everyonecode.storage());
async function launch(localMode = 'enabled') {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_LOCAL_MODE: localMode, EVERYONECODE_USER_DATA: userData, EVERYONECODE_PLATFORM_API_URL: fixture.address, EVERYONECODE_PORTAL_URL: portal.resolvedUrls.local[0].replace(/\/$/, '') }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 60000 }); page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
  await app.evaluate(({ shell }) => { globalThis.authOpened = []; shell.openExternal = async url => { globalThis.authOpened.push(url); }; });
  await authTab();
}
async function loginEmail(email) { await panel().getByLabel('邮箱', { exact: true }).fill(email); await panel().getByLabel('密码', { exact: true }).fill(testPassword); await panel().getByRole('button', { name: '邮箱登录', exact: true }).click(); await panel().getByRole('heading', { name: '登录成功，选择资料归属' }).waitFor(); }
async function activate() { const navigation = page.waitForEvent('domcontentloaded'); await panel().getByRole('button', { name: '使用独立账户资料', exact: true }).click(); await navigation; await page.waitForFunction(async () => (await window.everyonecode.auth({ action: 'read' })).state === 'authenticated'); await authTab(); }
async function logout() { const navigation = page.waitForEvent('domcontentloaded'); await panel().getByRole('button', { name: '退出并返回本地身份', exact: true }).click(); await navigation; await page.waitForFunction(async () => (await window.everyonecode.auth({ action: 'read' })).state === 'local'); await authTab(); }
async function start(provider, bind = false) {
  const before = await app.evaluate(() => globalThis.authOpened.length);
  const label = bind ? '绑定 ' + provider : (provider === 'wechat' ? '微信' : provider === 'google' ? 'Google' : 'GitHub') + ' 登录';
  await panel().getByRole('button', { name: label, exact: true }).click();
  for (let i = 0; i < 100; i++) { const list = await app.evaluate(() => globalThis.authOpened); if (list.length > before) { opened = list.at(-1); break; } await new Promise(r => setTimeout(r, 50)); }
  assert.ok(opened); return new URLSearchParams(new URL(opened).hash.slice(1));
}
async function browserReturn(code) {
  // Browser navigation to external providers is simulated at their HTTP boundary.
  // The real portal page, browser storage, form POST, owned loopback and API run.
  const browserPage = await browser.newPage();
  await browserPage.route(/https:\/\/(accounts\.google\.com|github\.com|open\.weixin\.qq\.com)\//, async route => {
    const url = new URL(route.request().url()), target = new URL(url.searchParams.get('redirect_uri')); target.searchParams.set('state', url.searchParams.get('state')); target.searchParams.set('code', code);
    await route.fulfill({ status: 302, headers: { location: target.href } });
  });
  const browserErrors = []; browserPage.on('console', m => { if(m.type()==='error') browserErrors.push(m.text().replace(/state=[^& ]+/g,'state=[redacted]')); });
  try { await browserPage.goto(opened); await browserPage.getByText('已返回 EveryoneCode，请回到客户端查看结果。', { exact: true }).waitFor({timeout: 15000}); } catch(error) { await browserPage.screenshot({ path: resolve(evidence, 'browser-return-failure.png') }); await writeFile(resolve(evidence,'browser-return-failure.json'), JSON.stringify({origin: new URL(browserPage.url()).origin, text: await browserPage.locator('body').innerText(), browserErrors},null,2)); throw error; }
  await browserPage.close(); await page.waitForFunction(async () => (await window.everyonecode.auth({ action: 'read' })).state !== 'pending');
}
try {
  portal = await preview({ root: resolve(root, 'apps/portal'), configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  fixture = await startAuthFixture(portal.resolvedUrls.local[0].replace(/\/$/, ''));
  browser = await chromium.launch({ channel: 'msedge', headless: true }); await launch();
  const initial = await storage(), localId = initial.scope.identityId;
  await page.evaluate(c => window.everyonecode.storage(c), storageCommand(initial.scope, { action: 'create-project', name: '离线保留项目' }));
  let local = await storage(); const projectId = local.scope.projectId;
  await page.evaluate(c => window.everyonecode.providers(c), providerCommand(local.scope, { action: 'save-provider', expectedVersion: 0, name: '离线自定义渠道', source: 'direct', endpointTypes: ['openai-chat'], settings: { schemaVersion: 1, baseUrl: 'https://custom.example.test/v1', authentication: 'none', timeoutMs: 5000, retries: 0, parameters: {} } }));
  // Delay an actual old-identity storage reply across activation. Its eventual
  // delivery must not replace the new window identity or disclose old data.
  await app.evaluate((_electron, oldIdentity) => {
    const { Worker } = process.getBuiltinModule('node:worker_threads');
    globalThis.authReplyRestore = Worker.prototype.emit;
    Worker.prototype.emit = function(event, ...args) {
      const message = args[0], scope = message?.value?.scope ?? message?.value?.value?.scope;
      if (event === 'message' && scope?.identityId === oldIdentity && !globalThis.authHeldReply) {
        globalThis.authHeldReply = () => globalThis.authReplyRestore.call(this, event, ...args); return true;
      }
      return globalThis.authReplyRestore.call(this, event, ...args);
    };
  }, localId);
  await page.evaluate(() => { void window.everyonecode.storage().catch(() => {}); });
  for (let i=0;i<100&&!await app.evaluate(()=>Boolean(globalThis.authHeldReply));i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(await app.evaluate(()=>Boolean(globalThis.authHeldReply)),true);
  await loginEmail('desktop@example.test'); await activate(); const accountA = await storage(); assert.notEqual(accountA.scope.identityId, localId); assert.equal(accountA.projects.length, 0);
  await app.evaluate(() => { const { Worker } = process.getBuiltinModule('node:worker_threads'); Worker.prototype.emit = globalThis.authReplyRestore; globalThis.authHeldReply(); });
  assert.equal((await storage()).scope.identityId, accountA.scope.identityId);
  checks.push({ name: 'late-real-storage-reply-cannot-restore-old-identity-after-account-activation', result: 'passed' });
  await panel().getByRole('button', { name: '读取登录方式', exact: true }).click(); await panel().getByRole('button', { name: '解绑 email', exact: true }).waitFor(); assert.equal(await panel().getByRole('button', { name: '解绑 email', exact: true }).isDisabled(), true);
  await panel().screenshot({ path: resolve(evidence, 'email-account-and-last-method.png') });
  const protectedId = accountA.scope.identityId; await logout();
  const denied = await page.evaluate(c => window.everyonecode.storage(c), storageCommand((await storage()).scope, { action: 'select-scope', scope: { identityId: protectedId, projectId: null } })); assert.ok(denied.storageError);
  checks.push({ name: 'email-login-native-safe-storage-and-protected-logout', result: 'passed' });
  await loginEmail('other@example.test'); await activate(); assert.notEqual((await storage()).scope.identityId, protectedId); assert.equal((await auth({ action: 'read' })).account.userId, fixture.second.account.userId); await logout();
  checks.push({ name: 'account-switch-data-isolation', result: 'passed' });
  await start('google'); await browserReturn('desktop-google'); await panel().getByRole('heading', { name: '登录成功，选择资料归属' }).waitFor();
  await panel().getByRole('region', { name: '迁移清单' }).scrollIntoViewIfNeeded(); await panel().getByRole('region', { name: '迁移清单' }).screenshot({ path: resolve(evidence, 'browser-return-and-migration-inventory.png') });
  let navigation = page.waitForEvent('domcontentloaded'); await panel().getByRole('button', { name: '确认清单并迁移本地身份', exact: true }).click(); await navigation;
  await page.waitForFunction(async () => (await window.everyonecode.auth({ action: 'read' })).state === 'authenticated'); await authTab(); assert.equal((await storage()).scope.identityId, localId); assert.equal((await storage()).projects[0].id, projectId);
  for (const provider of ['github', 'wechat']) { await start(provider, true); await browserReturn('desktop-bound'); await panel().getByRole('status').filter({ hasText: '已绑定' }).waitFor(); }
  await panel().getByRole('button', { name: '读取登录方式', exact: true }).click(); await panel().getByRole('button', { name: '解绑 wechat', exact: true }).waitFor();
  await panel().screenshot({ path: resolve(evidence, 'three-browser-methods-bound.png') });
  checks.push({ name: 'real-portal-form-to-loopback-google-github-wechat-protocol-boundaries-and-reviewed-migration', result: 'passed', externalAuthorization: 'not_run' });
  const vaultFiles = await readdir(resolve(userData, 'secrets/accounts')); assert.ok(vaultFiles.length > 0); assert.equal(await app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable()), true);
  for (const file of vaultFiles) assert.equal((await readFile(resolve(userData, 'secrets/accounts', file))).includes(Buffer.from('accessToken')), false);
  await app.close(); app = undefined; await launch(); assert.equal((await auth({ action: 'read' })).state, 'local');
  navigation = page.waitForEvent('domcontentloaded'); await panel().getByRole('button', { name: '刷新或恢复已保存登录', exact: true }).click(); await navigation; await page.waitForFunction(async () => (await window.everyonecode.auth({ action: 'read' })).state === 'authenticated'); await authTab(); assert.equal((await storage()).scope.identityId, localId);
  checks.push({ name: 'actual-DPAPI-encrypted-session-restart-and-explicit-refresh', result: 'passed' });
  await logout(); await start('google'); await panel().getByRole('button', { name: '取消授权或等待', exact: true }).click(); await panel().getByRole('status').filter({ hasText: '已取消' }).waitFor();
  await panel().screenshot({ path: resolve(evidence, 'cancelled-authorization.png') });
  await fixture.api.close();
  await panel().getByLabel('邮箱', { exact: true }).fill('desktop@example.test'); await panel().getByLabel('密码', { exact: true }).fill(testPassword); await panel().getByRole('button', { name: '邮箱登录', exact: true }).click(); await panel().getByRole('alert').waitFor();
  await panel().screenshot({ path: resolve(evidence, 'offline-auth-failure.png') });
  assert.equal((await auth({ action: 'read' })).state, 'local');
  await page.getByRole('tab', { name: '项目控制台', exact: true }).click();
  // The migrated project now belongs to its verified account. A new local project
  // and custom provider remain usable while the platform is offline.
  local = await storage(); await page.evaluate(c => window.everyonecode.storage(c), storageCommand(local.scope, { action: 'create-project', name: '服务离线时本地项目' }));
  local = await storage(); assert.ok(local.scope.projectId); await page.evaluate(c => window.everyonecode.providers(c), providerCommand(local.scope, { action: 'save-provider', expectedVersion: 0, name: '离线仍可配置', source: 'direct', endpointTypes: ['openai-chat'], settings: { schemaVersion: 1, baseUrl: 'https://custom.example.test/v1', authentication: 'none', timeoutMs: 5000, retries: 0, parameters: {} } }));
  const providers = await page.evaluate(c => window.everyonecode.providers(c), providerCommand(local.scope, { action: 'read' })); assert.ok(providers.ok); assert.equal(providers.value.view.providers[0].name, '离线仍可配置');
  checks.push({ name: 'cancel-and-platform-outage-local-project-provider-availability', result: 'passed' });
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  const foreign = await app.evaluate(async ({ BrowserWindow }, preload) => { const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadURL('data:text/html,foreign'); return await w.webContents.executeJavaScript("window.everyonecode.auth({action:'read'}).then(()=>false,()=>true)"); } finally { w.destroy(); } }, resolve(root, 'apps/desktop/dist/node/preload.cjs')); assert.equal(foreign, true);
  checks.push({ name: 'untrusted-window-auth-IPC-rejected', result: 'passed' });
  await app.close(); app = undefined; await launch('disabled'); const gated = await storage(); assert.equal(gated.records.length, 0); assert.equal(gated.projects.length, 0);
  await assert.rejects(page.evaluate(c => window.everyonecode.storage(c), storageCommand(gated.scope, { action: 'create-project', name: 'must be denied' }))); await panel().getByRole('button', { name: '邮箱登录', exact: true }).waitFor(); checks.push({ name: 'configurable-local-policy-keeps-login-entry-available', result: 'passed' });
  const unexpected = errors.filter(e => !/身份正在切换|登录态已过期/.test(e)); assert.deepEqual(unexpected, []);
} finally {
  await writeFile(resolve(evidence, 'desktop-auth-smoke.json'), JSON.stringify({ checks, errors, realExternalMail: 'not_run', realProviderAuthorization: 'not_run' }, null, 2));
  await app?.close(); await browser?.close(); await portal?.httpServer.close(); await fixture?.close();
}
console.log(JSON.stringify(checks));
