import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { accountBindingsSchema, platformAccountSchema, platformSessionSchema, platformTokenSchema, stableIdSchema, verifiedLoginSchema,
  type PlatformAccount, type PlatformSession, type VerifiedLogin } from '@everyonecode/contracts';
import { accountsReady } from './migration.js';

export class AccountError extends Error {
  constructor(readonly code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'RATE_LIMITED' | 'UNAVAILABLE') { super(code); }
}
/** A verified provider subject already belongs to another account. Never merged. */
export class IdentityConflictError extends Error {
  constructor(readonly provider: string, readonly ownerUserId: string | undefined) { super('IDENTITY_CONFLICT'); }
}
export interface Principal { account: PlatformAccount; sessionId: string }
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
function account(row: QueryResultRow): PlatformAccount {
  return platformAccountSchema.parse({ schemaVersion: 1, userId: row.user_id ?? row.id, tenantId: row.tenant_id,
    displayName: row.display_name, status: row.status, role: row.role, createdAt: row.created_at.toISOString() });
}
export class AccountService {
  constructor(readonly pool: Pool) {}
  async bindings(principal: Principal) {
    const rows = await this.pool.query(`SELECT i.id,i.provider,i.subject,
      (i.provider<>'email' OR EXISTS(SELECT 1 FROM platform_email_credentials c WHERE c.user_id=i.user_id AND c.email=i.subject)) AS usable
      FROM platform_login_identities i WHERE i.user_id=$1 ORDER BY i.verified_at,i.id`, [principal.account.userId]);
    return accountBindingsSchema.parse({ schemaVersion: 1, bindings: rows.rows.map(r => ({ id: r.id, provider: r.provider, label: r.provider === 'email' ? r.subject : r.provider, usable: r.usable })), canUnbind: rows.rows.filter(r => r.usable).length > 1 });
  }
  async unbind(principal: Principal, id: string, requestId: string) {
    stableIdSchema.parse(id);
    await this.transaction(async client => {
      await client.query('SELECT id FROM platform_users WHERE id=$1 FOR UPDATE', [principal.account.userId]);
      const rows = await client.query(`SELECT i.*, (i.provider<>'email' OR EXISTS(SELECT 1 FROM platform_email_credentials c WHERE c.user_id=i.user_id AND c.email=i.subject)) AS usable FROM platform_login_identities i WHERE user_id=$1 FOR UPDATE`, [principal.account.userId]);
      const target = rows.rows.find(r => r.id === id);
      if (!target || !rows.rows.some(r => r.id !== id && r.usable)) throw new AccountError('FORBIDDEN');
      await client.query('DELETE FROM platform_login_identities WHERE id=$1 AND user_id=$2', [id, principal.account.userId]);
      if (target.provider === 'email') await client.query('DELETE FROM platform_email_credentials WHERE user_id=$1 AND email=$2', [principal.account.userId, target.subject]);
      await this.audit('account.unbind', 'allowed', 'OK', requestId, principal, client);
    });
    return { schemaVersion: 1, status: 'unbound' };
  }
  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try { await client.query('BEGIN'); if (!await accountsReady(client)) throw new AccountError('UNAVAILABLE'); const result = await operation(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async audit(action: string, outcome: 'allowed' | 'denied', code: string, requestId: string, principal?: Principal, client: Pool | PoolClient = this.pool): Promise<void> {
    stableIdSchema.parse(requestId);
    await client.query('INSERT INTO platform_audit(id,request_id,actor_id,tenant_id,session_id,action,outcome,code) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), requestId, principal?.account.userId ?? null, principal?.account.tenantId ?? null, principal?.sessionId ?? null, action, outcome, code]);
  }
  // Only a trusted email/OAuth adapter may call this method. Subject canonicalization
  // and proof validation belong to that adapter; equal email addresses never merge providers.
  async acceptVerifiedLogin(input: VerifiedLogin, requestId: string = randomUUID(), transactionClient?: PoolClient): Promise<PlatformSession> {
    const login = verifiedLoginSchema.parse(input); stableIdSchema.parse(requestId);
    const operation = async (client: PoolClient) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([login.provider, login.subject])]);
      const found = await client.query('SELECT u.* FROM platform_login_identities i JOIN platform_users u ON u.id=i.user_id WHERE i.provider=$1 AND i.subject=$2 FOR UPDATE OF u', [login.provider, login.subject]);
      let user: PlatformAccount;
      if (found.rows.length) { user = account(found.rows[0]); if (user.status !== 'active') throw new AccountError('UNAUTHORIZED'); }
      else {
        const created = await client.query('INSERT INTO platform_users(id,tenant_id,display_name) VALUES($1,$2,$3) RETURNING *', [randomUUID(), randomUUID(), login.displayName]);
        user = account(created.rows[0]);
        await client.query('INSERT INTO platform_login_identities(id,provider,subject,user_id) VALUES($1,$2,$3,$4)', [randomUUID(), login.provider, login.subject, user.userId]);
      }
      const accessToken = token(); const refreshToken = token(); const sessionId = randomUUID();
      const result = await client.query("INSERT INTO platform_sessions(id,user_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '15 minutes',clock_timestamp()+interval '30 days') RETURNING *",
        [sessionId, user.userId, hash(accessToken), hash(refreshToken)]);
      await this.audit('login', 'allowed', 'OK', requestId, { account: user, sessionId }, client);
      return platformSessionSchema.parse({ schemaVersion: 1, sessionId, account: user, accessToken, refreshToken,
        accessExpiresAt: result.rows[0].access_expires_at.toISOString(), refreshExpiresAt: result.rows[0].refresh_expires_at.toISOString() });
    };
    // A trusted adapter may join its proof/credential transaction. HTTP callers
    // never provide a PoolClient; account creation and token consumption commit together.
    return transactionClient ? operation(transactionClient) : this.transaction(operation);
  }
  /**
   * Attach a verified provider identity to the already-authenticated user.
   * The adapter proves subject control before calling; an identity owned by
   * another account raises IdentityConflictError instead of merging. The caller
   * joins an outer transaction so the proof and this write commit together.
   */
  async acceptVerifiedBinding(input: { provider: 'email' | 'wechat' | 'google' | 'github'; subject: string; userId: string }, requestId: string, transactionClient: PoolClient): Promise<PlatformSession> {
    const login = verifiedLoginSchema.parse({ provider: input.provider, subject: input.subject, displayName: '绑定的登录方式' });
    stableIdSchema.parse(input.userId); stableIdSchema.parse(requestId);
    await transactionClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([login.provider, login.subject])]);
    const active = await transactionClient.query("SELECT * FROM platform_users WHERE id=$1 AND status='active' FOR UPDATE", [input.userId]);
    if (!active.rows.length) throw new AccountError('UNAUTHORIZED');
    const owned = await transactionClient.query('SELECT user_id FROM platform_login_identities WHERE provider=$1 AND subject=$2', [login.provider, login.subject]);
    if (owned.rows.length && owned.rows[0].user_id !== input.userId) throw new IdentityConflictError(login.provider, owned.rows[0].user_id);
    if (!owned.rows.length) await transactionClient.query('INSERT INTO platform_login_identities(id,provider,subject,user_id) VALUES($1,$2,$3,$4)', [randomUUID(), login.provider, login.subject, input.userId]);
    await this.audit('bind', 'allowed', 'OK', requestId, { account: account(active.rows[0]), sessionId: randomUUID() }, transactionClient);
    const accessToken = token(); const refreshToken = token(); const sessionId = randomUUID();
    const inserted = await transactionClient.query("INSERT INTO platform_sessions(id,user_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '15 minutes',clock_timestamp()+interval '30 days') RETURNING *",
      [sessionId, input.userId, hash(accessToken), hash(refreshToken)]);
    return platformSessionSchema.parse({ schemaVersion: 1, sessionId, account: account(active.rows[0]), accessToken, refreshToken,
      accessExpiresAt: inserted.rows[0].access_expires_at.toISOString(), refreshExpiresAt: inserted.rows[0].refresh_expires_at.toISOString() });
  }
  async authenticate(accessToken: string): Promise<Principal> {
    platformTokenSchema.parse(accessToken);
    if (!await accountsReady(this.pool)) throw new AccountError('UNAVAILABLE');
    const result = await this.pool.query("SELECT u.*,s.id AS session_id FROM platform_sessions s JOIN platform_users u ON u.id=s.user_id WHERE s.access_hash=$1 AND s.revoked_at IS NULL AND s.access_expires_at>clock_timestamp() AND u.status='active'", [hash(accessToken)]);
    if (!result.rows.length) throw new AccountError('UNAUTHORIZED');
    return { account: account(result.rows[0]), sessionId: result.rows[0].session_id };
  }
  async refresh(refreshToken: string, requestId: string): Promise<PlatformSession> {
    platformTokenSchema.parse(refreshToken); stableIdSchema.parse(requestId);
    const refreshed = await this.transaction(async client => {
      // History lookup and session locking serialize parallel refresh/replay/logout.
      const result = await client.query(`SELECT s.*,s.refresh_expires_at>clock_timestamp() AS refresh_valid,u.tenant_id,u.display_name,u.status,u.role,u.created_at AS user_created_at FROM platform_sessions s JOIN platform_users u ON u.id=s.user_id
        WHERE s.refresh_hash=$1 OR s.id IN (SELECT session_id FROM platform_refresh_history WHERE token_hash=$1) FOR UPDATE OF s,u`, [hash(refreshToken)]);
      if (!result.rows.length) return null;
      const row = result.rows[0];
      if (row.refresh_hash !== hash(refreshToken)) {
        await client.query('UPDATE platform_sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1', [row.id]);
        await this.audit('refresh', 'denied', 'REFRESH_REPLAY', requestId, { account: account({ ...row, created_at: row.user_created_at }), sessionId: row.id }, client);
        return null; // Commit revocation before returning unauthorized.
      }
      if (row.revoked_at || !row.refresh_valid || row.status !== 'active') return null;
      const accessToken = token(); const nextRefreshToken = token();
      await client.query('INSERT INTO platform_refresh_history(token_hash,session_id) VALUES($1,$2)', [row.refresh_hash, row.id]);
      const updated = await client.query("UPDATE platform_sessions SET access_hash=$1,refresh_hash=$2,access_expires_at=clock_timestamp()+interval '15 minutes' WHERE id=$3 RETURNING *", [hash(accessToken), hash(nextRefreshToken), row.id]);
      const user = account({ ...row, created_at: row.user_created_at });
      await this.audit('refresh', 'allowed', 'OK', requestId, { account: user, sessionId: row.id }, client);
      return platformSessionSchema.parse({ schemaVersion: 1, sessionId: row.id, account: user, accessToken, refreshToken: nextRefreshToken,
        accessExpiresAt: updated.rows[0].access_expires_at.toISOString(), refreshExpiresAt: row.refresh_expires_at.toISOString() });
    });
    if (!refreshed) throw new AccountError('UNAUTHORIZED'); return refreshed;
  }
  async logout(principal: Principal, requestId: string): Promise<void> {
    await this.transaction(async client => {
      await client.query('UPDATE platform_sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1 AND user_id=$2', [principal.sessionId, principal.account.userId]);
      await this.audit('logout', 'allowed', 'OK', requestId, principal, client);
    });
  }
  async rateLimit(ip: string, route: string, limit: number): Promise<void> {
    const result = await this.pool.query(`INSERT INTO platform_rate_limits(key_hash,bucket,requests) VALUES($1,floor(extract(epoch FROM clock_timestamp())/60),1)
      ON CONFLICT(key_hash,bucket) DO UPDATE SET requests=platform_rate_limits.requests+1 RETURNING requests`, [hash(ip + ':' + route)]);
    if (result.rows[0].requests > limit) throw new AccountError('RATE_LIMITED');
  }
}
