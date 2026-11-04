import Fastify from 'fastify';
export function createBusinessServer() {
  const server = Fastify();
  server.get('/health/live', async () => ({ schemaVersion: 1, service: 'business-api', status: 'running', checkedAt: new Date().toISOString() }));
  return server;
}
