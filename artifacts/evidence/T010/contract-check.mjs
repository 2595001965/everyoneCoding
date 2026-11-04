import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const contracts = await import(pathToFileURL(resolve(root, 'packages/contracts/dist/index.js')).href);
const wechat = await import(pathToFileURL(resolve(root, 'apps/platform-api/dist/modules/auth/providers/wechat/client.js')).href);

let passed = 0; const names = [];
function check(name, fn) { fn(); passed++; names.push(name); console.log('ok -', name); }

// 1. 微信契约往返：start/pending/callback/status/cancel/result/bindings/unbind.
const st = 's'.repeat(43); const tx = '9f1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
check('wechat start shapes login vs bind', () => {
  const a = contracts.wechatStartSchema.parse({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' });
  const b = contracts.wechatStartSchema.parse({ schemaVersion: 1, flow: 'embedded', lang: 'en', bindToSession: { schemaVersion: 1, accessToken: 'a'.repeat(43) } });
  assert.equal(a.flow, 'qr_connect'); assert.equal(b.bindToSession.accessToken.length, 43);
});
check('wechat pending carries qrconnect URL and no secret', () => {
  const pending = contracts.wechatPendingSchema.parse({ schemaVersion: 1, transactionId: tx, state: st, flow: 'qr_connect', lang: 'cn',
    authorizationUrl: 'https://open.weixin.qq.com/connect/qrconnect?appid=WX&redirect_uri=x&response_type=code&scope=snsapi_login&state=' + st + '#wechat_redirect',
    embeddedScriptUrl: 'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
    embeddedParameters: { appid: 'wx1234567890abcdef12', redirect_uri: 'https://example.com/cb', scope: 'snsapi_login', state: st, href: 'https://example.com/x.css', stylelite: '1' },
    expiresAt: new Date(Date.now() + 600000).toISOString(), pollAfterSeconds: 3 });
  assert.ok(pending.authorizationUrl.includes('#wechat_redirect'));
  assert.ok(!/secret/i.test(JSON.stringify(pending)));
});
check('wechat callback rejects illegal payloads', () => {
  contracts.wechatCallbackSchema.parse({ schemaVersion: 1, transactionId: tx, code: 'code-123', state: st });
  assert.throws(() => contracts.wechatCallbackSchema.parse({ schemaVersion: 1, transactionId: 'bad', code: 'code-123', state: st }));
  assert.throws(() => contracts.wechatCallbackSchema.parse({ schemaVersion: 1, transactionId: tx, code: '', state: st }));
});
check('wechat status query and result/bindings shapes', () => {
  const s = contracts.wechatPendingStatusSchema.parse({ schemaVersion: 1, transactionId: tx, status: 'consumed', expiresAt: new Date().toISOString() });
  assert.ok(['pending', 'expired', 'cancelled', 'consumed'].includes(s.status));
  assert.ok(!('wechatStatusQuerySchema' in contracts) && !('wechatCancelSchema' in contracts), 'unused wechat schemas removed');
  contracts.wechatUnbindSchema.parse({ schemaVersion: 1, provider: 'wechat' });
  assert.throws(() => contracts.wechatUnbindSchema.parse({ schemaVersion: 1, provider: 'google' }));
});

// 1b. 真实微信开放平台网站应用 AppID 为 wx + 16 位共 18 字符；下限过大会拒绝全部真实凭据。
check('wechat AppID accepts the official 18-character form and rejects junk', () => {
  const pending = payload => contracts.wechatPendingSchema.parse({ schemaVersion: 1, transactionId: tx, state: st, flow: 'embedded', lang: 'cn',
    authorizationUrl: 'https://open.weixin.qq.com/connect/qrconnect?appid=' + payload + '#wechat_redirect',
    embeddedScriptUrl: 'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
    embeddedParameters: { appid: payload, redirect_uri: 'https://x.test/cb', scope: 'snsapi_login', state: st, href: 'https://x.test/x.css', stylelite: '1' },
    expiresAt: new Date(Date.now() + 600000).toISOString(), pollAfterSeconds: 3 });
  assert.equal(pending('wx1234567890abcdef').embeddedParameters.appid, 'wx1234567890abcdef');
  assert.throws(() => pending('wx123'), /appid/);
  assert.throws(() => pending('wx1234567890abcdef!'), /appid/);
});

// 2. 微信官方协议：qrconnect 端点/scope/grant_type，无其他平台 OAuth 参数。
check('wechat official protocol endpoints and scope', () => {
  assert.ok(wechat.wechatProtocol.qrConnectBase.startsWith('https://open.weixin.qq.com/connect/qrconnect'));
  assert.equal(wechat.wechatProtocol.scope, 'snsapi_login');
  assert.equal(wechat.wechatProtocol.grantAuthorizationCode, 'authorization_code');
  assert.equal(wechat.wechatProtocol.codeLifetimeSeconds, 600);
  assert.ok(wechat.wechatProtocol.embeddedScriptUrl.startsWith('https://res.wx.qq.com/'));
  // Comments may name the Google/GitHub parameters to declare them unused; assert on code.
  const src = readFileSync(resolve(root, 'apps/platform-api/src/modules/auth/providers/wechat/client.ts'), 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  assert.ok(!/client_secret_basic|client_secret_post|code_challenge|prompt=consent|login_read|\/user\/emails|openid email profile/.test(src));
});

// 3. 构造的授权 URL 是官方 qrconnect 格式，secret 从 URL 脱敏。
check('qrconnect URL shape and redaction', () => {
  const url = wechat.buildQrConnectUrl({ appId: 'wx1234567890abcdef12', appSecret: 'server-only', redirectUri: 'https://example.com/cb', embeddedCss: 'https://example.com/x.css' }, st, 'cn');
  assert.ok(url.startsWith('https://open.weixin.qq.com/connect/qrconnect?'));
  assert.ok(url.includes('response_type=code') && url.includes('scope=snsapi_login') && url.endsWith('#wechat_redirect'));
  assert.ok(!url.includes('server-only'));
  const redacted = wechat.redactWechatUrl('https://api.weixin.qq.com/sns/oauth2/access_token?appid=A&secret=server-only&code=c&grant_type=authorization_code');
  assert.ok(!redacted.includes('server-only') && redacted.includes('[redacted]'));
});

// 4. 门户装配：WechatPanel 挂载、等待/取消/超时/刷新/失败路径、密钥不泄漏。
check('portal mounts wechat panel with wait/cancel/timeout/failure paths', () => {
  assert.ok(readFileSync(resolve(root, 'apps/portal/src/main.tsx'), 'utf8').includes('<WechatPanel'));
  assert.ok(existsSync(resolve(root, 'apps/portal/src/wechat-panel.tsx')));
  const wx = readFileSync(resolve(root, 'apps/portal/src/wechat-panel.tsx'), 'utf8');
  for (const needle of ['发起微信授权', '查询状态', '取消', '提交微信回调', '解除微信绑定', '10 分钟', '不要重复提交']) assert.ok(wx.includes(needle), needle);
  assert.ok(!/client_secret|appSecret\s*=|AppSecret\s*[:=]/.test(wx));
  assert.ok(!/WECHAT_APP_SECRET|appid\s*:\s*['"]wx/.test(wx));
});

// 5. 服务端接线：服务端持有 AppSecret、路由挂载、服务端迁移/审计、HTTP 冲突文案。
// contracts/wechat-protocol.test.mjs 的新增 HTTP 测试用真实 Fastify inject
// 覆盖低配服务的 503 中文失败（无凭据回显），此处仅断言源码现状。
check('server wiring keeps AppSecret server-side with routes and conflict recovery', () => {
  const server = readFileSync(resolve(root, 'apps/platform-api/src/server.ts'), 'utf8');
  for (const route of ['/v1/auth/wechat/start', '/v1/auth/wechat/callback', '/v1/auth/wechat/transactions/:transactionId', '/v1/account/wechat/bindings', '/v1/account/wechat/unbind']) assert.ok(server.includes(route), route);
  assert.ok(server.includes('IDENTITY_CONFLICT') && server.includes('该微信身份已绑定到另一个账户'));
  const service = readFileSync(resolve(root, 'apps/platform-api/src/modules/auth/providers/wechat/service.ts'), 'utf8');
  assert.ok(service.includes('wechatReady') && service.includes("UPDATE platform_wechat_transactions SET status='cancelled'") && service.includes('code_fingerprint') && service.includes('unionid:') && service.includes('openid:'));
  const main = readFileSync(resolve(root, 'apps/platform-api/src/main.ts'), 'utf8');
  assert.ok(main.includes('wechatConfiguration(process.env)') && main.includes('realWechatTransport'));
});

console.log(JSON.stringify({ passed, names }));
