import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { stableIdSchema } from '@everyonecode/contracts';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { catalogReady } from '../catalog/migration.js';
import { gatewayReady } from './migration.js';
export class GatewayConflict extends Error {}
export class GatewayService {
  constructor(readonly pool: Pool, readonly masterKey = process.env.PLATFORM_GATEWAY_KEY) {}
  private key() {
    if (!this.masterKey || !/^[a-fA-F0-9]{64}$/.test(this.masterKey)) throw new GatewayConflict('服务端网关加密密钥不可用；调用未发出，检查服务端密钥注入。');
    return Buffer.from(this.masterKey, 'hex');
  }
  async saveSecret(providerId: string, secret: string | null, principal: Principal, requestId: string) {
    stableIdSchema.parse(providerId); stableIdSchema.parse(requestId);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN'); if (!await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      const actor = (await client.query('SELECT role,status FROM platform_users WHERE id=$1 FOR SHARE', [principal.account.userId])).rows[0];
      if (actor?.role !== 'operator' || actor.status !== 'active') throw new AccountError('FORBIDDEN');
      if (!await catalogReady(client)) throw new AccountError('UNAVAILABLE');
      const directory = (await client.query('SELECT directory FROM platform_catalog_state WHERE singleton=true')).rows[0]?.directory;
      if (!directory?.providers?.some((p: { id: string }) => p.id === providerId)) throw new GatewayConflict('渠道不在当前目录；重新读取目录后核对。');
      if (secret === null) await client.query('DELETE FROM platform_gateway_secrets WHERE provider_id=$1', [providerId]);
      else {
        if (!/^[\x21-\x7e]{1,4096}$/.test(secret)) throw new GatewayConflict('上游凭据格式不受支持。');
        const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key(), iv);
        cipher.setAAD(Buffer.from(providerId));
        const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
        const envelope = 'enc:v1:' + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
        await client.query('INSERT INTO platform_gateway_secrets(provider_id,secret) VALUES($1,$2) ON CONFLICT(provider_id) DO UPDATE SET secret=EXCLUDED.secret,updated_at=clock_timestamp()', [providerId, envelope]);
      }
      await new AccountService(this.pool).audit('gateway.secret', 'allowed', 'OK', requestId, principal, client);
      await client.query('COMMIT'); return { schemaVersion: 1 as const, providerId, configured: secret !== null };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async readSecret(client: PoolClient, providerId: string): Promise<string | undefined> {
    const row = (await client.query('SELECT secret FROM platform_gateway_secrets WHERE provider_id=$1', [providerId])).rows[0];
    if (!row) return undefined;
    if (!String(row.secret).startsWith('enc:v1:')) throw new GatewayConflict('旧网关凭据需要运营重新配置为加密凭据；保留原数据库。');
    try {
      const data = Buffer.from(row.secret.slice(7), 'base64'), cipher = createDecipheriv('aes-256-gcm', this.key(), data.subarray(0,12));
      cipher.setAAD(Buffer.from(providerId)); cipher.setAuthTag(data.subarray(12,28));
      return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
    } catch { throw new GatewayConflict('网关凭据无法解密；保存数据库并核对服务端密钥，不自动重置。'); }
  }
  async checkQuota(client: PoolClient, userId: string, modelKey: string, requests: number, tokens: number, tokenLimit: number) {
    const bucket = Math.floor(Date.now() / 60000), key = createHash('sha256').update('gateway:' + userId + ':' + modelKey).digest('hex');
    const row = (await client.query('INSERT INTO platform_gateway_quotas(key_hash,bucket,requests,tokens) VALUES($1,$2,1,$3) ON CONFLICT(key_hash,bucket) DO UPDATE SET requests=platform_gateway_quotas.requests+1,tokens=platform_gateway_quotas.tokens+EXCLUDED.tokens RETURNING requests,tokens', [key, bucket, tokens])).rows[0];
    if (row.requests > requests || Number(row.tokens) > tokenLimit) throw new AccountError('RATE_LIMITED');
  }
  async calls(principal: Principal, attemptId?: string, logicalId?: string) {
    if (attemptId) stableIdSchema.parse(attemptId); if (logicalId) stableIdSchema.parse(logicalId);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); if (!await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      const row = (await client.query('SELECT * FROM platform_gateway_calls WHERE ($1::uuid IS NULL OR attempt_id=$1) AND ($2::uuid IS NULL OR logical_id=$2) AND ($1::uuid IS NOT NULL OR user_id=$3) ORDER BY created_at DESC LIMIT 1', [attemptId ?? null, logicalId ?? null, principal.account.userId])).rows[0];
      if (!row) throw new GatewayConflict('网关调用不存在；核对原逻辑请求标识。');
      const role = (await client.query('SELECT role,status FROM platform_users WHERE id=$1', [principal.account.userId])).rows[0];
      if (role?.status !== 'active' || row.user_id !== principal.account.userId && role.role !== 'operator') throw new AccountError('FORBIDDEN');
      const attempts = (await client.query('SELECT id,state,http_status,upstream_id,response_id FROM platform_gateway_http_attempts WHERE call_id=$1 ORDER BY started_at,id', [row.attempt_id])).rows;
      const ledger = (await client.query('SELECT state,charged,price FROM platform_ledger_attempts WHERE id=$1', [row.attempt_id])).rows[0];
      const saved = (await client.query('SELECT usage FROM platform_gateway_usage WHERE call_id=$1', [row.attempt_id])).rows[0];
      const supplier = (await client.query('SELECT usage FROM platform_gateway_supplier_usage WHERE call_id=$1', [row.attempt_id])).rows[0];
      await client.query('COMMIT');
      return { schemaVersion: 1 as const, logicalRequestId: row.logical_id, attemptId: row.attempt_id, model: row.model, state: row.state,
        fallback: row.fallback, upstreamRequestId: row.upstream_id, createdAt: row.created_at.toISOString(), deadline: row.deadline?.toISOString() ?? null,
        upstreamReference: saved?.usage?.upstreamReference ?? null, usage: supplier?.usage ?? saved?.usage ?? null,
        attempts, settlement: { status: ledger?.state ?? 'unknown', charged: ledger?.charged ?? null, priceId: ledger?.price?.id ?? null } };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
}
