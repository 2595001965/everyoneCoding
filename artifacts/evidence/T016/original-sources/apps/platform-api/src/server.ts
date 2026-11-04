import Fastify from 'fastify';
import pg from 'pg';
import { createHealth } from '@everyonecode/engineering';
import { toContractError } from '@everyonecode/contracts';
import { executeInspectionCommand } from '@everyonecode/domain';
import { randomUUID } from 'node:crypto';
import { ContractValidationError, object, platformAuditSchema, refreshSessionSchema, stableIdSchema } from '@everyonecode/contracts';
import { AccountError, AccountService, type Principal } from './accounts/service.js';
import { accountsReady } from './accounts/migration.js';
import type { FastifyRequest } from 'fastify';

export function createServer(databaseUrl?: string) {
  const server = Fastify({ logger: false, bodyLimit: 16384, requestIdHeader: false, genReqId: () => randomUUID(), trustProxy: false });
  server.post('/contracts/inspect', { bodyLimit: 1100000 }, async (request, reply) => {
    try { return executeInspectionCommand(request.body); }
    catch (error) { return reply.code(400).send(toContractError(error)); }
  });
  const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2500, query_timeout: 5000, max: 5 }) : undefined;
  const accounts = pool ? new AccountService(pool) : undefined;
  const principals = new WeakMap<FastifyRequest, Principal>();
  server.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/v1/')) return;
    reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff');
    if (!accounts) return reply.code(503).send({ schemaVersion: 1, requestId: request.id, code: 'UNAVAILABLE', message: '账户服务尚未配置。', recovery: '配置测试数据库并执行账户迁移后重试。' });
    if (!await accountsReady(pool!)) throw new AccountError('UNAVAILABLE');
    // Separate refresh budget; persisted PostgreSQL counters are shared by API workers.
    await accounts.rateLimit(request.ip, request.url.split('?')[0] === '/v1/session/refresh' ? 'refresh' : 'account', request.url.split('?')[0] === '/v1/session/refresh' ? 20 : 120);
  });
  server.setErrorHandler(async (error, request, reply) => {
    const invalid = error instanceof ContractValidationError || (error as { statusCode?: number }).statusCode === 400 || (error as { statusCode?: number }).statusCode === 413;
    const code = error instanceof AccountError ? error.code : invalid ? 'INVALID_REQUEST' : 'UNAVAILABLE';
    const status = { INVALID_REQUEST: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, RATE_LIMITED: 429, UNAVAILABLE: 503 }[code];
    if (code === 'RATE_LIMITED') reply.header('retry-after', '60');
    // Only structured action/code/IDs are persisted. Never request bodies, tokens or driver errors.
    if (request.url.startsWith('/v1/') && accounts) {
      try { await accounts.audit('api', 'denied', code, request.id, principals.get(request)); }
      catch { /* Database outage must remain a safe 503; no raw error is logged. */ }
    }
    return reply.code(status).send({ schemaVersion: 1, requestId: request.id, code,
      message: code === 'UNAUTHORIZED' ? '登录态失效或刷新凭据已使用。' : code === 'FORBIDDEN' ? '当前账户无权执行此操作。' : code === 'INVALID_REQUEST' ? '请求格式不受支持。' : code === 'RATE_LIMITED' ? '请求过于频繁。' : '账户服务暂不可用。',
      recovery: code === 'UNAUTHORIZED' ? '通过已验证的登录方式重新登录；不要重复提交旧刷新凭据。' : code === 'FORBIDDEN' ? '使用自己的账户范围；管理员操作需要运营角色。' : code === 'INVALID_REQUEST' ? '按版本 1 契约修正字段后重试。' : code === 'RATE_LIMITED' ? '等待一分钟后重试。' : '检查数据库、迁移和服务状态后重新读取结果。' });
  });
  async function authorize(request: FastifyRequest): Promise<Principal> {
    const bearer = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
    if (!bearer || !accounts) throw new AccountError('UNAUTHORIZED');
    const principal = await accounts.authenticate(bearer[1]!); principals.set(request, principal); return principal;
  }
  server.post('/v1/session/refresh', async request => {
    const input = refreshSessionSchema.parse(request.body);
    return accounts!.refresh(input.refreshToken, request.id);
  });
  server.post('/v1/session/logout', async (request, reply) => {
    const principal = await authorize(request);
    if (request.body !== undefined) object({}).parse(request.body);
    await accounts!.logout(principal, request.id); return reply.code(204).send();
  });
  server.get('/v1/account/me', async request => {
    const principal = await authorize(request); await accounts!.audit('account.read', 'allowed', 'OK', request.id, principal); return principal.account;
  });
  server.get('/v1/account/users/:userId', async request => {
    const principal = await authorize(request); const id = stableIdSchema.parse((request.params as { userId: string }).userId);
    if (id !== principal.account.userId) throw new AccountError('FORBIDDEN');
    await accounts!.audit('account.read', 'allowed', 'OK', request.id, principal); return principal.account;
  });
  server.get('/v1/admin/audit', async request => {
    const principal = await authorize(request); if (principal.account.role !== 'operator') throw new AccountError('FORBIDDEN');
    await accounts!.audit('audit.read', 'allowed', 'OK', request.id, principal);
    const result = await pool!.query('SELECT id,request_id,action,outcome,code,created_at FROM platform_audit ORDER BY created_at DESC,id LIMIT 100');
    return platformAuditSchema.parse({ schemaVersion: 1, events: result.rows.map(row => ({ id: row.id, requestId: row.request_id, action: row.action, outcome: row.outcome, code: row.code, createdAt: row.created_at.toISOString() })) });
  });
  pool?.on('error', () => { console.error('Platform database connection lost; readiness check will report failure.'); });
  server.get('/health/live', async () => createHealth('platform-api', [{ name: '平台 API 进程', status: 'passed', detail: `Fastify 5.12.5 · Node ${process.versions.node}` }]));
  server.get('/health/ready', async (_request, reply) => {
    if (!pool) return reply.code(503).send(createHealth('platform-api', [{ name: 'PostgreSQL', status: 'unavailable', detail: '未配置 PLATFORM_DATABASE_URL。请注入已授权测试库连接后重启服务。' }]));
    try {
      await pool.query('SELECT 1');
      const ready = await accountsReady(pool);
      return reply.code(ready ? 200 : 503).send(createHealth('platform-api', [{ name: 'PostgreSQL 账户迁移', status: ready ? 'passed' : 'failed', detail: ready ? '实际连接与账户 v1 迁移校验通过；账本另行验收。' : '账户迁移版本不匹配，请保存数据库并执行对应迁移。' }]));
    } catch { return reply.code(503).send(createHealth('platform-api', [{ name: 'PostgreSQL', status: 'failed', detail: '数据库连接或账户迁移查询失败。请检查测试库地址、权限、网络及账户迁移后重试。' }])); }
  });
  server.addHook('onClose', async () => { await pool?.end(); });
  return server;
}
