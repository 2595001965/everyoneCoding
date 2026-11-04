// WeChat Open Platform website application login protocol client.
// Official flow (https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login):
//   1. qrconnect?appid=APPID&redirect_uri=...&response_type=code&scope=snsapi_login&state=STATE#wechat_redirect
//   2. GET api.weixin.qq.com/sns/oauth2/access_token?appid=&secret=&code=&grant_type=authorization_code
//      -> {access_token,expires_in,refresh_token,openid,scope,unionid?}
//   3. GET api.weixin.qq.com/sns/userinfo?access_token=&openid=  (scope must be snsapi_login)
//      -> {openid,nickname,...,unionid?}
// WeChat has no PKCE, no `client_secret_basic`, no client_secret_post variants
// matching generic OAuth2 naming, and its qrconnect parameters are its own
// (`response_type=code`, `scope=snsapi_login`, `#wechat_redirect`). Nothing in
// this file is reused from Google/GitHub flows: no `scope=openid profile` /
// `email` scopes, no `prompt=consent`, no GitHub `login_read` or `/user/emails`.
//
// This client talks only to the documented WeChat endpoints above. HTTP fetch
// is injectable for local protocol simulation; real authorization still needs
// the registered WeChat website application credentials.
import { wechatAuthIdSchema, wechatOpenIdSchema, wechatUnionIdSchema } from '@everyonecode/contracts';

export const wechatProtocol = {
  qrConnectBase: 'https://open.weixin.qq.com/connect/qrconnect',
  accessTokenBase: 'https://api.weixin.qq.com/sns/oauth2/access_token',
  refreshBase: 'https://api.weixin.qq.com/sns/oauth2/refresh_token',
  userInfoBase: 'https://api.weixin.qq.com/sns/userinfo',
  embeddedScriptUrl: 'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
  scope: 'snsapi_login',
  responseType: 'code' as const,
  grantAuthorizationCode: 'authorization_code' as const,
  grantRefreshToken: 'refresh_token' as const,
  codeLifetimeSeconds: 10 * 60,
  redacted: '[redacted]' as const,
};

export interface WechatTokenResponse { accessToken: string; expiresIn: number; refreshToken: string; openId: string; scope: string; unionId?: string }
export interface WechatUserInfo { openId: string; nickname: string; unionId?: string }
export interface WechatIdentity { openId: string; unionId?: string; nickname: string }
export interface WechatConfiguration { appId: string; appSecret: string; redirectUri: string; embeddedCss: string }
export type WechatFetch = (url: string) => Promise<Response>;

/**
 * Real WeChat HTTPS transport. The AppSecret travels only here, in a server
 * request to api.weixin.qq.com; it is never echoed into a response, an audit
 * row or a log line.
 */
export const realWechatTransport: WechatFetch = async url => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' }, redirect: 'error' });
    // Keep the deadline active while consuming the body, not only its headers.
    const body = await response.text();
    if (body.length > 65536) throw new WechatError('UPSTREAM');
    return new Response(body, { status: response.status, headers: response.headers });
  }
  catch { throw new WechatError('UPSTREAM'); }
  finally { clearTimeout(timer); }
};

