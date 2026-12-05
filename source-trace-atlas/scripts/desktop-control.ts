import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { ServerResponse } from 'node:http';
import { userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';

export const desktopControlVersion = 6;

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const id = createHash('sha256').update(JSON.stringify([root.toLowerCase(), userInfo().username])).digest('hex').slice(0, 24);
const pipe = String.raw`\\.\pipe\source-trace-atlas-${id}`;
const legacyStopHeader = 'x-atlas-stop-legacy';

export type DesktopStatus =
  | { state: 'starting' | 'stopping' | 'stopped' }
  | { state: 'running'; webOrigin: string; apiOrigin: string; ordersOrigin: string }
  | { state: 'error'; message: string };

type ControlStatus = DesktopStatus & { version?: number };
type ControlAction = 'status' | 'activate' | 'stop';

function reply(response: ServerResponse, status: DesktopStatus) {
  response.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
  response.end(JSON.stringify({ ...status, version: desktopControlVersion }));
}

export async function createDesktopController({ getStatus, activate, stop }: {
  getStatus: () => DesktopStatus;
  activate: () => void;
  stop: () => Promise<void>;
}): Promise<() => Promise<void>> {
  let shutdown: Promise<void> | undefined;
  const controller = createServer((incoming, response) => {
    if (incoming.method === 'GET' && incoming.url === '/') {
      reply(response, getStatus());
    } else if (incoming.method === 'POST' && incoming.url === '/activate') {
      const status = getStatus();
      if (status.state === 'starting' || status.state === 'running') activate();
      reply(response, status);
    } else if (incoming.method === 'POST' && incoming.url === '/stop') {
      if (incoming.headers[legacyStopHeader] === '1') {
        reply(response, getStatus());
        return;
      }
      shutdown ??= Promise.resolve().then(stop);
      void shutdown.then(() => {
        reply(response, { state: 'stopped' });
      }, (error: unknown) => {
        console.error(error);
        reply(response, { state: 'error', message: '关闭桌面应用时发生错误' });
      });
    } else {
      response.writeHead(404, { connection: 'close' });
      response.end();
    }
  });

  const listening = once(controller, 'listening');
  controller.listen(pipe);
  await listening;

  let closing: Promise<void> | undefined;
  return () => closing ??= new Promise<void>((resolve, reject) => {
    controller.close(error => error ? reject(error) : resolve());
  });
}

export function controlDesktop(action: ControlAction = 'status', { legacyOnly = false } = {}): Promise<ControlStatus | undefined> {
  return new Promise((resolve, reject) => {
    const message = request({
      socketPath: pipe,
      path: action === 'status' ? '/' : `/${action}`,
      method: action === 'status' ? 'GET' : 'POST',
      headers: legacyOnly ? { [legacyStopHeader]: '1' } : undefined,
      agent: false,
      signal: AbortSignal.timeout(action === 'stop' ? 45_000 : 5_000),
    }, response => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', (chunk: string) => { body += chunk; });
      response.once('error', reject);
      response.once('end', () => {
        try {
          resolve(JSON.parse(body) as ControlStatus);
        } catch (error) {
          reject(error);
        }
      });
    });
    message.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') resolve(undefined);
      else reject(error);
    });
    message.end();
  });
}
