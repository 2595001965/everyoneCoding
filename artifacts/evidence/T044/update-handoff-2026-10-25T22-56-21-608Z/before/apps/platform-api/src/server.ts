import {BudgetService} from './modules/budget/service.js';
import Fastify from 'fastify';
import pg from 'pg';
import { createHealth } from '@everyonecode/engineering';
import { toContractError } from '@everyonecode/contracts';
import { executeInspectionCommand } from '@everyonecode/domain';
import { randomUUID } from 'node:crypto';
import { accountUnbindSchema, ContractValidationError, integer, ledgerCurrencySchema, literal, object, optional, platformAuditSchema, refreshSessionSchema, stableIdSchema, text, union } from '@everyonecode/contracts';
import { AccountError, AccountService, IdentityConflictError, type Principal } from './accounts/service.js';
import { accountsReady } from './accounts/migration.js';
import type { FastifyRequest } from 'fastify';
import { emailRegisterSchema, emailRequestSchema, emailVerifySchema, emailLoginSchema } from '@everyonecode/contracts';
import { EmailAuthService } from './auth/service.js';
import { emailReady } from './auth/migration.js';
import type { EmailConfiguration } from './auth/mail.js';
import { OAuthService, ProviderConflict, type OAuthConfiguration } from './modules/auth/providers/service.js';
import { oauthReady } from './modules/auth/providers/migration.js';
import { oauthCallbackSchema, oauthCancelSchema, oauthStartSchema, oauthResultSchema } from '@everyonecode/contracts';
import { WechatAuthService } from './modules/auth/providers/wechat/service.js';
import { type WechatConfiguration, type WechatFetch } from './modules/auth/providers/wechat/client.js';
import { wechatReady } from './modules/auth/providers/wechat/migration.js';
import { wechatStartSchema, wechatCallbackSchema } from '@everyonecode/contracts';
import { CatalogConflict, CatalogService } from './modules/catalog/service.js';
import { PricingService } from './modules/pricing/service.js';
import { LedgerConflict, LedgerService } from './modules/ledger/service.js';
import { GatewayService, GatewayConflict } from './modules/gateway/service.js';
import { gatewayReady } from './modules/gateway/migration.js';
import { GatewayRunner } from './modules/gateway/invoke.js';
import { OperationsService } from './modules/admin/service.js';
import { portalOverviewSchema } from '@everyonecode/contracts';

