import { createBusinessServer } from './server.js';
const port = Number(process.env.BUSINESS_PORT || '4320');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid BUSINESS_PORT');
const server = createBusinessServer();
try {
  console.log(await server.listen({ host: '127.0.0.1', port }));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close().then(() => process.exit(0)); });
} catch { console.error('Business API startup failed; check BUSINESS_PORT.'); process.exitCode = 1; }
