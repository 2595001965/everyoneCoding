import { parsePort } from '@everyonecode/engineering';
import { createServer } from './server.js';
import { emailConfiguration } from './auth/mail.js';
import { oauthConfiguration, realOAuthTransport } from './modules/auth/providers/service.js';
import { wechatConfiguration, realWechatTransport } from './modules/auth/providers/wechat/client.js';
try {
  // Without GOOGLE_*/GITHUB_* credentials oauthConfiguration is undefined:
  // implementation and contract tests proceed; real verification stays pending.
  // WeChat behaves the same way: WECHAT_APP_ID/WECHAT_APP_SECRET must both be
  // present, otherwise /v1/auth/wechat/* answers 503 instead of faking a login.
  const server = createServer(process.env.PLATFORM_DATABASE_URL || undefined, emailConfiguration(process.env),
    oauthConfiguration(process.env, realOAuthTransport()), wechatConfiguration(process.env), realWechatTransport);
  const address = await server.listen({ host: '127.0.0.1', port: parsePort(process.env.PLATFORM_PORT, 4310) });
  console.log(`Platform API listening at ${address}; /health/live and /health/ready`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close().then(() => process.exit(0)); });
} catch { console.error('Platform API failed to start. Check PLATFORM_PORT, port occupancy and database configuration.'); process.exitCode = 1; }
