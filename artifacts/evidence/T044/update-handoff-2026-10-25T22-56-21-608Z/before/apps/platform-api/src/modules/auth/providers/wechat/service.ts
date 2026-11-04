import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { wechatBindingSchema, wechatCallbackSchema, wechatPendingSchema, wechatPendingStatusSchema, wechatResultSchema, wechatStartSchema, wechatUnbindSchema,
  type WechatBinding, type WechatResult, type WechatPendingStatus } from '@everyonecode/contracts';
import { AccountError, AccountService, IdentityConflictError } from '../../../../accounts/service.js';
import { wechatReady } from './migration.js';
import { buildQrConnectUrl, verifiedWechatIdentity, wechatProtocol, WechatError, realWechatTransport,
  type WechatConfiguration, type WechatFetch } from './client.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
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
    let purpose: 'login' | 'bind' = 'login'; let bindUserId: string | undefined; let bindSessionId: string | undefined;
    if (input.bindToSession) {
      const principal = await this.accounts.authenticate(input.bindToSession.accessToken);
      purpose = 'bind'; bindUserId = principal.account.userId; bindSessionId = principal.sessionId;
      await this.accounts.audit('wechat.start.bind', 'allowed', 'OK', requestId, principal);
    } else { await this.accounts.audit('wechat.start', 'allowed', 'STARTED', requestId, undefined); }
    const transactionId = randomUUID(); const state = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + windowSeconds * 1000).toISOString();
    await this.accounts.pool.query(
      'INSERT INTO platform_wechat_transactions(id,state_hash,flow,lang,purpose,bind_user_id,bind_session_id,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [transactionId, digest(state), input.flow, input.lang, purpose, bindUserId ?? null, bindSessionId ?? null, expiresAt]);
    return wechatPendingSchema.parse({ schemaVersion: 1, transactionId, state, flow: input.flow, lang: input.lang,
      authorizationUrl: buildQrConnectUrl(configuration, state, input.lang),
      embeddedScriptUrl: wechatProtocol.embeddedScriptUrl,
      embeddedParameters: { appid: configuration.appId, redirect_uri: configuration.redirectUri,
        scope: wechatProtocol.scope, state, href: configuration.embeddedCss, stylelite: '1' },
      expiresAt, pollAfterSeconds: 3 });
  }
  async status(transactionId: string): Promise<WechatPendingStatus> {
    if (!transactionIdPattern.test(transactionId)) throw new AccountError('UNAUTHORIZED');
    // Recheck the predicate under the row lock; a callback may have claimed it.
    await this.accounts.pool.query("UPDATE platform_wechat_transactions SET status='expired',resolved_at=clock_timestamp() WHERE id=$1 AND status='pending' AND expires_at<=clock_timestamp()", [transactionId]);
    const found = await this.accounts.pool.query('SELECT status,expires_at FROM platform_wechat_transactions WHERE id=$1', [transactionId]);
    if (!found.rows.length) throw new AccountError('UNAUTHORIZED');
    const row = found.rows[0];
    return wechatPendingStatusSchema.parse({ schemaVersion: 1, transactionId, status: row.status, expiresAt: new Date(row.expires_at).toISOString() });
  }
  async cancel(transactionId: string, requestId: string): Promise<{ schemaVersion: 1; status: 'cancelled' }> {
    if (!transactionIdPattern.test(transactionId)) throw new AccountError('UNAUTHORIZED');
    const result = await this.transaction(async client => {
      const updated = await client.query("UPDATE platform_wechat_transactions SET status='cancelled',resolved_at=clock_timestamp() WHERE id=$1 AND status='pending' AND expires_at>clock_timestamp()", [transactionId]);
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
    // Claim and commit BEFORE a remote exchange. Network failures, a lost COMMIT
    // response or a crashed API must never make the same proof replayable.
    const claim = await this.transaction(async client => {
      const locked = await client.query('SELECT * FROM platform_wechat_transactions WHERE id=$1 FOR UPDATE', [input.transactionId]);
      const row = locked.rows[0];
      if (!row || row.state_hash !== digest(input.state) || row.status !== 'pending') throw new AccountError('UNAUTHORIZED');
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await client.query("UPDATE platform_wechat_transactions SET status='expired',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
        await this.accounts.audit('wechat.callback', 'denied', 'EXPIRED', requestId, undefined, client);
        return undefined;
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['wechat-code:' + digest(input.code)]);
      const replay = await client.query('SELECT 1 FROM platform_wechat_transactions WHERE code_fingerprint=$1', [digest(input.code)]);
      if (replay.rows.length) {
        await client.query("UPDATE platform_wechat_transactions SET status='failed',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
        await this.accounts.audit('wechat.callback', 'denied', 'CODE_REPLAY', requestId, undefined, client);
        return undefined;
      }
      if (row.purpose === 'bind' && !await this.bindingSessionActive(client, row.bind_session_id, row.bind_user_id)) {
        await client.query("UPDATE platform_wechat_transactions SET status='failed',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
        return undefined;
      }
      await client.query("UPDATE platform_wechat_transactions SET status='exchanging',code_fingerprint=$1 WHERE id=$2", [digest(input.code), input.transactionId]);
      await this.accounts.audit('wechat.exchange', 'allowed', 'STARTED', requestId, undefined, client);
      return row;
    });
    if (!claim) throw new AccountError('UNAUTHORIZED');
    let identity;
    try { identity = await verifiedWechatIdentity(input.code, configuration, this.fetchJson); }
    catch (error) {
      const kind = error instanceof WechatError ? error.code : 'UPSTREAM';
      const status = kind === 'INVALID_PROOF' || kind === 'EXPIRED' ? 'expired' : kind === 'MISCONFIGURED' ? 'failed' : 'unknown';
      await this.transaction(async client => {
        await client.query("UPDATE platform_wechat_transactions SET status=$1,resolved_at=clock_timestamp() WHERE id=$2 AND status='exchanging'", [status, input.transactionId]);
        await this.accounts.audit('wechat.callback', 'denied', kind, requestId, undefined, client);
      });
      throw new AccountError(status === 'expired' ? 'UNAUTHORIZED' : 'UNAVAILABLE');
    }
    const result = await this.transaction(async client => {
      const locked = await client.query('SELECT * FROM platform_wechat_transactions WHERE id=$1 FOR UPDATE', [input.transactionId]);
      const row = locked.rows[0];
      if (!row || row.status !== 'exchanging') throw new AccountError('UNAUTHORIZED');
      if (row.purpose === 'bind' && !await this.bindingSessionActive(client, row.bind_session_id, row.bind_user_id)) {
        await client.query("UPDATE platform_wechat_transactions SET status='failed',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
        return undefined;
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
            await client.query("UPDATE platform_wechat_transactions SET status='conflict',resolved_at=clock_timestamp() WHERE id=$1", [input.transactionId]);
            await this.accounts.audit('wechat.bind', 'denied', 'IDENTITY_CONFLICT', requestId, undefined, client);
            return error;
          }
          throw error;
        }
        outcome = 'bound';
      } else {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['wechat', subject])]);
        const seen = await client.query('SELECT 1 FROM platform_login_identities WHERE provider=$1 AND subject=$2', ['wechat', subject]);
        const firstTime = !seen.rows.length;
        session = await this.accounts.acceptVerifiedLogin({ provider: 'wechat', subject, displayName: nickname }, requestId, client);
        outcome = firstTime ? 'registered' : 'logged_in';
      }
      await client.query('INSERT INTO platform_wechat_logins(open_id,union_id,display_name) VALUES($1,$2,$3) ON CONFLICT(open_id,union_id) DO UPDATE SET display_name=EXCLUDED.display_name,observed_at=clock_timestamp()',
        [identity.openId, identity.unionId ?? null, nickname]);
      await client.query("UPDATE platform_wechat_transactions SET status='consumed',resolved_at=clock_timestamp(),open_id=$1,union_id=$2,nickname=$3 WHERE id=$4",
        [identity.openId, identity.unionId ?? null, nickname, input.transactionId]);
      return wechatResultSchema.parse({ schemaVersion: 1, status: outcome, provider: 'wechat', session, boundUserId: session.account.userId });
    });
    if (result instanceof IdentityConflictError) throw result;
    if (!result) throw new AccountError('UNAUTHORIZED');
    return result;
  }
  private async bindingSessionActive(client: PoolClient, sessionId: unknown, userId: unknown): Promise<boolean> {
    const result = await client.query("SELECT id FROM platform_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND access_expires_at>clock_timestamp() FOR UPDATE", [sessionId, userId]);
    return result.rows.length === 1;
  }
  async bindings(accessToken: string): Promise<WechatBinding> {
    const principal = await this.accounts.authenticate(accessToken);
    const result = await this.accounts.pool.query(
      "SELECT subject,verified_at FROM platform_login_identities WHERE provider='wechat' AND user_id=$1 ORDER BY verified_at", [principal.account.userId]);
    const methods = await this.accounts.bindings(principal);
    return wechatBindingSchema.parse({ schemaVersion: 1,
      bindings: result.rows.map(row => ({ provider: 'wechat' as const, subject: String(row.subject).replace(/^(unionid|openid):/, '').slice(0, 128),
        boundAt: new Date(row.verified_at).toISOString(), isCurrentUser: true })),
      // T007 owns the "one usable login method" rule across providers.
      canUnbind: methods.canUnbind });
  }
  /** T007 keeps the cross-provider "one usable login method" rule. */
  async unbind(raw: unknown, accessToken: string, requestId: string): Promise<{ schemaVersion: 1; status: 'unbound' }> {
    wechatUnbindSchema.parse(raw);
    const principal = await this.accounts.authenticate(accessToken);
    const methods = await this.accounts.bindings(principal); const selected = methods.bindings.filter(b => b.provider === 'wechat').at(-1);
    if (!selected) throw new AccountError(methods.bindings.filter(b => b.usable).length <= 1 ? 'FORBIDDEN' : 'UNAUTHORIZED');
    await this.accounts.unbind(principal, selected.id, requestId);
    return { schemaVersion: 1, status: 'unbound' };
  }
}
