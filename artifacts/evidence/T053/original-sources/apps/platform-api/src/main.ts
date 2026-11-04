import { parsePort } from '@everyonecode/engineering';
import { createServer } from './server.js';
import { emailConfiguration } from './auth/mail.js';
try {
  const server = createServer(process.env.PLATFORM_DATABASE_URL || undefined, emailConfiguration(process.env));
  const address = await server.listen({ host: '127.0.0.1', port: parsePort(process.env.PLATFORM_PORT, 4310) });
  console.log(`Platform API listening at ${address}; /health/live and /health/ready`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close().then(() => process.exit(0)); });
} catch { console.error('Platform API failed to start. Check PLATFORM_PORT, port occupancy and database configuration.'); process.exitCode = 1; }
