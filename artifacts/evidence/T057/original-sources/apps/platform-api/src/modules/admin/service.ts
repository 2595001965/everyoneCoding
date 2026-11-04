import type { Pool } from 'pg';
import { fail, operationsPageSchema, operationsQuerySchema } from '@everyonecode/contracts';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { gatewayReady } from '../gateway/migration.js';
import { ledgerReady } from '../ledger/migration.js';

/** Read only diagnostic projections. No messages, secrets or raw provider payloads. */
export class OperationsService {
  constructor(private readonly pool: Pool) {}
  async read(input: unknown, principal: Principal, requestId: string) {
    const q = operationsQuerySchema.parse(input), client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const actor = await client.query("SELECT role FROM platform_users WHERE id=$1 AND status='active'", [principal.account.userId]);
      if (actor.rows[0]?.role !== 'operator') throw new AccountError('FORBIDDEN');
      if (q.kind === 'audit' && q.providerId) fail('INVALID_VALUE', '$.query', 'Unsupported filter or cursor');
      if (q.kind === 'requests' && (!await gatewayReady(client) || !await ledgerReady(client))) throw new AccountError('UNAVAILABLE');
      // Cursor resolution stays in PostgreSQL: timestamps retain microsecond precision.
      const table = q.kind === 'requests' ? 'platform_gateway_calls' : 'platform_audit';
      const key = q.kind === 'requests' ? 'attempt_id' : 'id';
      const args: unknown[] = [], conditions: string[] = [];
      if (q.beforeId) {
        const cursor = await client.query(`SELECT created_at,${key} FROM ${table} WHERE ${key}=$1`, [q.beforeId]);
        if (!cursor.rows.length) fail('INVALID_VALUE', '$.query', 'Unsupported filter or cursor');
        args.push(q.beforeId); conditions.push(`(r.created_at,r.${key}) < (SELECT created_at,${key} FROM ${table} WHERE ${key}=$${args.length})`);
      }
      if (q.userId) { args.push(q.userId); conditions.push(`r.${q.kind === 'requests' ? 'user_id' : 'actor_id'}=$${args.length}`); }
      if (q.providerId) { args.push(q.providerId); conditions.push(`r.provider_id=$${args.length}`); }
      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      const rows = q.kind === 'requests'
        ? (await client.query(`SELECT r.*,l.state AS ledger_state,l.charged::text,l.currency,l.price->>'id' AS price_id,
          EXISTS(SELECT 1 FROM platform_gateway_usage u WHERE u.call_id=r.attempt_id) AS usage_recorded,
          (SELECT jsonb_build_object('id',h.id,'state',h.state,'status',h.http_status) FROM platform_gateway_http_attempts h WHERE h.call_id=r.attempt_id ORDER BY h.started_at DESC,h.id DESC LIMIT 1) AS latest_http
          FROM platform_gateway_calls r LEFT JOIN platform_ledger_attempts l ON l.id=r.attempt_id${where}
          ORDER BY r.created_at DESC,r.attempt_id DESC LIMIT 51`, args)).rows
        : (await client.query(`SELECT r.* FROM platform_audit r${where} ORDER BY r.created_at DESC,r.id DESC LIMIT 51`, args)).rows;
      const page = rows.slice(0, 50);
      const result = operationsPageSchema.parse({ schemaVersion: 1, kind: q.kind, observedAt: new Date().toISOString(), next: rows.length > 50 ? page.at(-1)![key] : null,
        requests: q.kind === 'requests' ? page.map(r => ({ attemptId:r.attempt_id,logicalRequestId:r.logical_id,userId:r.user_id,providerId:r.provider_id,
          modelId:r.model_id,endpoint:r.endpoint,state:r.state,requestId:r.request_id,upstreamId:r.upstream_id,createdAt:r.created_at.toISOString(),updatedAt:r.updated_at.toISOString(),
          ledgerState:r.ledger_state,charged:r.charged,currency:r.currency,priceId:r.price_id,usageRecorded:r.usage_recorded,latestHttp:r.latest_http })) : [],
        events: q.kind === 'audit' ? page.map(r => ({id:r.id,requestId:r.request_id,actorId:r.actor_id,action:r.action,outcome:r.outcome,code:r.code,createdAt:r.created_at.toISOString()})) : [] });
      await new AccountService(this.pool).audit('operations.'+q.kind+'.read','allowed','OK',requestId,principal,client);
      await client.query('COMMIT'); return result;
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
}
