import { randomBytes, randomUUID } from 'node:crypto';
import { startTestDatabase } from './platform-database.mjs';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail } from '../../apps/platform-api/dist/auth/migration.js';
import { migrateOAuth } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { migrateWechat } from '../../apps/platform-api/dist/modules/auth/providers/wechat/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { EmailAuthService } from '../../apps/platform-api/dist/auth/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
export const testPassword = 'long isolated desktop test password';
// Real HTTP/PostgreSQL; external email and identity providers are protocol doubles.
export async function startAuthFixture(portal = 'https://portal.example.test') {
  const db = await startTestDatabase(); const mail = [];
  try {
    await migrateAccounts(db.pool); await migrateEmail(db.pool); await migrateOAuth(db.pool); await migrateWechat(db.pool);
    const accounts = new AccountService(db.pool), configuration = { encryptionKey: randomBytes(32), sender: { async send(value) { mail.push(value); } } };
    const email = new EmailAuthService(accounts, configuration);
    async function proof(address) { await db.pool.query('DELETE FROM platform_rate_limits'); await email.requestMail('verify', { schemaVersion: 1, email: address, displayName: address.split('@')[0] }, randomUUID(), '127.0.0.1'); await email.dispatch(); return mail.filter(m => m.email === address).at(-1).token; }
    const first = await email.verify({ schemaVersion: 1, token: await proof('desktop@example.test'), password: testPassword }, randomUUID());
    const second = await email.verify({ schemaVersion: 1, token: await proof('other@example.test'), password: testPassword }, randomUUID());
    const oauth = { transport: { async exchangeCode(_provider, _config, code) { if (code === 'fail') throw Error('protocol outage'); return { accessToken: code }; }, async fetchIdentity(provider, code) { return { subject: provider + '-' + code.replace(/-proof\d+$/, ''), displayName: provider + ' 协议账户' }; } } };
    for (const provider of ['google', 'github']) oauth[provider] = { clientId: 'isolated-id', clientSecret: 'server-only-protocol-secret', redirectUri: portal + '/auth/desktop', authorizationEndpoint: provider === 'google' ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://github.com/login/oauth/authorize', scope: provider === 'google' ? 'openid email profile' : 'read:user user:email' };
    const wechat = { appId: 'wx0011223344556677', appSecret: 'server-only-wechat-secret', redirectUri: portal + '/auth/desktop', embeddedCss: portal + '/wx.css' };
    const upstream = async raw => { const url = new URL(raw); const rawCode = url.searchParams.get('code') ?? url.searchParams.get('access_token')?.replace('upstream-', ''); const code = rawCode?.replace(/-proof\d+$/, '');
      if (code === 'fail') throw Error('protocol outage');
      return url.pathname.endsWith('access_token') ? Response.json({ access_token: 'upstream-' + code, refresh_token: 'upstream-refresh', expires_in: 7200, scope: 'snsapi_login', openid: 'openid-' + code, unionid: 'unionid-' + code }) : Response.json({ openid: url.searchParams.get('openid'), unionid: 'unionid-' + code, nickname: '微信协议账户' }); };
    const api = createServer(db.url, configuration, oauth, wechat, upstream); const address = await api.listen({ host: '127.0.0.1', port: 0 });
    await db.pool.query('DELETE FROM platform_rate_limits');
    return { db, api, address, accounts, email, first, second, proof, mail, async close() { await api.close(); await email.close(); await db.close(); } };
  } catch (error) { await db.close(); throw error; }
}
