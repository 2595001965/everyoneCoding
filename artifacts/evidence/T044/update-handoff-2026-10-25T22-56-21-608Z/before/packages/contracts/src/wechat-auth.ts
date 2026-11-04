import { array, boolean, enumeration, integer, literal, object, optional, text, type Infer } from './validation.js';
import { platformSessionSchema } from './platform.js';
import { stableIdSchema, timestampSchema } from './models.js';

// WeChat Open Platform website application (网站应用) QR/embedded login only.
// WeChat has no PKCE, no client_secret and no standard `state`-less discovery
// endpoint; the documented flow is authorization_code through
// open.weixin.qq.com/connect/qrconnect then api.weixin.qq.com/sns/oauth2/*.
// Nothing here mirrors Google/GitHub parameters (no `scope=openid profile`,
// no `grant_type` other than authorization_code/refresh_token, no `code_challenge`).
// WeChat open-platform website applications issue an 18-character AppID
// ("wx" + 16 hex). A longer minimum would reject every real credential.
export const wechatAuthIdSchema = text(18, 64, /^[A-Za-z0-9_-]+$/);
export const wechatStateSchema = text(43, 43, /^[A-Za-z0-9_-]+$/);
export const wechatCodeSchema = text(1, 200, /^[A-Za-z0-9_-]+$/);
// openid/unionid are opaque WeChat identifiers; never an email and never equal across apps.
export const wechatOpenIdSchema = text(6, 128, /^[A-Za-z0-9_-]+$/);
export const wechatUnionIdSchema = text(6, 128, /^[A-Za-z0-9_-]+$/);

/** Starts a pending authorization. `flow` picks the Windows-appropriate path. */
export const wechatStartSchema = object({
  schemaVersion: literal(1),
  flow: enumeration(['qr_connect', 'embedded']),
  lang: enumeration(['cn', 'en']),
  // Binding requires an authenticated platform session; plain login omits it.
  bindToSession: optional(object({ schemaVersion: literal(1), accessToken: text(43, 43, /^[A-Za-z0-9_-]+$/) }))
});
export type WechatStart = Infer<typeof wechatStartSchema>;
/**
 * A pending transaction. `authorizationUrl` is the WeChat qrconnect URL the
 * operator opens in a browser; the client never receives AppSecret, AppID
 * credentials for exchange, or any access_token.
 */
export const wechatPendingSchema = object({
  schemaVersion: literal(1), transactionId: stableIdSchema, state: wechatStateSchema,
  flow: enumeration(['qr_connect', 'embedded']), lang: enumeration(['cn', 'en']),
  authorizationUrl: text(1, 2000), // open.weixin.qq.com/connect/qrconnect?...#wechat_redirect
  embeddedScriptUrl: text(1, 500), // res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js
  embeddedParameters: object({ appid: wechatAuthIdSchema, redirect_uri: text(1, 2000), scope: literal('snsapi_login'),
    state: wechatStateSchema, href: text(1, 500), stylelite: enumeration(['0', '1']) }),
  expiresAt: timestampSchema, // WeChat code lifetime is 10 minutes; our window is not longer.
  pollAfterSeconds: integer(1)
});
export type WechatPending = Infer<typeof wechatPendingSchema>;
/** The WeChat redirect landing. Only `code` and `state` are accepted. */
export const wechatCallbackSchema = object({ schemaVersion: literal(1), transactionId: stableIdSchema,
  code: wechatCodeSchema, state: wechatStateSchema });
export type WechatCallback = Infer<typeof wechatCallbackSchema>;
export const wechatPendingStatusSchema = object({ schemaVersion: literal(1), transactionId: stableIdSchema,
  status: enumeration(['pending', 'exchanging', 'expired', 'cancelled', 'consumed', 'failed', 'unknown', 'conflict']), expiresAt: timestampSchema });
export type WechatPendingStatus = Infer<typeof wechatPendingStatusSchema>;
export const wechatConflictSchema = object({ schemaVersion: literal(1), requestId: stableIdSchema,
  code: literal('IDENTITY_CONFLICT'), message: text(1, 500), recovery: text(1, 500) });
export const wechatResultSchema = object({ schemaVersion: literal(1), status: enumeration(['registered', 'logged_in', 'bound']),
  provider: literal('wechat'), session: platformSessionSchema, boundUserId: stableIdSchema });
export type WechatResult = Infer<typeof wechatResultSchema>;
export const wechatBindingSchema = object({ schemaVersion: literal(1), bindings: array(object({ provider: literal('wechat'),
  subject: wechatOpenIdSchema, boundAt: timestampSchema, isCurrentUser: boolean }), 10), canUnbind: boolean });
export type WechatBinding = Infer<typeof wechatBindingSchema>;
export const wechatUnbindSchema = object({ schemaVersion: literal(1), provider: literal('wechat') });
