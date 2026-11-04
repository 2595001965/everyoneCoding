import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { wechatBindingSchema, wechatCallbackSchema, wechatPendingSchema, wechatResultSchema, wechatStartSchema, wechatUnbindSchema,
  type WechatBinding, type WechatResult } from '@everyonecode/contracts';
import { AccountError, AccountService, IdentityConflictError } from '../../../../accounts/service.js';
import { wechatReady } from './migration.js';
import { buildQrConnectUrl, verifiedWechatIdentity, wechatProtocol, WechatError, realWechatTransport,
  type WechatConfiguration, type WechatFetch } from './client.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type WechatTransactionStatus = 'pending' | 'expired' | 'cancelled' | 'consumed';
const transactionIdPattern = /^[0-9a-f-]{36}$/;
// WeChat: a code lives 10 minutes and exchanges exactly once. The pending
// window matches that instead of extending it.
const windowSeconds = wechatProtocol.codeLifetimeSeconds;
export { wechatProtocol, WechatError };

/** A WeChat identity already owned by another account. Never merged or taken over. */
export class WechatBindConflict extends Error {
  constructor(readonly ownerUserId: string | undefined) { super('IDENTITY_CONFLICT'); }
}

export class WechatAuthService {
  constructor(readonly accounts: AccountService, readonly configuration?: WechatConfiguration, readonly fetchJson: WechatFetch = realWechatTransport) {}
  private configurationOrThrow(): WechatConfiguration {
    if (!this.configuration) throw new AccountError('UNAVAILABLE');
    return this.configuration;
  }
  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.accounts.pool.connect();
    try { await client.query('BEGIN'); const result = await operation(client); await client.query('COMMIT'); return result; }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* Already settled. */ } throw error; }
    finally { client.release(); }
  }
  async start(raw: unknown, requestId: string, ip: string): Promise<ReturnType<typeof wechatPendingSchema.parse>> {
    const input = wechatStartSchema.parse(raw); const configuration = this.configurationOrThrow();
    if (!await wechatReady(this.accounts.pool)) throw new AccountError('UNAVAILABLE');
    await this.accounts.rateLimit(ip, 'wechat-start', 20);
    let purpose: 'login' | 'bind' = 'login'; let bindUserId: string | undefined;
    if (input.bindToSession) {
      const principal = await this.accounts.authenticate(input.bindToSession.accessToken);
      purpose = 'bind'; bindUserId = principal.account.userId;
      await this.accounts.audit('wechat.start.bind', 'allowed', 'OK', requestId, principal);
    } else { await this.accounts.audit('wechat.start', 'allowed', 'STARTED', requestId, undefined); }
    const transactionId = randomUUID(); const state = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + windowSeconds * 1000).toISOString();
    await this.accounts.pool.query(
      'INSERT INTO platform_wechat_transactions(id,state_hash,flow,lang,purpose,bind_user_id,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [transactionId, digest(state), input.flow, input.lang, purpose, bindUserId ?? null, expiresAt]);
    return wechatPendingSchema.parse({ schemaVersion: 1, transactionId, state, flow: input.flow, lang: input.lang,
      authorizationUrl: buildQrConnectUrl(configuration, state, input.lang),
      embeddedScriptUrl: wechatProtocol.embeddedScriptUrl,
      embeddedParameters: { appid: configuration.appId, redirect_uri: configuration.redirectUri,
        scope: wechatProtocol.scope, state, href: configuration.embeddedCss, stylelite: '1' },
      expiresAt, pollAfterSeconds: 3 });
  }
  /** Drives the UI waiting state: pending, then expired/cancelled/consumed. */
  async status(transactionId: string): Promise<{ schemaVersion: 1; transactionId: string; status: WechatTransactionStatus; expiresAt: string }> {
    if (!transactionIdPattern.test(transactionId)) throw new AccountError('UNAUTHORIZED');
    const found = await this.accounts.pool.query('SELECT status,expires_at FROM platform_wechat_transactions WHERE id=$1', [transactionId]);
    if (!found.rows.length) throw new AccountError('UNAUTHORIZED');
    const row = found.rows[0];
    if (row.status === 'pending' && new Date(row.expires_at).getTime() <= Date.now()) {
      await this.accounts.pool.query("UPDATE platform_wechat_transactions SET status='expired',resolved_at=clock_timestamp() WHERE id=$1 AND status='pending'", [transactionId]);
      return { schemaVersion: 1, transactionId, status: 'expired', expiresAt: new Date(row.expires_at).toISOString() };
    }
    return { schemaVersion: 1, transactionId, status: row.status, expiresAt: new Date(row.expires_at).toISOString() };
  }
  async cancel(transactionId: string, requestId: string): Promise<{ schemaVersion: 1; status: 'cancelled' }> {
    if (!transactionIdPattern.test(transactionId)) throw new AccountError('UNAUTHORIZED');
    const result = await this.transaction(async client => {
      const updated = await client.query("UPDATE platform_wechat_transactions SET status='cancelled',resolved_at=clock_timestamp() WHERE id=$1 AND status='pending'", [transactionId]);
      await this.accounts.audit('wechat.cancel', updated.rowCount ? 'allowed' : 'denied', updated.rowCount ? 'OK' : 'NOT_PENDING', requestId, undefined, client);
      return Boolean(updated.rowCount);
    });
    if (!result) throw new AccountError('UNAUTHORIZED');
    return { schemaVersion: 1, status: 'cancelled' };
  }
  async callback(raw: unknown, requestId: string, ip: string): Promise<WechatResult> {
    const input = wechatCallbackSchema.parse(raw); const configuration = this.configurationOrThrow();
    if (!await wechatReady(this.accounts.pool)) throw new AccountError('UNAVAILABLE');
    await this.accounts.rateLimit(ip, 'wechat-callback', 30);
    const client = await this.accounts.pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query('SELECT * FROM platform_wechat_transactions WHERE id=$1 FOR UPDATE', [input.transactionId]);
      const row = locked.rows[0];
      if (!row || row.state_hash !== digest(input.state)) { await client.query('ROLLBACK'); throw new AccountError('UNAUTHORIZED'); }
      if (row.status !== 'pending') { await client.query('ROLLBACK'); throw new AccountError('UNAUTHORIZED'); }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await client.query("UPDATE platform_wechat_transactions SET status='expired',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
        await this.accounts.audit('wechat.callback', 'denied', 'EXPIRED', requestId, undefined, client);
        await client.query('COMMIT'); throw new AccountError('UNAUTHORIZED');
      }
      if (row.code_fingerprint && row.code_fingerprint === digest(input.code)) {
        /* Same code presented again for this transaction. WeChat already treats
        a code as single-use; refuse locally instead of asking again. */
        await this.accounts.audit('wechat.callback', 'denied', 'CODE_REPLAY', requestId, undefined, client);
        await client.query('COMMIT'); throw new AccountError('UNAUTHORIZED');
      }
      await client.query('UPDATE platform_wechat_transactions SET code_fingerprint=$1 WHERE id=$2', [digest(input.code), input.transactionId]);
      let identity;
      try { identity = await verifiedWechatIdentity(input.code, configuration, this.fetchJson); }
      catch (error) {
        const kind = error instanceof WechatError ? error.code : 'UPSTREAM';
        /* A transient upstream fault keeps the transaction pending so the user
        can retry with the same authorization. An invalid/expired code can never
        become valid again, so that transaction is finished here. */
        await this.accounts.audit('wechat.callback', 'denied', kind, requestId, undefined, client);
        if (kind === 'INVALID_PROOF' || kind === 'EXPIRED') {
          await client.query("UPDATE platform_wechat_transactions SET status='expired',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
          await client.query('COMMIT'); throw new AccountError('UNAUTHORIZED');
        }
        await client.query('ROLLBACK');
        throw new AccountError('UNAVAILABLE');
      }
      // unionid links identities across WeChat applications of one open platform
      // account; otherwise the per-app openid is the only stable subject. A
      // nickname is display data and never an identity key.
      const subject = identity.unionId ? 'unionid:' + identity.unionId : 'openid:' + identity.openId;
      const nickname = identity.nickname.slice(0, 100) || '微信用户';
      let outcome: 'registered' | 'logged_in' | 'bound'; let session;
      if (row.purpose === 'bind') {
        try {
          session = await this.accounts.acceptVerifiedBinding({ provider: 'wechat', subject, userId: row.bind_user_id }, requestId, client);
        } catch (error) {
          if (error instanceof IdentityConflictError) {
            await this.accounts.audit('wechat.bind', 'denied', 'IDENTITY_CONFLICT', requestId, undefined, client);
            await client.query('COMMIT'); throw error;
          }
          throw error;
        }
        outcome = 'bound';
      } else {
        const seen = await client.query('SELECT 1 FROM platform_login_identities WHERE provider=$1 AND subject=$2', ['wechat', subject]);
        const firstTime = !seen.rows.length;
        session = await this.accounts.acceptVerifiedLogin({ provider: 'wechat', subject, displayName: nickname }, requestId, client);
        outcome = firstTime ? 'registered' : 'logged_in';
      }
      await client.query('INSERT INTO platform_wechat_logins(open_id,union_id,display_name) VALUES($1,$2,$3) ON CONFLICT(open_id,union_id) DO UPDATE SET display_name=EXCLUDED.display_name,observed_at=clock_timestamp()',
        [identity.openId, identity.unionId ?? null, nickname]);
      await client.query("UPDATE platform_wechat_transactions SET status='consumed',resolved_at=clock_timestamp(),open_id=$1,union_id=$2,nickname=$3 WHERE id=$4",
        [identity.openId, identity.unionId ?? null, nickname, input.transactionId]);
      await client.query('COMMIT');
      return wechatResultSchema.parse({ schemaVersion: 1, status: outcome, provider: 'wechat', session, boundUserId: session.account.userId });
    } catch (error) { try { await client.query('ROLLBACK'); } catch { /* Already settled. */ } throw error; }
    finally { client.release(); }
  }
  async bindings(raw: unknown): Promise<WechatBinding> {
    const token = (raw as { accessToken?: string })?.accessToken;
    if (typeof token !== 'string') throw new AccountError('UNAUTHORIZED');
    const principal = await this.accounts.authenticate(token);
    const result = await this.accounts.pool.query(
      "SELECT subject,verified_at FROM platform_login_identities WHERE provider='wechat' AND user_id=$1 ORDER BY verified_at", [principal.account.userId]);
    const total = await this.accounts.pool.query('SELECT count(*) FROM platform_login_identities WHERE user_id=$1', [principal.account.userId]);
    return wechatBindingSchema.parse({ schemaVersion: 1,
      bindings: result.rows.map(row => ({ provider: 'wechat' as const, subject: String(row.subject).replace(/^(unionid|openid):/, '').slice(0, 128),
        boundAt: new Date(row.verified_at).toISOString(), isCurrentUser: true })),
      // T007 owns the "one usable login method" rule across providers.
      canUnbind: Number(total.rows[0].count) > 1 });
  }
  /** T007 keeps the cross-provider "one usable login method" rule. */
  async unbind(raw: unknown, accessToken: string, requestId: string): Promise<{ schemaVersion: 1; status: 'unbound' }> {
    wechatUnbindSchema.parse(raw);
    const principal = await this.accounts.authenticate(accessToken);
    await this.transaction(async client => {
      const total = await client.query('SELECT count(*) FROM platform_login_identities WHERE user_id=$1', [principal.account.userId]);
      if (Number(total.rows[0].count) <= 1) throw new AccountError('FORBIDDEN');
            const removed = await client.query(
        "DELETE FROM platform_login_identities WHERE id=(SELECT id FROM platform_login_identities WHERE provider='wechat' AND user_id=$1 ORDER BY verified_at DESC LIMIT 1)",
        [principal.account.userId]);
      if (!removed.rowCount) throw new AccountError('UNAUTHORIZED');
      await this.accounts.audit('wechat.unbind', 'allowed', 'OK', requestId, principal, client);
    });
    return { schemaVersion: 1, status: 'unbound' };
  }
}
