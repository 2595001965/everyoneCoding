import Fastify from 'fastify';
import pg from 'pg';
import { createHealth } from '@everyonecode/engineering';
import { toContractError } from '@everyonecode/contracts';
import { executeInspectionCommand } from '@everyonecode/domain';

export function createServer(databaseUrl?: string) {
  const server = Fastify({ logger: false });
  server.post('/contracts/inspect', { bodyLimit: 1100000 }, async (request, reply) => {
    try { return executeInspectionCommand(request.body); }
    catch (error) { return reply.code(400).send(toContractError(error)); }
  });
  const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2500, query_timeout: 2500, max: 2 }) : undefined;
  pool?.on('error', () => { console.error('Platform database connection lost; readiness check will report failure.'); });
  server.get('/health/live', async () => createHealth('platform-api', [{ name: '平台 API 进程', status: 'passed', detail: `Fastify 5.12.5 · Node ${process.versions.node}` }]));
  server.get('/health/ready', async (_request, reply) => {
    if (!pool) return reply.code(503).send(createHealth('platform-api', [{ name: 'PostgreSQL', status: 'unavailable', detail: '未配置 PLATFORM_DATABASE_URL。请注入已授权测试库连接后重启服务。' }]));
    try {
      await pool.query('SELECT 1');
      return createHealth('platform-api', [{ name: 'PostgreSQL 连接', status: 'passed', detail: '实际 SELECT 1 已完成；此检查不代表账户或账本迁移已完成。' }]);
    } catch { return reply.code(503).send(createHealth('platform-api', [{ name: 'PostgreSQL', status: 'failed', detail: '数据库连接或查询失败。请检查测试库地址、权限与网络后重试。' }])); }
  });
  server.addHook('onClose', async () => { await pool?.end(); });
  return server;
}
