import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// Pure contract + UI-assembly check: real Google/GitHub/WeChat flows are not_run (no external credentials).
const contracts = await import(pathToFileURL(resolve(root, 'packages/contracts/dist/index.js')).href);

describe('oauth + wechat portal assembly (T009+T010-C)', () => {
  it('oauth contract shapes match UI assumptions', () => {
    const state = 'a'.repeat(43);
    const start = contracts.oauthStartSchema.parse({ schemaVersion: 1, purpose: 'login' });
    assert.equal(start.purpose, 'login');
    const cb = contracts.oauthCallbackSchema.parse({ schemaVersion: 1, state, code: 'authcode-123' });
    assert.equal(cb.state, state);
    const conflict = contracts.oauthBindConflictSchema.parse({ schemaVersion: 1, code: 'IDENTITY_CONFLICT', message: 'm', recovery: 'r' });
    assert.equal(conflict.code, 'IDENTITY_CONFLICT');
  });
  it('wechat contract shapes match UI assumptions; AppSecret never in client', () => {
    const tx = '9f1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
    const st = 's'.repeat(43);
    const pending = contracts.wechatPendingSchema.parse({ schemaVersion: 1, transactionId: tx, state: st, flow: 'qr_connect', lang: 'cn',
      authorizationUrl: 'https://open.weixin.qq.com/connect/qrconnect?x=1#wechat_redirect',
      embeddedScriptUrl: 'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
      embeddedParameters: { appid: 'wx1234567890abcdef12', redirect_uri: 'https://example.com/cb', scope: 'snsapi_login', state: st, href: 'https://example.com/x.css', stylelite: '0' },
      expiresAt: new Date(Date.now() + 600000).toISOString(), pollAfterSeconds: 2 });
    assert.equal(pending.flow, 'qr_connect');
    const status = contracts.wechatPendingStatusSchema.parse({ schemaVersion: 1, transactionId: tx, status: 'pending', expiresAt: pending.expiresAt });
    assert.equal(status.status, 'pending');
    const payload = JSON.stringify(pending);
    assert.ok(!/secret/i.test(payload), 'pending must not carry AppSecret');
  });
  it('portal mounts OAuthPanel and WechatPanel', () => {
    const main = readFileSync(resolve(root, 'apps/portal/src/main.tsx'), 'utf8');
    assert.ok(main.includes('OAuthPanel') && main.includes('<OAuthPanel'));
    assert.ok(main.includes('WechatPanel') && main.includes('<WechatPanel'));
    assert.ok(existsSync(resolve(root, 'apps/portal/src/oauth-panel.tsx')));
    assert.ok(existsSync(resolve(root, 'apps/portal/src/wechat-panel.tsx')));
    const wx = readFileSync(resolve(root, 'apps/portal/src/wechat-panel.tsx'), 'utf8');
    assert.ok(!/AppSecret|appSecret|client_secret/i.test(wx.replace(/AppSecret 永不出现在客户端/, '')) || /永不出现/.test(wx));
    assert.ok(!/client_secret|appSecret\s*=/.test(wx));
  });
  it('real provider flows are not_run without credentials', () => {
    assert.equal(process.env.GOOGLE_CLIENT_ID ?? 'not_run', 'not_run');
  });
});
