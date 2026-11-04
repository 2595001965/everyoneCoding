import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { stableIdSchema } from '@everyonecode/contracts';
import { buildParamsSchema, snapshotSchema } from '@everyonecode/remote-build/protocol';
import { toContractError } from '@everyonecode/contracts';
import { BuildStore } from './store.js';
import { BuildRunnerService } from './service.js';
import type { RunnerConfig } from './execute.js';

export function runnerConfigFromEnv(): RunnerConfig {
  return {
    runnerId: process.env.BUILD_RUNNER_ID ?? 'mac-mini-01',
    workspaceRoot: process.env.BUILD_RUNNER_ROOT ?? './artifacts/build-runner',
    token: process.env.BUILD_RUNNER_TOKEN ?? 'dev-runner-token',
    macOSOnly: process.env.BUILD_RUNNER_ALLOW_NON_MAC !== '1',
    flutterBin: process.env.FLUTTER_BIN ?? 'flutter',
    xcodebuildBin: process.env.XCODEBUILD_BIN ?? 'xcodebuild',
    maxConcurrent: Number(process.env.BUILD_RUNNER_CONCURRENCY ?? 1),
    pollIntervalMs: 2000,
  };
}
export function createRunnerServer(service: BuildRunnerService) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', 'http://runner');
      if (req.method === 'GET' && url.pathname === '/v1/capabilities') {
        service.authorize(req.headers.authorization);
        return json(res, 200, await service.capabilities());
      }
      if (req.method === 'POST' && url.pathname === '/v1/builds') {
        service.authorize(req.headers.authorization);
        const body = (await readBody(req)) as { params?: unknown; snapshot?: unknown } | undefined;
        return json(res, 200, await service.submit(buildParamsSchema.parse(body?.params), snapshotSchema.parse(body?.snapshot)));
      }
      const match = url.pathname.match(/^\/v1\/builds\/([^/]+)(\/(logs|artifacts(?:\/(.+))?))?$/);
      if (match) {
        const clientJobId = stableIdSchema.parse(decodeURIComponent(match[1]!));
        if (req.method === 'GET' && !match[2]) { service.authorize(req.headers.authorization); return json(res, 200, service.status(clientJobId)); }
        if (req.method === 'DELETE' && !match[2]) { service.authorize(req.headers.authorization); return json(res, 200, service.cancel(clientJobId)); }
        if (req.method === 'GET' && match[3] === 'logs') {
          service.authorize(req.headers.authorization);
          return json(res, 200, service.logs(clientJobId, Number(url.searchParams.get('after') ?? 0), Number(url.searchParams.get('limit') ?? 20000)));
        }
        if (req.method === 'GET' && match[3]?.startsWith('artifacts') && match[4]) {
          service.authorize(req.headers.authorization);
          const path = service.artifactPath(clientJobId, decodeURIComponent(match[4]));
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': statSync(path).size });
          return createReadStream(path).pipe(res);
        }
      }
      return json(res, 404, { error: { code: 'CONFLICT', message: 'Unknown runner route', retryable: false } });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = /token is missing or invalid/.test(message) ? 401 : /Unknown build|not one of the verified/.test(message) ? 409 : 400;
      return json(res, status, { error: toContractError(error) });
    }
  });
}
function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    if (!['POST', 'PUT', 'PATCH'].includes(req.method ?? '')) return resolveBody(undefined);
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', c => { size += c.length; if (size > 32 * 1024 * 1024) reject(new Error('LIMIT_EXCEEDED: snapshot exceeds 32 MB')); else chunks.push(c); });
    req.on('end', () => { try { resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined); } catch { reject(new Error('INVALID_JSON: runner body must be JSON')); } });
    req.on('error', reject);
  });
}
function json(res: ServerResponse, status: number, value: unknown) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); }
export function startRunnerServer(service: BuildRunnerService, port = 4321): Promise<{ server: Server; port: number }> {
  const server = createRunnerServer(service);
  return new Promise(resolveServer => server.listen(port, () => {
    const address = server.address(); const bound = typeof address === 'object' && address ? address.port : port;
    console.log(`build-runner ${service.config.runnerId} listening on ${bound} (platform=${process.platform})`);
    resolveServer({ server, port: bound });
  }));
}
export function createRunnerService(root: string, patch: Partial<RunnerConfig> = {}) {
  return new BuildRunnerService(new BuildStore(root), { ...runnerConfigFromEnv(), workspaceRoot: root, ...patch });
}
const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('build-runner/dist/server.js');
if (invokedDirectly) {
  const config = runnerConfigFromEnv();
  void startRunnerServer(new BuildRunnerService(new BuildStore(config.workspaceRoot), config), Number(process.env.BUILD_RUNNER_PORT ?? 4321));
}