import { createServer as createHttpServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createApiApp } from '@atlas/api';
import { writeIndex } from '@atlas/indexer';
import { createOrdersApp, createOrdersTracing } from '@atlas/orders';
import type { OrdersOptions } from '@atlas/orders';
import { createHttpEventSender } from '@atlas/tracing';
import type { EventBatch } from '@atlas/contracts';

const root = fileURLToPath(new URL('../', import.meta.url));
const host = '127.0.0.1';

export interface AtlasOptions {
  dbPath?: string;
  buildsDirectory?: string;
  webPort?: number;
  apiPort?: number;
  ordersPort?: number;
  orders?: Omit<OrdersOptions, 'configure'>;
  onBatch?: (batch: EventBatch) => void;
  registerSnapshot?: boolean;
  liveProject?: { path: string; name: string };
}

function portFromEnvironment(key: string): number | undefined {
  const value = process.env[key];
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error(`${key} 必须是 0 至 65535 的整数端口`);
  return Number(value);
}

export async function startAtlasFromEnvironment() {
  return startAtlas({
    dbPath: process.env.ATLAS_DB_PATH,
    buildsDirectory: process.env.ATLAS_BUILDS_DIR,
    webPort: portFromEnvironment('ATLAS_WEB_PORT'),
    apiPort: portFromEnvironment('ATLAS_API_PORT'),
    ordersPort: portFromEnvironment('ATLAS_ORDERS_PORT'),
  });
}

export async function startAtlas(options: AtlasOptions = {}) {
  const webRoot = resolve(root, 'apps/web');
  const dbPath = options.dbPath === ':memory:' ? ':memory:' : resolve(root, options.dbPath ?? '.local/atlas.sqlite');
  const cleanups: (() => Promise<void>)[] = [];
  let closing: Promise<void> | undefined;
  let webOrigin: string | undefined;

  function close(): Promise<void> {
    closing ??= (async () => {
      const errors: unknown[] = [];
      while (cleanups.length) {
        const cleanup = cleanups.pop();
        try {
          await cleanup?.();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, '关闭开发服务时发生错误');
    })();
    return closing;
  }

  try {
    const index = await writeIndex(resolve(root, 'examples/orders/tsconfig.json'), resolve(root, options.buildsDirectory ?? '.local/builds'));
    const api = createApiApp({ dbPath, localProjectOrigin: () => webOrigin, liveProject: options.liveProject });
    cleanups.push(() => api.close());
    const apiOrigin = await api.listen({ host, port: options.apiPort ?? 3000 });
    if (options.registerSnapshot !== false) {
      const registration = await fetch(`${apiOrigin}/api/builds/${encodeURIComponent(index.snapshot.buildId)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(index.snapshot),
        signal: AbortSignal.timeout(5000),
      });
      const result = await registration.text();
      if (!registration.ok) throw new Error(`登记示例快照失败，HTTP ${registration.status} ${result}`);
    }

    const sender = createHttpEventSender(apiOrigin);
    const tracing = createOrdersTracing({
      manifest: index.manifest,
      async send(batch) {
        await sender(batch);
        options.onBatch?.(batch);
      },
    });
    cleanups.push(tracing.close);
    const orders = createOrdersApp({ ...options.orders, configure: tracing.configure });
    cleanups.push(orders.close);
    const ordersOrigin = await orders.app.listen({ host, port: options.ordersPort ?? 3001 });

    const webHttp = createHttpServer();
    const web = await createServer({
      root: webRoot,
      configFile: resolve(webRoot, 'vite.config.ts'),
      server: {
        middlewareMode: { server: webHttp },
        hmr: { server: webHttp },
        proxy: { '/api': { target: apiOrigin, changeOrigin: false }, '/orders': ordersOrigin, '/inventory': ordersOrigin },
      },
    });
    cleanups.push(async () => {
      try {
        await web.close();
      } finally {
        if (webHttp.listening) await new Promise<void>((done, fail) => webHttp.close(error => error ? fail(error) : done()));
      }
    });
    webHttp.on('request', (request, response) => {
      // 本机网页可直接读取大响应，其他 Host 仍由 Vite 检查并转发。
      const localHost = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(request.headers.host ?? '');
      if (localHost && request.url?.startsWith('/api/')) api.routing(request, response);
      else web.middlewares(request, response);
    });
    await new Promise<void>((done, fail) => {
      webHttp.once('error', fail);
      webHttp.listen(options.webPort ?? 5173, host, () => {
        webHttp.off('error', fail);
        done();
      });
    });
    const address = webHttp.address();
    if (!address || typeof address === 'string') throw new Error('网页服务未分配端口');
    webOrigin = `http://${host}:${address.port}`;
    return { ...index, webOrigin, apiOrigin, ordersOrigin, dbPath, close };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], '启动开发服务失败，回收时发生错误');
    }
    throw error;
  }
}
