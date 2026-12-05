import { readFile } from 'node:fs/promises';
import { validateManifest } from '@atlas/contracts';
import { createHttpEventSender } from '@atlas/tracing';
import { createOrdersApp, createOrdersTracing } from './index.js';

const port = Number(process.env.ORDERS_PORT ?? '3001');
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('ORDERS_PORT 必须是有效端口');

const manifestPath = process.env.ORDERS_MANIFEST_PATH;
const apiOrigin = process.env.ORDERS_API_ORIGIN;
if (Boolean(manifestPath) !== Boolean(apiOrigin)) {
  throw new Error('开启采集需要同时配置 ORDERS_MANIFEST_PATH 和 ORDERS_API_ORIGIN');
}

const tracing = manifestPath && apiOrigin ? createOrdersTracing({
  manifest: validateManifest(JSON.parse(await readFile(manifestPath, 'utf8'))),
  send: createHttpEventSender(apiOrigin),
  onFailure: message => console.error(message),
}) : undefined;
const service = createOrdersApp({ configure: tracing && (app => tracing.configure(app)) });

async function close() {
  try {
    await service.close();
  } finally {
    await tracing?.close();
  }
}

try {
  const address = await service.app.listen({ host: '127.0.0.1', port });
  console.log(`订单示例服务已启动 ${address}`);
} catch (error) {
  await close();
  throw error;
}

async function stop() {
  try {
    await close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
