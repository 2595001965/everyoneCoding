import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { emailRegisterSchema, emailVerifySchema, emailLoginSchema, emailRequestSchema, normalizeEmail, emailAcceptedSchema,
  type EmailRegister, type EmailVerify, type EmailLogin, type PlatformSession } from '@everyonecode/contracts';
import { AccountError, AccountService } from '../accounts/service.js';
import { emailReady } from './migration.js';
import { hashPassword, verifyPassword } from './password.js';
import { openToken, sealToken, type EmailConfiguration } from './mail.js';
import { setTimeout as delay } from 'node:timers/promises';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const emailAccepted = emailAcceptedSchema.parse({ schemaVersion: 1, status: 'accepted',
  message: '如果该邮箱符合条件，我们会发送邮件。请检查收件箱；未收到时可在一分钟后重新申请。', retryAfterSeconds: 60 });

export class EmailAuthService {
  private dispatching?: Promise<void>;
  constructor(readonly accounts: AccountService, readonly configuration?: EmailConfiguration) {}
  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.accounts.pool.connect();
    try { await client.query('BEGIN'); if (!await emailReady(client)) throw new AccountError('UNAVAILABLE'); const result = await operation(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  private async lock(client: PoolClient, email: string) {
    // Same identity lock and order as T007. All email writes serialize on it.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['email', email])]);
  }
  async requestMail(purpose: 'verify' | 'reset', raw: EmailRegister | { schemaVersion: 1; email: string }, requestId: string, ip: string): Promise<typeof emailAccepted> {
    const started = performance.now();
    const input = purpose === 'verify' && 'displayName' in raw ? emailRegisterSchema.parse(raw) : emailRequestSchema.parse(raw);
    const email = normalizeEmail(input.email);
    if (!this.configuration) throw new AccountError('UNAVAILABLE');
    await this.accounts.rateLimit(email, 'email-mail', 1);
    await this.accounts.rateLimit(ip, 'email-mail-ip', 10);
    await this.transaction(async client => {
      await this.lock(client, email);
      const identity = await client.query("SELECT u.status,c.email FROM platform_login_identities i JOIN platform_users u ON u.id=i.user_id LEFT JOIN platform_email_credentials c ON c.user_id=u.id WHERE i.provider='email' AND i.subject=$1", [email]);
      const pending = await client.query("SELECT display_name FROM platform_email_intents WHERE email=$1 AND purpose='verify' AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1", [email]);
      const eligible = purpose === 'verify' ? !identity.rows.length : identity.rows[0]?.status === 'active' && identity.rows[0]?.email === email;
      const displayName = 'displayName' in input ? input.displayName : pending.rows[0]?.display_name;
      // Same public status/body irrespective of account existence or delivery.
      if (eligible && (purpose === 'reset' || displayName)) {
        await client.query('UPDATE platform_email_intents SET invalidated_at=clock_timestamp() WHERE email=$1 AND purpose=$2 AND consumed_at IS NULL AND invalidated_at IS NULL', [email, purpose]);
        await client.query("UPDATE platform_email_outbox o SET state='superseded',encrypted_token=NULL FROM platform_email_intents i WHERE o.intent_id=i.id AND i.email=$1 AND i.purpose=$2 AND o.state='pending'", [email, purpose]);
        const id = randomUUID(); const token = randomBytes(32).toString('base64url');
        await client.query("INSERT INTO platform_email_intents(id,email,purpose,display_name,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()+ $6::interval)", [id, email, purpose, displayName || '邮箱用户', digest(token), purpose === 'verify' ? '30 minutes' : '15 minutes']);
        await client.query('INSERT INTO platform_email_outbox(intent_id,encrypted_token,request_id) VALUES($1,$2,$3)', [id, sealToken(token, this.configuration!.encryptionKey, id), requestId]);
      }
      await this.accounts.audit('email.' + purpose + '.request', 'allowed', 'ACCEPTED', requestId, undefined, client);
    });
    // Delivery never changes the account-existence-neutral request response.
    // Normalize common DB-path latency as well as status/body. SMTP work happens
    // in the dispatcher, outside this response. No constant-time DB guarantee.
    await delay(Math.max(0, 250 - (performance.now() - started)));
    return emailAccepted;
  }
  async verify(raw: EmailVerify, requestId: string, bindUserId?: string): Promise<PlatformSession> {
    const input = emailVerifySchema.parse(raw);
    const proof = await this.accounts.pool.query("SELECT email FROM platform_email_intents WHERE token_hash=$1 AND purpose='verify' AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>clock_timestamp()", [digest(input.token)]);
    if (!proof.rows.length) throw new AccountError('UNAUTHORIZED');
    const email = proof.rows[0].email; const passwordHash = await hashPassword(input.password);
    return this.transaction(async client => {
      await this.lock(client, email);
      const result = await client.query("SELECT * FROM platform_email_intents WHERE token_hash=$1 AND purpose='verify' AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE", [digest(input.token)]);
      if (!result.rows.length) throw new AccountError('UNAUTHORIZED');
      if ((await client.query("SELECT 1 FROM platform_login_identities WHERE provider='email' AND subject=$1", [email])).rows.length) throw new AccountError('UNAUTHORIZED');
      const session = bindUserId
        ? await this.accounts.acceptVerifiedBinding({ provider: 'email', subject: email, userId: bindUserId }, requestId, client)
        : await this.accounts.acceptVerifiedLogin({ provider: 'email', subject: email, displayName: result.rows[0].display_name }, requestId, client);
      if (bindUserId && (await client.query('SELECT 1 FROM platform_email_credentials WHERE user_id=$1', [bindUserId])).rows.length) throw new AccountError('FORBIDDEN');
      await client.query('INSERT INTO platform_email_credentials(email,user_id,password_hash) VALUES($1,$2,$3)', [email, session.account.userId, passwordHash]);
      await client.query('UPDATE platform_email_intents SET consumed_at=clock_timestamp() WHERE id=$1', [result.rows[0].id]);
      await this.accounts.audit('email.verify', 'allowed', 'OK', requestId, { account: session.account, sessionId: session.sessionId }, client);
      return session;
    });
  }
  async login(raw: EmailLogin, requestId: string, ip: string): Promise<PlatformSession> {
    const input = emailLoginSchema.parse(raw); const email = normalizeEmail(input.email);
    if (!await emailReady(this.accounts.pool)) throw new AccountError('UNAVAILABLE');
    await this.accounts.rateLimit(ip, 'email-login-ip', 20); await this.accounts.rateLimit(email, 'email-login-address', 10);
    const found = await this.accounts.pool.query('SELECT password_hash FROM platform_email_credentials WHERE email=$1', [email]);
    const hash = found.rows[0]?.password_hash;
    if (!await verifyPassword(input.password, hash)) throw new AccountError('UNAUTHORIZED');
    return this.transaction(async client => {
      await this.lock(client, email);
      const current = await client.query('SELECT password_hash FROM platform_email_credentials WHERE email=$1 FOR UPDATE', [email]);
      if (current.rows[0]?.password_hash !== hash) throw new AccountError('UNAUTHORIZED');
      return this.accounts.acceptVerifiedLogin({ provider: 'email', subject: email, displayName: '邮箱用户' }, requestId, client);
    });
  }
  async reset(raw: EmailVerify, requestId: string): Promise<void> {
    const input = emailVerifySchema.parse(raw);
    const found = await this.accounts.pool.query("SELECT email FROM platform_email_intents WHERE token_hash=$1 AND purpose='reset' AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>clock_timestamp()", [digest(input.token)]);
    if (!found.rows.length) throw new AccountError('UNAUTHORIZED');
    const email = found.rows[0].email; const passwordHash = await hashPassword(input.password);
    await this.transaction(async client => {
      await this.lock(client, email);
      const proof = await client.query("SELECT id FROM platform_email_intents WHERE token_hash=$1 AND purpose='reset' AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE", [digest(input.token)]);
      if (!proof.rows.length) throw new AccountError('UNAUTHORIZED');
      const updated = await client.query("UPDATE platform_email_credentials c SET password_hash=$1,updated_at=clock_timestamp() FROM platform_users u WHERE c.email=$2 AND u.id=c.user_id AND u.status='active' RETURNING c.user_id", [passwordHash, email]);
      if (!updated.rows.length) throw new AccountError('UNAUTHORIZED');
      await client.query('UPDATE platform_sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1', [updated.rows[0].user_id]);
      await client.query('UPDATE platform_email_intents SET consumed_at=clock_timestamp() WHERE id=$1', [proof.rows[0].id]);
      await client.query("UPDATE platform_email_intents SET invalidated_at=clock_timestamp() WHERE email=$1 AND consumed_at IS NULL AND invalidated_at IS NULL", [email]);
      await this.accounts.audit('email.reset', 'allowed', 'OK', requestId, undefined, client);
    });
  }
  dispatch(): Promise<void> {
    if (this.dispatching) return this.dispatching;
    this.dispatching = this.deliverPending().finally(() => { this.dispatching = undefined; }); return this.dispatching;
  }
  private async deliverPending(): Promise<void> {
    if (!this.configuration || !await emailReady(this.accounts.pool)) return;
    await this.accounts.pool.query("UPDATE platform_email_outbox o SET state='superseded',encrypted_token=NULL FROM platform_email_intents i WHERE o.intent_id=i.id AND o.state='pending' AND (i.expires_at<=clock_timestamp() OR i.invalidated_at IS NOT NULL OR i.consumed_at IS NOT NULL)");
    for (let count = 0; count < 10; count++) {
      const claimed = await this.transaction(async client => {
        const result = await client.query("SELECT o.*,i.email,i.purpose FROM platform_email_outbox o JOIN platform_email_intents i ON i.id=o.intent_id WHERE o.state='pending' AND i.expires_at>clock_timestamp() AND i.invalidated_at IS NULL AND i.consumed_at IS NULL ORDER BY o.created_at FOR UPDATE OF o SKIP LOCKED LIMIT 1");
        if (!result.rows.length) return undefined;
        await client.query("UPDATE platform_email_outbox SET state='sending',attempted_at=clock_timestamp() WHERE intent_id=$1", [result.rows[0].intent_id]); return result.rows[0];
      });
      if (!claimed) return;
      let state: 'sent' | 'unknown' = 'unknown';
      try {
        const token = openToken(claimed.encrypted_token, this.configuration.encryptionKey, claimed.intent_id);
        await this.configuration.sender.send({ id: claimed.intent_id, email: claimed.email, purpose: claimed.purpose, token }); state = 'sent';
      } catch { /* The server may have accepted SMTP DATA before a network failure. Never automatically replay. */ }
      await this.transaction(async client => {
        await client.query('UPDATE platform_email_outbox SET state=$1,encrypted_token=NULL,completed_at=clock_timestamp() WHERE intent_id=$2', [state, claimed.intent_id]);
        await this.accounts.audit('email.delivery', state === 'sent' ? 'allowed' : 'denied', state.toUpperCase(), claimed.request_id, undefined, client);
      });
    }
  }
  async close(): Promise<void> { await this.dispatching?.catch(() => {}); this.configuration?.sender.close?.(); }
}
