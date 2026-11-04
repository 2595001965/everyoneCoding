import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../../tooling/process.mjs';
import { wechatConfiguration, wechatProtocol, buildQrConnectUrl, verifiedWechatIdentity, redactWechatUrl, WechatError } from '../../apps/platform-api/dist/modules/auth/providers/wechat/client.js';
import { wechatStartSchema, wechatCallbackSchema, wechatPendingSchema, wechatPendingStatusSchema,
  wechatUnbindSchema, wechatBindingSchema } from '../../packages/contracts/dist/index.js';

const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/wechat');
const configuration = { appId: 'wx1234567890abcdef', appSecret: 'wechat-secret-never-leaks', redirectUri: 'https://app.example.test/wechat/cb', embeddedCss: 'https://app.example.test/wx.css' };
const state = 's'.repeat(43);
const transactionId = '9f1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

// 协议模拟器：按官方端点与字段作答，不访问真实微信。
function protocolDouble({ openId = 'o-protocol', unionId = 'u-protocol', nickname = '微信测试用户', errcode = 0 } = {}) {
  const seen = [];
  const fetchJson = async url => {
    const parsed = new URL(url); seen.push(parsed.pathname + '?' + parsed.searchParams.toString());
    const body = parsed.pathname === '/sns/oauth2/access_token'
      ? errcode !== 0 ? { errcode, errmsg: 'invalid code' }
        : { access_token: 'protocol-access', expires_in: 7200, refresh_token: 'protocol-refresh', openid: openId, scope: 'snsapi_login', unionid: unionId }
      : errcode !== 0 ? { errcode, errmsg: 'invalid token' }
        : { openid: openId, nickname, unionid: unionId };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { seen, fetchJson };
}

test('T010-A wechat protocol: official endpoints/scope, secret stays server-side, unionid preferred over openid', async () => {
  assert.equal(wechatProtocol.qrConnectBase, 'https://open.weixin.qq.com/connect/qrconnect');
  assert.equal(wechatProtocol.accessTokenBase, 'https://api.weixin.qq.com/sns/oauth2/access_token');
  assert.equal(wechatProtocol.userInfoBase, 'https://api.weixin.qq.com/sns/userinfo');
  assert.equal(wechatProtocol.scope, 'snsapi_login');
  assert.equal(wechatProtocol.grantAuthorizationCode, 'authorization_code');
  assert.equal(wechatProtocol.codeLifetimeSeconds, 600);

  // Windows 客户端扫码/网页授权入口：官方 qrconnect 参数与 #wechat_redirect 片段。
  const url = buildQrConnectUrl(configuration, state, 'cn');
  assert.ok(url.startsWith('https://open.weixin.qq.com/connect/qrconnect?'));
  const parsed = new URL(url.replace(/#.*$/, ''));
  assert.equal(parsed.searchParams.get('appid'), configuration.appId);
  assert.equal(parsed.searchParams.get('redirect_uri'), configuration.redirectUri);
  assert.equal(parsed.searchParams.get('response_type'), 'code');
  assert.equal(parsed.searchParams.get('scope'), 'snsapi_login');
  assert.equal(parsed.searchParams.get('state'), state);
  assert.ok(url.endsWith('#wechat_redirect'));
  // 授权 URL 面向浏览器，不含 AppSecret。
  assert.ok(!url.includes(configuration.appSecret));

  const { seen, fetchJson } = protocolDouble();
  const identity = await verifiedWechatIdentity('protocol-code', configuration, fetchJson);
  assert.equal(identity.openId, 'o-protocol');
  assert.equal(identity.unionId, 'u-protocol');
  assert.equal(identity.nickname, '微信测试用户');
  // AppSecret 只出现在发往官方端点的服务端请求里，不在返回值中。
  assert.ok(seen[0].includes('secret=' + configuration.appSecret));
  assert.ok(!JSON.stringify(identity).includes(configuration.appSecret));
  assert.deepEqual(seen.map(entry => entry.split('?')[0]), ['/sns/oauth2/access_token', '/sns/userinfo']);
  assert.ok(seen[0].includes('grant_type=authorization_code'));

  // 没有 unionid 时退回本应用 openid；nickname 永不作身份键。
  const openIdOnly = protocolDouble({ unionId: '' });
  const fallback = await verifiedWechatIdentity('protocol-code', configuration, openIdOnly.fetchJson);
  assert.equal(fallback.unionId, undefined);
  assert.equal(fallback.openId, 'o-protocol');

  await mkdir(evidence, { recursive: true });
  await writeFile(resolve(evidence, 'wechat-protocol.json'), JSON.stringify({ result: 'passed', endpoints: seen.map(entry => entry.split('?')[0]),
    qrConnect: url.replace(/state=[^&]+/, 'state=[redacted]'), scope: wechatProtocol.scope, codeLifetimeSeconds: wechatProtocol.codeLifetimeSeconds,
    unionidPreferred: Boolean(identity.unionId), openidFallback: fallback.openId, secretInAuthorizationUrl: false, secretInIdentity: false,
    realAuthorization: 'not_run' }, null, 2) + '\n');
});

test('T010-A wechat errors and redaction: errcode mapping, upstream faults and log-safe URLs', async () => {
  for (const [errcode, expected] of [[40029, 'INVALID_PROOF'], [40001, 'MISCONFIGURED'], [40014, 'MISCONFIGURED'], [42001, 'EXPIRED'], [45011, 'EXPIRED'], [45009, 'UPSTREAM']]) {
    const double = protocolDouble({ errcode });
    await assert.rejects(verifiedWechatIdentity('protocol-code', configuration, double.fetchJson), error => error instanceof WechatError && error.code === expected, 'errcode ' + errcode);
  }
  await assert.rejects(verifiedWechatIdentity('c', configuration, async () => { throw new Error('socket'); }), { code: 'UPSTREAM' });
  await assert.rejects(verifiedWechatIdentity('c', configuration, async () => new Response('nope', { status: 500 })), { code: 'UPSTREAM' });

  // token 端点返回了别的 scope 时不得当成 snsapi_login 接受。
  const wrongScope = async () => new Response(JSON.stringify({ access_token: 'a', expires_in: 1, refresh_token: 'r', openid: 'o', scope: 'snsapi_base' }), { status: 200 });
  await assert.rejects(verifiedWechatIdentity('c', configuration, wrongScope), { code: 'UPSTREAM' });

  // userinfo 的 openid 必须与令牌端点一致，否则身份不可信。
  const swapped = protocolDouble();
  const mismatched = async () => new Response(JSON.stringify({ openid: 'o-other', nickname: '冒名' }), { status: 200 });
  await assert.rejects(verifiedWechatIdentity('c', configuration, async url => new URL(url).pathname === '/sns/oauth2/access_token' ? swapped.fetchJson(url) : mismatched(url)), { code: 'UPSTREAM' });

  const redacted = redactWechatUrl('https://api.weixin.qq.com/sns/oauth2/access_token?appid=A&secret=' + configuration.appSecret + '&code=abc&grant_type=authorization_code');
  assert.ok(redacted.includes('[redacted]'));
  assert.ok(!redacted.includes(configuration.appSecret));
  assert.ok(!redacted.includes('abc'));
  assert.ok(!redacted.includes('%5B'), 'redaction marker stays readable in logs');
  assert.equal(redactWechatUrl('malformed secret=do-not-log'), '[invalid WeChat URL]');
  assert.ok(!redactWechatUrl('https://x.test/?state=' + state).includes(state));
});

test('T010 upstream JSON and identity mismatches fail closed', async () => {
  await assert.rejects(verifiedWechatIdentity('c', configuration, async () => new Response('{broken')), { code: 'UPSTREAM' });
  const remote = protocolDouble();
  await assert.rejects(verifiedWechatIdentity('c', configuration, async url => new URL(url).pathname.endsWith('access_token')
    ? remote.fetchJson(url) : Response.json({ openid: 'o-protocol', nickname: 'test', unionid: 'different-union' })), { code: 'UPSTREAM' });
});

test('T010-A wechat configuration: all four inputs travel together or the feature is unavailable', () => {
  assert.equal(wechatConfiguration({}), undefined);
  assert.throws(() => wechatConfiguration({ WECHAT_EMBEDDED_HREF: 'https://x.test/x.css' }), /must all be set together/);
  assert.throws(() => wechatConfiguration({ WECHAT_APP_ID: 'wx1234567890abcdef' }), /must all be set together/);
  const ready = wechatConfiguration({ WECHAT_APP_ID: 'wx1234567890abcdef', WECHAT_APP_SECRET: 's', WECHAT_REDIRECT_URI: 'https://x.test/cb', WECHAT_EMBEDDED_HREF: 'https://x.test/wx.css' });
  assert.equal(ready.appId, 'wx1234567890abcdef');
  assert.throws(() => wechatConfiguration({ WECHAT_APP_ID: ready.appId, WECHAT_APP_SECRET: 's', WECHAT_REDIRECT_URI: 'http://x.test/cb', WECHAT_EMBEDDED_HREF: 'https://x.test/x.css' }));
  // 空值等价于未配置，不会伪造登录。
  assert.equal(wechatConfiguration({ WECHAT_APP_ID: '   ', WECHAT_APP_SECRET: ' ', WECHAT_REDIRECT_URI: '' }), undefined);
});

test('T010-A wechat contracts: strict shapes shared by service, HTTP and portal', () => {
  const started = wechatStartSchema.parse({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' });
  assert.equal(started.bindToSession, undefined);
  assert.throws(() => wechatStartSchema.parse({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn', bindToSession: { schemaVersion: 1, accessToken: 'short' } }));
  assert.throws(() => wechatStartSchema.parse({ schemaVersion: 1, flow: 'wechat_only', lang: 'cn' }));

  const pending = wechatPendingSchema.parse({ schemaVersion: 1, transactionId, state, flow: 'embedded', lang: 'en',
    authorizationUrl: 'https://open.weixin.qq.com/connect/qrconnect?appid=wx1234567890abcdef#wechat_redirect',
    embeddedScriptUrl: 'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
    embeddedParameters: { appid: 'wx1234567890abcdef', redirect_uri: 'https://x.test/cb', scope: 'snsapi_login', state, href: 'https://x.test/wx.css', stylelite: '1' },
    expiresAt: new Date(Date.now() + 600000).toISOString(), pollAfterSeconds: 3 });
  assert.ok(!JSON.stringify(pending).toLowerCase().includes('secret'));
  assert.throws(() => wechatPendingSchema.parse({ ...pending, embeddedParameters: { ...pending.embeddedParameters, scope: 'snsapi_base' } }));

  wechatCallbackSchema.parse({ schemaVersion: 1, transactionId, code: 'abc', state });
  assert.throws(() => wechatCallbackSchema.parse({ schemaVersion: 1, transactionId, code: 'abc', state: 'short' }));

  for (const value of ['pending', 'exchanging', 'expired', 'cancelled', 'consumed', 'failed', 'unknown', 'conflict']) wechatPendingStatusSchema.parse({ schemaVersion: 1, transactionId, status: value, expiresAt: new Date().toISOString() });
  assert.throws(() => wechatPendingStatusSchema.parse({ schemaVersion: 1, transactionId, status: 'confirmed', expiresAt: new Date().toISOString() }));

  wechatUnbindSchema.parse({ schemaVersion: 1, provider: 'wechat' });
  assert.throws(() => wechatUnbindSchema.parse({ schemaVersion: 1, provider: 'google' }));
  const bindings = wechatBindingSchema.parse({ schemaVersion: 1, bindings: [{ provider: 'wechat', subject: 'o-protocol', boundAt: new Date().toISOString(), isCurrentUser: true }], canUnbind: false });
  assert.equal(bindings.canUnbind, false);
});

// 失败处理：平台未接数据库时微信入口安全降级，不伪造登录、不回显凭据。
test('T010-A wechat HTTP surface: unavailable without a database and never echoes credentials', async () => {
  const { createServer } = await import('../../apps/platform-api/dist/server.js');
  const server = createServer();
  try {
    for (const payload of [{}, { schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }]) {
      const reply = await server.inject({ method: 'POST', url: '/v1/auth/wechat/start', payload });
      assert.equal(reply.statusCode, 503);
      const body = reply.json();
      assert.equal(body.code, 'UNAVAILABLE');
      assert.match(body.message, /[\u4e00-\u9fff]/);
      assert.match(body.recovery, /[\u4e00-\u9fff]/);
      assert.ok(!/secret|access_token/i.test(JSON.stringify(body)));
    }
    const anonymous = await server.inject({ method: 'GET', url: '/v1/account/wechat/bindings' });
    assert.equal(anonymous.statusCode, 503);
    const live = await server.inject({ method: 'GET', url: '/health/live' });
    assert.equal(live.statusCode, 200);
  } finally { await server.close(); }
});
