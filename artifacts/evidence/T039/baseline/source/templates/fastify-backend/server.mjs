import Fastify from 'fastify';
import { pathToFileURL } from 'node:url';
export async function createBusinessServer({ register, origins = [] } = {}) {
  const app = Fastify({ bodyLimit: 65536 });
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && !origins.includes(origin)) return reply.code(403).send({ error: 'origin_denied' });
    if (origin) reply.header('access-control-allow-origin', origin).header('vary', 'Origin');
    if (request.method === 'OPTIONS') return reply.header('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS').header('access-control-allow-headers', 'content-type,authorization').code(204).send();
  });
  app.get('/health/live', async () => ({ service: 'project-business-api', checkedAt: new Date().toISOString() }));
  if (register) await register(app);
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await createBusinessServer({ origins: (process.env.BUSINESS_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean) });
  await app.listen({ host: '127.0.0.1', port: Number(process.env.BUSINESS_PORT ?? 3100) });
  const close = async () => { await app.close(); }; process.once('SIGINT', close); process.once('SIGTERM', close);
}
