import { readFile } from 'node:fs/promises';

export class OperationError extends Error {
  constructor(code, recovery) { super(code); this.code = code; this.recovery = recovery; }
}
export function requireValue(condition, code, recovery) {
  if (!condition) throw new OperationError(code, recovery);
}
export function origin(value, remote = false) {
  let url;
  try { url = new URL(value); } catch { throw new OperationError('INVALID_ORIGIN', '使用不含凭据、路径、参数和片段的服务 origin。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  requireValue(!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash &&
    (url.protocol === 'https:' || !remote && local && url.protocol === 'http:'), 'INVALID_ORIGIN', '远程连接使用 HTTPS；HTTP 仅允许 loopback。');
  return url.origin;
}
export async function loadProfile(path) {
  let profile;
  try { profile = JSON.parse(await readFile(path, 'utf8')); } catch { throw new OperationError('INVALID_PROFILE', '读取部署配置 JSON；不要把密钥写入配置包。'); }
  const keys = ['schemaVersion', 'environment', 'apiOrigin', 'portalOrigin', 'publicPortalOrigin', 'restoreDatabase', 'runnerOrigin'];
  requireValue(profile && Object.keys(profile).every(k => keys.includes(k)) && profile.schemaVersion === 1 &&
    ['test', 'production'].includes(profile.environment) && /^ec_restore_[a-z0-9_]+$/.test(profile.restoreDatabase), 'INVALID_PROFILE', '使用版本 1 的 test/production 配置，恢复库必须以 ec_restore_ 开头。');
  for (const key of ['apiOrigin', 'portalOrigin']) {
    profile[key] = origin(profile[key]);
    requireValue(['localhost', '127.0.0.1', '[::1]'].includes(new URL(profile[key]).hostname), 'INTERNAL_BIND_REQUIRED', 'API 和静态门户只监听 loopback，由 TLS 代理提供外部访问。');
  }
  requireValue(profile.apiOrigin !== profile.portalOrigin, 'PORT_CONFLICT', 'API 与门户使用不同端口。');
  profile.publicPortalOrigin = origin(profile.publicPortalOrigin, profile.environment === 'production');
  if (profile.runnerOrigin !== null) profile.runnerOrigin = origin(profile.runnerOrigin, profile.environment === 'production');
  return profile;
}
export function checkEnvironment(profile, env = process.env) {
  let database;
  try { database = new URL(env.PLATFORM_DATABASE_URL); } catch { throw new OperationError('DATABASE_CONFIG_REQUIRED', '通过私有环境文件注入 PLATFORM_DATABASE_URL。'); }
  requireValue(['postgres:', 'postgresql:'].includes(database.protocol) && database.hostname && database.pathname.length > 1,
    'INVALID_DATABASE_CONFIG', '注入明确数据库名的 PostgreSQL 连接 URL。');
  if (profile.environment === 'production') {
    requireValue(env.NODE_ENV === 'production', 'PRODUCTION_MODE_REQUIRED', '生产环境必须设置 NODE_ENV=production。');
    requireValue(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || database.searchParams.get('sslmode') === 'verify-full',
      'DATABASE_TLS_REQUIRED', '远程生产数据库使用 sslmode=verify-full 和受信任 CA。');
    requireValue(env.PLATFORM_MAIL_MODE === 'smtp', 'PRODUCTION_MAIL_REQUIRED', '生产环境配置真实 SMTP；本地收件箱不代表邮件投递。');
  } else requireValue(env.NODE_ENV !== 'production', 'ENVIRONMENT_MISMATCH', '测试配置不能连接声明为 production 的进程。');
  requireValue(/^[a-f0-9]{64}$/i.test(env.PLATFORM_GATEWAY_KEY || ''), 'GATEWAY_KEY_REQUIRED', '注入并保留服务端 32 字节十六进制加密密钥。');
  requireValue(String(env.PLATFORM_PORT || '4310') === new URL(profile.apiOrigin).port, 'API_PORT_MISMATCH', 'PLATFORM_PORT 必须与部署配置的 API 端口一致。');
  const group = names => {
    const present = names.filter(n => !!env[n]);
    requireValue(present.length === 0 && profile.environment !== 'production' || present.length === names.length,
      'INCOMPLETE_AUTH_CONFIGURATION', '第三方应用配置必须整组注入；生产环境需完成四种登录配置。');
  };
  group(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI']);
  group(['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_REDIRECT_URI']);
  group(['WECHAT_APP_ID', 'WECHAT_APP_SECRET', 'WECHAT_REDIRECT_URI', 'WECHAT_EMBEDDED_HREF']);
  for (const key of ['GOOGLE_REDIRECT_URI', 'GITHUB_REDIRECT_URI', 'WECHAT_REDIRECT_URI']) if (env[key]) {
    let url; try { url = new URL(env[key]); } catch { throw new OperationError('INVALID_CALLBACK', '回调必须是门户同源的受支持路径。'); }
    requireValue(url.origin === profile.publicPortalOrigin && !url.search && !url.hash && !url.username && !url.password &&
      ['/auth/desktop', key === 'WECHAT_REDIRECT_URI' ? '/auth/wechat/callback' : '/'].includes(url.pathname),
      'INVALID_CALLBACK', '回调与门户同源；桌面回调使用 /auth/desktop，微信网页回调使用 /auth/wechat/callback。');
  }
  if (env.PLATFORM_MAIL_MODE) {
    requireValue(['local', 'smtp'].includes(env.PLATFORM_MAIL_MODE) && Buffer.from(env.PLATFORM_EMAIL_KEY || '', 'base64').length === 32,
      'INVALID_MAIL_CONFIGURATION', '邮件模式及 32 字节 base64 加密密钥必须有效。');
    requireValue(origin(env.PLATFORM_EMAIL_PORTAL_URL, env.PLATFORM_MAIL_MODE === 'smtp') === profile.publicPortalOrigin,
      'MAIL_ORIGIN_MISMATCH', '邮件链接必须指向本环境门户。');
    if (env.PLATFORM_MAIL_MODE === 'smtp') requireValue(['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'].every(k => !!env[k]) &&
      [465, 587].includes(Number(env.SMTP_PORT || 587)), 'INCOMPLETE_SMTP', '注入 SMTP 主机、TLS 端口、账户、密码与发件地址。');
  }
  return { schemaVersion: 1, environment: profile.environment, result: 'passed', secretsIncluded: false,
    authConfigured: { email: !!env.PLATFORM_MAIL_MODE, google: !!env.GOOGLE_CLIENT_ID, github: !!env.GITHUB_CLIENT_ID, wechat: !!env.WECHAT_APP_ID } };
}
