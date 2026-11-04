import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { catalogReady } from '../catalog/migration.js';
import { gatewayReady } from './migration.js';
export class GatewayConflict extends Error {}
export class GatewayService {
  constructor(readonly pool: Pool) {}
  async saveSecret(providerId: string, secret: string | null, principal: Principal, requestId: string) {
    if (principal.account.role !== 'operator') throw new AccountError('FORBIDDEN');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN'); if (!await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      const actor = await client.query('SELECT role,status FROM platform_users WHERE id=$1 FOR SHARE', [principal.account.userId]);
      if (actor.rows[0]?.role !== 'operator' || actor.rows[0]?.status !== 'active') throw new AccountError('FORBIDDEN');
      if (!await catalogReady(client)) throw new AccountError('UNAVAILABLE');
      const provider = (await client.query('SELECT directory FROM platform_catalog_state WHERE singleton=true')).rows[0]?.directory;
      if (!provider?.providers?.some((p: { id: string }) => p.id === providerId)) throw new GatewayConflict('渠道不在当前目录；重新读取目录后核对。');
      if (secret === null) await client.query('DELETE FROM platform_gateway_secrets WHERE provider_id=$1', [providerId]);
      else {
        if (!/^[\x21-\x7e]{1,8192}$/.test(secret)) throw new GatewayConflict('上游凭据格式不受支持。');
        await client.query('INSERT INTO platform_gateway_secrets(provider_id,secret,updated_at) VALUES($1,$2,clock_timestamp()) ON CONFLICT(provider_id) DO UPDATE SET secret=EXCLUDED.secret,updated_at=clock_timestamp()', [providerId, secret]);
      }
      await new AccountService(this.pool).audit('gateway.secret', 'allowed', 'OK', requestId, principal, client);
      await client.query('COMMIT'); return { schemaVersion: 1 as const, providerId, configured: secret !== null };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async secretConfigured(client: Pool | PoolClient, providerId: string): Promise<boolean> {
    return ((await client.query('SELECT 1 FROM platform_gateway_secrets WHERE provider_id=$1', [providerId])).rowCount ?? 0) > 0;
  }
  async readSecret(providerId: string): Promise<string | undefined> {
    const row = (await this.pool.query('SELECT secret FROM platform_gateway_secrets WHERE provider_id=$1', [providerId])).rows[0];
    return row?.secret as string | undefined;
  }
  // Per-account, per-model token bucket counter. Unknown usage never becomes zero.
  async checkQuota(client: PoolClient, userId: string, modelKey: string, limit: number): Promise<void> {
    const bucket = Math.floor(Date.now() / 60000);
    const key = createHash('sha256').update('gateway:' + userId + ':' + modelKey).digest('hex');
    const row = (await client.query('INSERT INTO platform_gateway_quotas(key_hash,bucket,requests) VALUES($1,$2,1) ON CONFLICT(key_hash,bucket) DO UPDATE SET requests=platform_gateway_quotas.requests+1 RETURNING requests', [key, bucket])).rows[0];
    if (row.requests > limit) throw new GatewayConflict('网关限流：该账户此模型本分钟请求过多，稍后重试。');
  }
  async recordCall(client: Pool | PoolClient, row: { logicalId: string; attemptId: string; userId: string; providerId: string; modelId: string; endpoint: string; state: string; fallback: boolean; upstreamId?: string; requestId: string }) {
    // Only structured metadata; never request bodies, secrets or upstream payloads.
    await client.query('INSERT INTO platform_gateway_calls(logical_id,attempt_id,user_id,provider_id,model_id,endpoint,state,fallback,upstream_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(attempt_id) DO UPDATE SET state=EXCLUDED.state,upstream_id=EXCLUDED.upstream_id', [row.logicalId, row.attemptId, row.userId, row.providerId, row.modelId, row.endpoint, row.state, row.fallback, row.upstreamId ?? null, row.requestId]);
  }
  async calls(attemptId: string, principal: Principal) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); if (!await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      const row = (await client.query('SELECT * FROM platform_gateway_calls WHERE attempt_id=$1', [attemptId])).rows[0];
      if (!row) throw new GatewayConflict('网关调用不存在；核对调用标识。');
      const role = (await client.query('SELECT role,status FROM platform_users WHERE id=$1', [principal.account.userId])).rows[0];
      if (role?.status !== 'active' || row.user_id !== principal.account.userId && role.role !== 'operator') throw new AccountError('FORBIDDEN');
      await client.query('COMMIT');
      return { schemaVersion: 1 as const, logicalRequestId: row.logical_id as string, attemptId: row.attempt_id as string, providerId: row.provider_id as string, modelId: row.model_id as string, endpoint: row.endpoint as string, state: row.state as string, fallback: row.fallback as boolean, upstreamRequestId: row.upstream_id as string | null, requestId: row.request_id as string, createdAt: (row.created_at as Date).toISOString() };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
}