export function createServer(databaseUrl?: string, emailConfiguration?: EmailConfiguration, oauthConfiguration?: OAuthConfiguration, wechatConfigurationValue?: WechatConfiguration, wechatTransport?: WechatFetch) {
  const server = Fastify({ logger: false, bodyLimit: 16384, requestIdHeader: false, genReqId: () => randomUUID(), trustProxy: false });
  server.post('/contracts/inspect', { bodyLimit: 1100000 }, async (request, reply) => {
    try { return executeInspectionCommand(request.body); }
    catch (error) { return reply.code(400).send(toContractError(error)); }
  });
  const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2500, query_timeout: 5000, max: 5 }) : undefined;
  const accounts = pool ? new AccountService(pool) : undefined;
  const catalog = pool ? new CatalogService(pool) : undefined;
  const pricing = catalog ? new PricingService(catalog) : undefined;
  const ledger = pool ? new LedgerService(pool) : undefined;
  const gateway = pool ? new GatewayService(pool) : undefined;
  const operations = pool ? new OperationsService(pool) : undefined;
  const emailAuth = accounts ? new EmailAuthService(accounts, emailConfiguration) : undefined;
  const oauth = accounts ? new OAuthService(accounts, oauthConfiguration) : undefined;
  const wechatAuth = accounts ? new WechatAuthService(accounts, wechatConfigurationValue, wechatTransport) : undefined;
  let mailTimer: ReturnType<typeof setInterval> | undefined;
  server.addHook('onReady', async () => {
    if (emailConfiguration && emailAuth) {
      mailTimer = setInterval(() => { void emailAuth.dispatch().catch(() => { /* Durable state remains for recovery. */ }); }, 1000);
      mailTimer.unref();
    }
  });
  const principals = new WeakMap<FastifyRequest, Principal>();
  server.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/v1/')) return;
    reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff');
    if (!accounts) return reply.code(503).send({ schemaVersion: 1, requestId: request.id, code: 'UNAVAILABLE', message: '账户服务尚未配置。', recovery: '配置测试数据库并执行账户迁移后重试。' });
    if (!await accountsReady(pool!)) throw new AccountError('UNAVAILABLE');
    if (request.url.startsWith('/v1/auth/email/') && !await emailReady(pool!)) throw new AccountError('UNAVAILABLE');
    if ((request.url.startsWith('/v1/auth/google/') || request.url.startsWith('/v1/auth/github/')) && !await oauthReady(pool!)) throw new AccountError('UNAVAILABLE');
    if (request.url.startsWith('/v1/auth/wechat/') && !await wechatReady(pool!)) throw new AccountError('UNAVAILABLE');
    // Separate refresh budget; persisted PostgreSQL counters are shared by API workers.
    await accounts.rateLimit(request.ip, request.url.split('?')[0] === '/v1/session/refresh' ? 'refresh' : 'account', request.url.split('?')[0] === '/v1/session/refresh' ? 20 : 120);
  });
  server.setErrorHandler(async (error, request, reply) => {
    if (error instanceof LedgerConflict) return reply.code(409).send({ schemaVersion: 1, requestId: request.id, code: 'INVALID_REQUEST', message: error.message, recovery: '保留原幂等键与草稿，读取余额、流水和调用凭证核对实际结果；不要盲目重复入账或释放。' });
    if (error instanceof GatewayConflict) return reply.code(409).send({ schemaVersion: 1, requestId: request.id, code: 'INVALID_REQUEST', message: error.message, recovery: '读取原网关调用（逻辑请求标识/attemptId）与费用凭证核对实际结果；核对渠道凭据、目录版本与预算后再决定是否重试，不要盲目重放同一逻辑请求。' });
    if (error instanceof CatalogConflict) return reply.code(409).send({ schemaVersion: 1, requestId: request.id, code: 'INVALID_REQUEST', message: error.message, recovery: '重新读取目录版本，核对已发布价格与草稿后再提交。' });
    const invalid = error instanceof ContractValidationError || (error as { statusCode?: number }).statusCode === 400 || (error as { statusCode?: number }).statusCode === 413;
    const code = error instanceof AccountError ? error.code : invalid ? 'INVALID_REQUEST' : 'UNAVAILABLE';
    const status = { INVALID_REQUEST: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, RATE_LIMITED: 429, UNAVAILABLE: 503 }[code];
    if (code === 'RATE_LIMITED') reply.header('retry-after', '60');
    // Only structured action/code/IDs are persisted. Never request bodies, tokens or driver errors.
    if (request.url.startsWith('/v1/') && accounts) {
      try { await accounts.audit('api', 'denied', code, request.id, principals.get(request)); }
      catch { /* Database outage must remain a safe 503; no raw error is logged. */ }
    }
    if (request.url.startsWith('/v1/auth/wechat/')) return reply.code(status).send({ schemaVersion: 1, requestId: request.id, code,
      message: code === 'UNAUTHORIZED' ? '微信授权已失效、已取消或已使用。' : code === 'RATE_LIMITED' ? '微信授权请求过于频繁。' : code === 'INVALID_REQUEST' ? '微信授权请求格式不受支持。' : '微信授权服务暂不可用。',
      recovery: code === 'RATE_LIMITED' ? '等待一分钟后重试。' : code === 'INVALID_REQUEST' ? '重新发起授权，并使用微信返回的 code 和原始 state。' : '先查询事务状态；结果未知时不要重复提交旧回调。核对微信网站应用配置、数据库与迁移后重新发起授权。' });
    if (request.url.startsWith('/v1/auth/email/') || request.url.startsWith('/v1/auth/google/') || request.url.startsWith('/v1/auth/github/')) return reply.code(status).send({ schemaVersion: 1, requestId: request.id, code,
      message: code === 'UNAUTHORIZED' ? '邮箱或密码无效，或链接已过期、已使用或已被重新申请替代。' : code === 'RATE_LIMITED' ? '请求过于频繁。' : code === 'INVALID_REQUEST' ? '邮箱、密码或请求格式不受支持。' : '邮箱服务暂不可用。',
      recovery: code === 'UNAUTHORIZED' ? '核对登录信息；第三方授权过期、已使用、已取消或被篡改时重新发起授权。' : code === 'RATE_LIMITED' ? '等待一分钟后再试。' : code === 'INVALID_REQUEST' ? '使用有效邮箱和 15～128 字符密码，按版本 1 契约提交。' : '检查邮件与第三方应用配置、数据库及迁移；不要盲目重放未知结果。' });
    return reply.code(status).send({ schemaVersion: 1, requestId: request.id, code,
      message: code === 'UNAUTHORIZED' ? '登录态失效或刷新凭据已使用。' : code === 'FORBIDDEN' ? '当前账户无权执行此操作。' : code === 'INVALID_REQUEST' ? '请求格式不受支持。' : code === 'RATE_LIMITED' ? '请求过于频繁。' : '账户服务暂不可用。',
      recovery: code === 'UNAUTHORIZED' ? '通过已验证的登录方式重新登录；不要重复提交旧刷新凭据。' : code === 'FORBIDDEN' ? '使用自己的账户范围；管理员操作需要运营角色。' : code === 'INVALID_REQUEST' ? '按版本 1 契约修正字段后重试。' : code === 'RATE_LIMITED' ? '等待一分钟后重试。' : '检查数据库、迁移和服务状态后重新读取结果。' });
  });
  async function authorize(request: FastifyRequest): Promise<Principal> {
    const bearer = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
    if (!bearer || !accounts) throw new AccountError('UNAUTHORIZED');
    const principal = await accounts.authenticate(bearer[1]!); principals.set(request, principal); return principal;
  }
  async function bearerOf(request: FastifyRequest): Promise<string> {
    const bearer = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
    if (!bearer) throw new AccountError('UNAUTHORIZED'); return bearer[1]!;
  }
  server.get('/catalog/v1', async (request, reply) => {
    reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff');
    if (!catalog || !accounts || !await accountsReady(pool!)) throw new AccountError('UNAVAILABLE'); await accounts.rateLimit(request.ip, 'catalog', 120); return catalog.read();
  });
  server.get('/v1/admin/catalog', async request => {
    const principal = await authorize(request); if (principal.account.role !== 'operator') throw new AccountError('FORBIDDEN');
    await accounts!.audit('catalog.read', 'allowed', 'OK', request.id, principal); return catalog!.read();
  });
  server.get('/v1/admin/operations', async request => operations!.read({ ...request.query as Record<string, unknown> }, await authorize(request), request.id));
  server.get('/v1/usage/statistics',async request=>new BudgetService(pool!).statistics(await authorize(request),{groupBy:'date',...request.query as Record<string,unknown>}));
  server.get('/v1/usage/budgets',async request=>{object({}).parse({...request.query as Record<string,unknown>});return new BudgetService(pool!).read(await authorize(request));});
  server.post('/v1/usage/budgets',async request=>new BudgetService(pool!).save(request.body,await authorize(request),request.id));
  server.get('/v1/portal', async request => {
    object({}).parse({ ...request.query as Record<string, unknown> });
    const principal=await authorize(request);
    const [bindings,directory]=await Promise.all([accounts!.bindings(principal),catalog!.read()]);
    return portalOverviewSchema.parse({schemaVersion:1,account:principal.account,bindings,catalog:directory});
  });
  server.post('/v1/admin/catalog', { bodyLimit: 100000 }, async request => catalog!.mutate(request.body, await authorize(request), request.id));
  const ledgerQuery = object({ userId: optional(stableIdSchema), currency: ledgerCurrencySchema, beforeEntry: optional(integer(1)), beforeAttempt: optional(integer(1)) });
  server.get('/v1/ledger', async request => {
    const principal = await authorize(request), raw = request.query as Record<string, unknown>;
    const q = ledgerQuery.parse({ ...raw, ...(raw.beforeEntry ? { beforeEntry: Number(raw.beforeEntry) } : {}), ...(raw.beforeAttempt ? { beforeAttempt: Number(raw.beforeAttempt) } : {}) });
    return ledger!.read(q.userId ?? principal.account.userId, q.currency, principal, q.beforeEntry, q.beforeAttempt);
  });
  server.get('/v1/ledger/receipts/:attemptId', async request => ledger!.receipt(stableIdSchema.parse((request.params as { attemptId: string }).attemptId), await authorize(request)));
  server.post('/v1/admin/ledger/adjust', async request => ledger!.adjust(request.body, await authorize(request), request.id));
  server.post('/v1/admin/ledger/release', async request => ledger!.release(request.body, await authorize(request), request.id));
  server.post('/v1/pricing/quote', { bodyLimit: 100000 }, async request => { await authorize(request); return pricing!.quote(request.body); });
  server.post('/v1/admin/pricing/sync', { bodyLimit: 10000 }, async request => {
    const principal = await authorize(request), controller = new AbortController();
    const abort = () => controller.abort(); request.raw.once('aborted', abort);
    try { return await pricing!.sync(request.body, principal, controller.signal); } finally { request.raw.removeListener('aborted', abort); }
  });
  server.post('/v1/session/refresh', async request => {
    const input = refreshSessionSchema.parse(request.body);
    return accounts!.refresh(input.refreshToken, request.id);
  });
  const runner = pool && gateway && ledger ? new GatewayRunner(pool, gateway, ledger) : undefined;
  server.post('/v1/gateway/invoke', { bodyLimit: 300000 }, async (request, reply) => {
    const principal = await authorize(request);
    if (!runner || !pool || !await gatewayReady(pool)) throw new AccountError('UNAVAILABLE');
    await accounts!.rateLimit(request.ip, 'gateway', 60);
    const controller = new AbortController();
    const abort = () => { if (!reply.raw.writableEnded) controller.abort(); };
    request.raw.once('aborted', abort); reply.raw.once('close', abort);
    try {
      await runner.invoke(request.body, principal, request.id, controller.signal, async event => {
        if (reply.raw.destroyed || controller.signal.aborted) return;
        if (!reply.raw.headersSent) {
          reply.hijack(); reply.raw.writeHead(200, { 'content-type':'text/event-stream; charset=utf-8', 'cache-control':'no-store', 'x-content-type-options':'nosniff', 'x-accel-buffering':'no' });
        }
        if (!reply.raw.write('event: gateway\ndata: ' + JSON.stringify(event) + '\n\n')) {
          await new Promise<void>(resolve => {
            const done = () => { clearTimeout(timer); reply.raw.removeListener('drain', done); reply.raw.removeListener('close', done); resolve(); };
            const timer = setTimeout(() => { controller.abort(); done(); },5000);
            reply.raw.once('drain',done); reply.raw.once('close',done);
          });
        }
      });
      if (!reply.raw.writableEnded) reply.raw.end();
      return reply;
    } catch (error) {
      if (!reply.raw.headersSent) throw error;
      if (!reply.raw.writableEnded) reply.raw.end();
      return reply;
    } finally { request.raw.removeListener('aborted', abort); reply.raw.removeListener('close', abort); }
  });
  server.get('/v1/gateway/calls', async request => {
    const principal = await authorize(request);
    const query = object({ logicalRequestId: stableIdSchema }).parse({ ...request.query as Record<string,unknown> });
    return gateway!.calls(principal,undefined,query.logicalRequestId);
  });
  server.get('/v1/gateway/calls/:attemptId', async request => {
    const principal = await authorize(request);
    if (!gateway || !pool || !await gatewayReady(pool)) throw new AccountError('UNAVAILABLE');
    return gateway!.calls(principal,stableIdSchema.parse((request.params as { attemptId: string }).attemptId));
  });
  server.post('/v1/gateway/reconcile', { bodyLimit: 10000 }, async request => {
    const principal = await authorize(request);
    if (!runner || !pool || !await gatewayReady(pool)) throw new AccountError('UNAVAILABLE');
    await accounts!.rateLimit(request.ip, 'gateway', 60);
    return runner!.reconcile(request.body, principal, request.id);
  });
  const gatewaySecretSchema = object({ schemaVersion: literal(1), providerId: stableIdSchema, secret: union(text(0, 8192), literal(null)) });
  server.post('/v1/admin/gateway/secrets', { bodyLimit: 10000 }, async request => {
    const principal = await authorize(request);
    if (principal.account.role !== 'operator') throw new AccountError('FORBIDDEN');
    if (!gateway || !pool || !await gatewayReady(pool)) throw new AccountError('UNAVAILABLE');
    const input = gatewaySecretSchema.parse(request.body);
    return gateway!.saveSecret(input.providerId, input.secret, principal, request.id);
  });
  server.post('/v1/auth/email/register', async request => emailAuth!.requestMail('verify', emailRegisterSchema.parse(request.body), request.id, request.ip));
  server.post('/v1/auth/email/resend', async request => emailAuth!.requestMail('verify', emailRequestSchema.parse(request.body), request.id, request.ip));
  server.post('/v1/auth/email/recover', async request => emailAuth!.requestMail('reset', emailRequestSchema.parse(request.body), request.id, request.ip));
  server.post('/v1/auth/email/verify', async request => emailAuth!.verify(emailVerifySchema.parse(request.body), request.id));
  server.post('/v1/auth/email/bind', async request => emailAuth!.verify(emailVerifySchema.parse(request.body), request.id, (await authorize(request)).account.userId));
  server.post('/v1/auth/email/login', async request => emailAuth!.login(emailLoginSchema.parse(request.body), request.id, request.ip));
  server.post('/v1/auth/email/reset', async request => { await emailAuth!.reset(emailVerifySchema.parse(request.body), request.id); return { schemaVersion: 1, status: 'password_changed' }; });
  for (const provider of ['google', 'github'] as const) {
    server.post(`/v1/auth/${provider}/start`, async request => ({ schemaVersion: 1 as const, provider, ...(await oauth!.start(provider, oauthStartSchema.parse(request.body))) }));
    server.post(`/v1/auth/${provider}/callback`, async request => {
      try { return oauthResultSchema.parse(await oauth!.callback(provider, oauthCallbackSchema.parse(request.body), request.id)); }
      catch (error) {
        if (error instanceof ProviderConflict) return { schemaVersion: 1, code: 'IDENTITY_CONFLICT', message: '该第三方身份已绑定到另一个账户，不能夺取。', recovery: '使用已绑定的账户登录，或先在原账户解绑后再绑定。', ownerUserId: undefined };
        throw error;
      }
    });
    server.post(`/v1/auth/${provider}/cancel`, async request => { await oauth!.cancel(provider, oauthCancelSchema.parse(request.body)); return { schemaVersion: 1, status: 'cancelled' }; });
    server.post(`/v1/auth/${provider}/bind`, async request => {
      const principal = await authorize(request);
      const started = await oauth!.start(provider, { schemaVersion: 1, purpose: 'bind' }, principal.account.userId);
      return { schemaVersion: 1 as const, provider, ...started };
    });
  }
  server.post('/v1/auth/wechat/start', async request => wechatAuth!.start(wechatStartSchema.parse(request.body), request.id, request.ip));
  server.post('/v1/auth/wechat/callback', async (request, reply) => {
    try { return await wechatAuth!.callback(wechatCallbackSchema.parse(request.body), request.id, request.ip); }
    catch (error) {
      if (error instanceof IdentityConflictError) return reply.code(409).send({ schemaVersion: 1, requestId: request.id, code: 'IDENTITY_CONFLICT', message: '该微信身份已绑定到另一个账户，不能夺取。', recovery: '使用已绑定的账户登录，或先在原账户解绑后再绑定。' });
      throw error;
    }
  });
  server.get('/v1/auth/wechat/transactions/:transactionId', async request => wechatAuth!.status((request.params as { transactionId: string }).transactionId));
  server.post('/v1/auth/wechat/transactions/:transactionId/cancel', async request => {
    object({ schemaVersion: literal(1) }).parse(request.body);
    return wechatAuth!.cancel((request.params as { transactionId: string }).transactionId, request.id);
  });
  server.get('/v1/account/wechat/bindings', async request => wechatAuth!.bindings(await bearerOf(request)));
  server.post('/v1/account/wechat/unbind', async request => wechatAuth!.unbind(request.body ?? { schemaVersion: 1, provider: 'wechat' }, await bearerOf(request), request.id));
  server.post('/v1/session/logout', async (request, reply) => {
    const principal = await authorize(request);
    if (request.body !== undefined) object({}).parse(request.body);
    await accounts!.logout(principal, request.id); return reply.code(204).send();
  });
  server.get('/v1/account/me', async request => {
    const principal = await authorize(request); await accounts!.audit('account.read', 'allowed', 'OK', request.id, principal); return principal.account;
  });
  server.get('/v1/account/bindings', async request => accounts!.bindings(await authorize(request)));
  server.post('/v1/account/unbind', async request => accounts!.unbind(await authorize(request), accountUnbindSchema.parse(request.body).id, request.id));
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
  server.addHook('onClose', async () => { if (mailTimer) clearInterval(mailTimer); await emailAuth?.close(); await pool?.end(); });
  return server;
}
