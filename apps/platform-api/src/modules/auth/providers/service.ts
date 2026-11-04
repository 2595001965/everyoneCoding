import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { oauthCallbackSchema, oauthCancelSchema, oauthStartSchema,
  type OAuthProvider, type OAuthStart, type OAuthCallback } from '@everyonecode/contracts';
import { AccountError, AccountService } from '../../../accounts/service.js';
import { oauthReady } from './migration.js';

// Server-side (confidential client) authorization-code flow for both providers:
// Google OIDC (openid email profile) and GitHub OAuth (read:user user:email).
// Client secrets stay server-side. PKCE is defined for public clients; this
// service runs as a confidential web client and authenticates the token
// exchange with client_secret, so no PKCE verifier is persisted or required.
export interface OAuthIdentity { subject: string; displayName: string }
export interface OAuthTransport {
  exchangeCode(provider: OAuthProvider, config: OAuthProviderConfig, code: string, redirectUri: string): Promise<{ accessToken: string }>;
  fetchIdentity(provider: OAuthProvider, accessToken: string): Promise<OAuthIdentity>;
}
export interface OAuthProviderConfig { clientId: string; clientSecret: string; redirectUri: string; authorizationEndpoint: string; scope: string }
export interface OAuthConfiguration { google?: OAuthProviderConfig; github?: OAuthProviderConfig; transport: OAuthTransport }

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const subjectOf = (provider: OAuthProvider, raw: string) => `${provider}:${raw.trim()}`;

export class ProviderConflict extends Error {
  constructor(readonly ownerUserId?: string) { super('IDENTITY_CONFLICT'); }
}

export class OAuthService {
  constructor(readonly accounts: AccountService, readonly configuration?: OAuthConfiguration) {}
  private config(provider: OAuthProvider): OAuthProviderConfig {
    const found = this.configuration?.[provider];
    if (!found || !found.clientId || !found.clientSecret || !found.redirectUri) throw new AccountError('UNAVAILABLE');
    return found;
  }
  async start(provider: OAuthProvider, raw: OAuthStart, bindUserId?: string): Promise<{ state: string; authorizationUrl: string; expiresAt: string }> {
    const input = oauthStartSchema.parse(raw);
    if (input.purpose === 'bind' && !bindUserId) throw new AccountError('UNAUTHORIZED');
    if (!await oauthReady(this.accounts.pool)) throw new AccountError('UNAVAILABLE');
    const configured = this.config(provider);
    await this.accounts.rateLimit((bindUserId ?? 'anonymous') + ':' + provider, 'oauth-start', 20);
    const state = token();
    const redirectUri = input.redirectUri ?? configured.redirectUri;
    if (!redirectUri) throw new AccountError('UNAVAILABLE');
    const params = new URLSearchParams({ client_id: configured.clientId, redirect_uri: redirectUri,
      response_type: 'code', scope: configured.scope, state });
    const result = await this.accounts.pool.query(
      "INSERT INTO platform_oauth_transactions(id,provider,purpose,state_hash,redirect_uri,bind_user_id,expires_at) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,clock_timestamp()+interval '10 minutes') RETURNING expires_at",
      [provider, input.purpose, digest(state), redirectUri, bindUserId ?? null]);
    return { state, authorizationUrl: configured.authorizationEndpoint + '?' + params.toString(), expiresAt: result.rows[0].expires_at.toISOString() };
  }
  async cancel(provider: OAuthProvider, raw: { schemaVersion: 1; state: string }): Promise<void> {
    const input = oauthCancelSchema.parse(raw);
    if (!await oauthReady(this.accounts.pool)) throw new AccountError('UNAVAILABLE');
    const updated = await this.accounts.pool.query(
      "UPDATE platform_oauth_transactions SET state='cancelled',finished_at=clock_timestamp() WHERE provider=$1 AND state_hash=$2 AND state='pending' AND expires_at>clock_timestamp()",
      [provider, digest(input.state)]);
    if (!updated.rowCount) throw new AccountError('UNAUTHORIZED');
  }
  private async consume(provider: OAuthProvider, parsed: OAuthCallback, client: PoolClient) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['oauth', provider, digest(parsed.state)])]);
    // Expiry and the one-time transition share the authoritative DB clock and
    // row update. Node/DB clock skew or waiting for another state operation
    // cannot turn an expired/cancelled/consumed proof into a usable callback.
    const consumed = await client.query("UPDATE platform_oauth_transactions SET state='consumed',finished_at=clock_timestamp() WHERE provider=$1 AND state_hash=$2 AND state='pending' AND expires_at>clock_timestamp() RETURNING id,purpose,redirect_uri,bind_user_id", [provider, digest(parsed.state)]);
    const row = consumed.rows[0];
    if (!row) throw new AccountError('UNAUTHORIZED');
    return row as { id: string; purpose: 'login' | 'bind'; redirect_uri: string; bind_user_id: string | null };
  }
  async callback(provider: OAuthProvider, raw: OAuthCallback, requestId: string) {
    const input = oauthCallbackSchema.parse(raw);
    if (!await oauthReady(this.accounts.pool)) throw new AccountError('UNAVAILABLE');
    const configured = this.config(provider);
    const transport = this.configuration!.transport;
    const client = await this.accounts.pool.connect();
    let proof: { purpose: 'login' | 'bind'; redirect_uri: string; bind_user_id: string | null };
    try {
      await client.query('BEGIN');
      proof = await this.consume(provider, input, client);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    // Token exchange happens only after the one-time state is consumed, so a
    // replayed/tampered callback can never exchange twice, even when the
    // provider call fails or times out. Cancelled transactions create no account.
    const redirectUri = input.redirectUri ?? proof.redirect_uri ?? configured.redirectUri;
    const { accessToken } = await transport.exchangeCode(provider, configured, input.code, redirectUri).catch(() => { throw new AccountError('UNAVAILABLE'); });
    const identity = await transport.fetchIdentity(provider, accessToken).catch(() => { throw new AccountError('UNAVAILABLE'); });
    if (!identity.subject || !identity.displayName || identity.displayName.length > 100) throw new AccountError('UNAUTHORIZED');
    const subject = subjectOf(provider, identity.subject);
    if (proof.purpose === 'login') {
      // First login auto-registers via T007; repeat login reuses the account.
      // Equal email addresses never merge: only provider+subject maps.
      return { kind: 'session' as const, session: await this.accounts.acceptVerifiedLogin({ provider, subject, displayName: identity.displayName.slice(0, 100) }, requestId) };
    }
    if (!proof.bind_user_id) throw new AccountError('UNAUTHORIZED');
    return { kind: 'bind' as const, ...(await this.bind(provider, subject, proof.bind_user_id, requestId)) };
  }
  private async bind(provider: OAuthProvider, subject: string, userId: string, requestId: string): Promise<{ status: 'bound' | 'already_bound' }> {
    const current = await this.accounts.pool.query("SELECT status FROM platform_users WHERE id=$1", [userId]);
    if (!current.rows.length || current.rows[0].status !== 'active') throw new AccountError('UNAUTHORIZED');
    const bound = await this.accounts.pool.query('SELECT user_id FROM platform_login_identities WHERE provider=$1 AND subject=$2', [provider, subject]);
    if (bound.rows.length && bound.rows[0].user_id !== userId) throw new ProviderConflict(bound.rows[0].user_id);
    if (bound.rows.length) return { status: 'already_bound' };
    const inserted = await this.accounts.pool.query(
      'INSERT INTO platform_login_identities(id,provider,subject,user_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING user_id',
      [randomUUID(), provider, subject, userId]);
    if (!inserted.rows.length) {
      const owner = await this.accounts.pool.query('SELECT user_id FROM platform_login_identities WHERE provider=$1 AND subject=$2', [provider, subject]);
      if (owner.rows[0]?.user_id !== userId) throw new ProviderConflict(owner.rows[0]?.user_id);
      return { status: 'already_bound' };
    }
    await this.accounts.audit('oauth.bind', 'allowed', 'OK', requestId, undefined);
    return { status: 'bound' };
  }
}