export class WechatError extends Error {
  constructor(readonly code: 'MISCONFIGURED' | 'UPSTREAM' | 'INVALID_PROOF' | 'EXPIRED' | 'CONFLICT') { super(code); }
}
/** Read credentials from env without logging them. Secret stays in server memory. */
export function wechatConfiguration(env: NodeJS.ProcessEnv): WechatConfiguration | undefined {
  const appId = (env.WECHAT_APP_ID || '').trim(); const appSecret = (env.WECHAT_APP_SECRET || '').trim();
  const redirectUri = (env.WECHAT_REDIRECT_URI || '').trim(); const embeddedCss = (env.WECHAT_EMBEDDED_HREF || '').trim();
  if (!appId && !appSecret && !redirectUri && !embeddedCss) return undefined;
  if (!appId || !appSecret || !redirectUri || !embeddedCss) throw new Error('WECHAT_APP_ID, WECHAT_APP_SECRET, WECHAT_REDIRECT_URI and WECHAT_EMBEDDED_HREF must all be set together');
  wechatAuthIdSchema.parse(appId);
  for (const value of [redirectUri, embeddedCss]) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('WeChat redirect and stylesheet must use HTTPS without credentials or fragments');
  }
  return { appId, appSecret, redirectUri, embeddedCss };
}
function queryWechatError(payload: Record<string, unknown>): WechatError {
  const code = typeof payload.errcode === 'number' ? payload.errcode : 0;
  /* WeChat errcodes: 40029 invalid code (replay/expired), 40001/40014 invalid
  secret/appid, 45011/42001/42002 token lifetime problems. */
  if (code === 40029) return new WechatError('INVALID_PROOF');
  if ([40001, 40013, 40014].includes(code)) return new WechatError('MISCONFIGURED');
  if ([42001, 42002, 42003, 45011].includes(code)) return new WechatError('EXPIRED');
  return new WechatError('UPSTREAM');
}
function readJson(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new WechatError('UPSTREAM');
  return payload as Record<string, unknown>;
}
async function payloadOf(response: Response): Promise<Record<string, unknown>> {
  try { return readJson(await response.json()); } catch { throw new WechatError('UPSTREAM'); }
}
function identifier(value: unknown, union = false): string {
  try { return (union ? wechatUnionIdSchema : wechatOpenIdSchema).parse(value); }
  catch { throw new WechatError('UPSTREAM'); }
}
export function buildQrConnectUrl(configuration: WechatConfiguration, state: string, lang: 'cn' | 'en'): string {
  const params = new URLSearchParams({ appid: configuration.appId, redirect_uri: configuration.redirectUri,
    response_type: wechatProtocol.responseType, scope: wechatProtocol.scope, state, lang });
  return `${wechatProtocol.qrConnectBase}?${params}#wechat_redirect`;
}
export async function exchangeCode(code: string, configuration: WechatConfiguration, fetchJson: WechatFetch): Promise<WechatTokenResponse> {
  const url = new URL(wechatProtocol.accessTokenBase);
  url.searchParams.set('appid', configuration.appId); url.searchParams.set('secret', configuration.appSecret);
  url.searchParams.set('code', code); url.searchParams.set('grant_type', wechatProtocol.grantAuthorizationCode);
  let response: Response;
  try { response = await fetchJson(url.href); } catch { throw new WechatError('UPSTREAM'); }
  if (!response.ok) throw new WechatError('UPSTREAM');
  const payload = await payloadOf(response);
  if (typeof payload.errcode === 'number' && payload.errcode !== 0) throw queryWechatError(payload);
  if (typeof payload.access_token !== 'string' || !payload.access_token || typeof payload.refresh_token !== 'string' || !payload.refresh_token
    || typeof payload.expires_in !== 'number' || !Number.isFinite(payload.expires_in) || payload.expires_in <= 0 || typeof payload.scope !== 'string') throw new WechatError('UPSTREAM');
  if (payload.scope !== wechatProtocol.scope && payload.scope.split(',').every(part => part.trim() !== wechatProtocol.scope)) throw new WechatError('UPSTREAM');
  return { accessToken: payload.access_token, expiresIn: payload.expires_in, refreshToken: payload.refresh_token,
    openId: identifier(payload.openid), scope: payload.scope, unionId: payload.unionid ? identifier(payload.unionid, true) : undefined };
}
/** The unionid channel is explicitly separate from the sns/userinfo dependency. */
export async function readUserInfo(token: WechatTokenResponse, fetchJson: WechatFetch): Promise<WechatUserInfo> {
  const url = new URL(wechatProtocol.userInfoBase);
  url.searchParams.set('access_token', token.accessToken); url.searchParams.set('openid', token.openId);
  let response: Response;
  try { response = await fetchJson(url.href); } catch { throw new WechatError('UPSTREAM'); }
  if (!response.ok) throw new WechatError('UPSTREAM');
  const payload = await payloadOf(response);
  if (typeof payload.errcode === 'number' && payload.errcode !== 0) throw queryWechatError(payload);
  if (typeof payload.openid !== 'string' || typeof payload.nickname !== 'string' || payload.openid !== token.openId) throw new WechatError('UPSTREAM');
  return { openId: identifier(payload.openid), nickname: payload.nickname, unionId: payload.unionid ? identifier(payload.unionid, true) : undefined };
}
/** Single verified entry point: exchange, validate identity, never return tokens. */
export async function verifiedWechatIdentity(code: string, configuration: WechatConfiguration, fetchJson: WechatFetch): Promise<WechatIdentity> {
  const token = await exchangeCode(code, configuration, fetchJson);
  const info = await readUserInfo(token, fetchJson);
  if (token.unionId && info.unionId && token.unionId !== info.unionId) throw new WechatError('UPSTREAM');
  const unionId = token.unionId ?? info.unionId;
  return { openId: info.openId, ...(unionId ? { unionId } : {}), nickname: info.nickname };
}
export function redactWechatUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of ['appid', 'secret', 'access_token', 'code', 'state', 'refresh_token']) if (parsed.searchParams.has(key)) parsed.searchParams.set(key, wechatProtocol.redacted);
    // URLSearchParams percent-encodes the marker; keep the readable form in logs.
    return parsed.href.split(encodeURIComponent(wechatProtocol.redacted)).join(wechatProtocol.redacted);
  } catch { return '[invalid WeChat URL]'; }
}
