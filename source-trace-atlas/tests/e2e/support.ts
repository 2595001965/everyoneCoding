import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAtlas } from '../../scripts/atlas.js';
import type { AtlasOptions } from '../../scripts/atlas.js';

const local = fileURLToPath(new URL('../../.local/', import.meta.url));

async function removeTestDirectory(directory: string): Promise<void> {
  const [parent, target] = await Promise.all([realpath(local), realpath(directory)]);
  const child = relative(parent, target);
  if (!child.startsWith('e2e-') || child.includes(sep)) {
    throw new Error('测试清理目标不在项目的临时目录下');
  }
  await rm(target, { recursive: true });
}

function confirmPortClosed(origin: string): Promise<void> {
  const address = new URL(origin);
  return new Promise((resolve, reject) => {
    const connection = createConnection({ host: address.hostname, port: Number(address.port), timeout: 1500 });
    connection.once('connect', () => {
      connection.destroy();
      reject(new Error(`测试服务端口仍在监听 ${origin}`));
    });
    connection.once('error', error => {
      if ((error as NodeJS.ErrnoException).code === 'ECONNREFUSED') resolve();
      else reject(error);
    });
    connection.once('timeout', () => {
      connection.destroy();
      reject(new Error(`无法核对测试服务端口 ${origin}`));
    });
  });
}

type TestOptions = Pick<AtlasOptions, 'orders' | 'onBatch' | 'registerSnapshot' | 'liveProject'>;

export async function startTestAtlas(options: TestOptions = {}) {
  await mkdir(local, { recursive: true });
  const tempDir = await mkdtemp(join(local, 'e2e-'));
  const atlas = await startAtlas({
    ...options,
    dbPath: join(tempDir, 'atlas.sqlite'),
    buildsDirectory: join(tempDir, 'builds'),
    webPort: 0, apiPort: 0, ordersPort: 0,
  }).catch(async error => {
    await removeTestDirectory(tempDir);
    throw error;
  });
  let closing: Promise<void> | undefined;

  function close(): Promise<void> {
    closing ??= (async () => {
      try {
        await atlas.close();
        await Promise.all([atlas.webOrigin, atlas.apiOrigin, atlas.ordersOrigin].map(confirmPortClosed));
      } finally {
        await removeTestDirectory(tempDir);
      }
    })();
    return closing;
  }

  return { ...atlas, tempDir, close };
}