export function oauthConfiguration(env: NodeJS.ProcessEnv, transport: OAuthTransport): OAuthConfiguration | undefined {
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET,
        redirectUri: env.GOOGLE_REDIRECT_URI, authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', scope: 'openid email profile' }
    : undefined;
  const github = env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.GITHUB_REDIRECT_URI
    ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET,
        redirectUri: env.GITHUB_REDIRECT_URI, authorizationEndpoint: 'https://github.com/login/oauth/authorize', scope: 'read:user user:email' }
    : undefined;
  if (!google && !github) return undefined;
  return { google, github, transport };
}

// Real provider HTTP against current official endpoints. Used in production;
// contract tests inject an explicit local double and never claim real OAuth.
export function realOAuthTransport(timeoutMs = 15000): OAuthTransport {
  async function withTimeout<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
    try { return await operation(controller.signal); } finally { clearTimeout(timer); }
  }
  return {
    async exchangeCode(provider, config, code, redirectUri) {
      return withTimeout(async signal => {
        const url = provider === 'google' ? 'https://oauth2.googleapis.com/token' : 'https://github.com/login/oauth/access_token';
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({ grant_type: provider === 'google' ? 'authorization_code' : '', client_id: config.clientId,
            client_secret: config.clientSecret, code, redirect_uri: redirectUri }).toString(), signal });
        if (!response.ok) throw new Error('token exchange failed');
        const payload = await response.json() as { access_token?: string; error?: string };
        if (!payload.access_token) throw new Error('token exchange denied');
        return { accessToken: payload.access_token };
      });
    },
    async fetchIdentity(provider, accessToken) {
      return withTimeout(async signal => {
        if (provider === 'google') {
          const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: 'Bearer ' + accessToken }, signal });
          if (!response.ok) throw new Error('identity fetch failed');
          const payload = await response.json() as { sub?: string; name?: string; email?: string };
          if (!payload.sub) throw new Error('identity missing subject');
          return { subject: payload.sub, displayName: (payload.name || payload.email || 'Google 用户').slice(0, 100) };
        }
        const response = await fetch('https://api.github.com/user', { headers: { authorization: 'Bearer ' + accessToken, accept: 'application/vnd.github+json', 'user-agent': 'EveryoneCode/1.0' }, signal });
        if (!response.ok) throw new Error('identity fetch failed');
        const payload = await response.json() as { id?: number; login?: string; name?: string };
        if (!payload.id) throw new Error('identity missing subject');
        return { subject: String(payload.id), displayName: (payload.name || payload.login || 'GitHub 用户').slice(0, 100) };
      });
    }
  };
}
