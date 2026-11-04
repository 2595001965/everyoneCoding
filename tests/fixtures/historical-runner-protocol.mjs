// Executable HTTP protocol fixture for preserved historical Apple contracts.
// This is never imported by the product, never proves native Apple acceptance, and has no release-scope bypass flag.
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { stableIdSchema, fail } from '../../packages/contracts/dist/index.js';
import { buildParamsSchema, snapshotSchema } from '../../packages/remote-build/dist/protocol.js';
import { toContractError } from '../../packages/contracts/dist/index.js';
import { BuildStore } from '../../apps/build-runner/dist/store.js';
import { BuildRunnerService } from '../../apps/build-runner/dist/service.js';
import { IosRuntimeService } from '../../apps/build-runner/dist/ios.js';
export function runnerConfigFromEnv() {
    if (!process.env.BUILD_RUNNER_TOKEN || process.env.BUILD_RUNNER_TOKEN.length < 16)
        throw new Error('Configure BUILD_RUNNER_TOKEN (at least 16 characters); no default credential is provided');
    return {
        runnerId: process.env.BUILD_RUNNER_ID ?? 'mac-mini-01',
        workspaceRoot: process.env.BUILD_RUNNER_ROOT ?? './artifacts/build-runner',
        token: process.env.BUILD_RUNNER_TOKEN,
        macOSOnly: true,
        flutterBin: process.env.FLUTTER_BIN ?? 'flutter',
        xcodebuildBin: process.env.XCODEBUILD_BIN ?? 'xcodebuild',
        maxConcurrent: Number(process.env.BUILD_RUNNER_CONCURRENCY ?? 1),
        pollIntervalMs: 2000,
    };
}
export function createRunnerServer(service, ios) {
    return createServer(async (req, res) => {
        try {
            const url = new URL(req.url ?? '/', 'http://runner');
            if (url.pathname.startsWith('/v1/ios/')) {
                service.authorize(req.headers.authorization);
                if (!ios)
                    throw new Error('IOS_RUNTIME_UNAVAILABLE: update the Apple Runner to the T030 runtime');
                if (req.method === 'GET' && url.pathname === '/v1/ios/devices')
                    return json(res, 200, await ios.discover());
                if (req.method === 'POST' && url.pathname === '/v1/ios/sessions')
                    return json(res, 200, await ios.start(await readBody(req)));
                const session = /^\/v1\/ios\/sessions\/([^/]+)(\/control)?$/.exec(url.pathname);
                if (session) {
                    const id = stableIdSchema.parse(decodeURIComponent(session[1]));
                    if (req.method === 'GET' && !session[2])
                        return json(res, 200, ios.status(id));
                    if (req.method === 'POST' && session[2]) {
                        const input = await readBody(req);
                        try {
                            return json(res, 200, await ios.control(id, input));
                        }
                        catch (error) {
                            if (error instanceof Error && /^[A-Z_]+[：:]/.test(error.message))
                                fail('CONFLICT', '$.ios', error.message.slice(0, 800));
                            throw error;
                        }
                    }
                }
            }
            if (req.method === 'GET' && url.pathname === '/v1/capabilities') {
                service.authorize(req.headers.authorization);
                return json(res, 200, await service.capabilities());
            }
            if (req.method === 'POST' && url.pathname === '/v1/builds') {
                service.authorize(req.headers.authorization);
                const body = (await readBody(req));
                if (body?.schemaVersion !== 1 || Object.keys(body).some(key => !['schemaVersion', 'params', 'snapshot'].includes(key)))
                    throw new Error('Unsupported build envelope');
                return json(res, 200, await service.submit(buildParamsSchema.parse(body?.params), snapshotSchema.parse(body?.snapshot)));
            }
            const match = url.pathname.match(/^\/v1\/builds\/([^/]+)(\/(logs|artifacts(?:\/(.+))?))?$/);
            if (match) {
                const clientJobId = stableIdSchema.parse(decodeURIComponent(match[1]));
                if (req.method === 'GET' && !match[2]) {
                    service.authorize(req.headers.authorization);
                    return json(res, 200, service.status(clientJobId));
                }
                if (req.method === 'DELETE' && !match[2]) {
                    service.authorize(req.headers.authorization);
                    return json(res, 200, service.cancel(clientJobId));
                }
                if (req.method === 'GET' && match[3] === 'logs') {
                    service.authorize(req.headers.authorization);
                    return json(res, 200, service.logs(clientJobId, Number(url.searchParams.get('after') ?? 0), Number(url.searchParams.get('limit') ?? 20000)));
                }
                if (req.method === 'GET' && match[3]?.startsWith('artifacts') && match[4]) {
                    service.authorize(req.headers.authorization);
                    const path = service.artifactPath(clientJobId, decodeURIComponent(match[4]));
                    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': statSync(path).size });
                    const stream = createReadStream(path);
                    stream.on('error', () => res.destroy());
                    return stream.pipe(res);
                }
            }
            return json(res, 404, { error: { code: 'CONFLICT', message: 'Unknown runner route', retryable: false } });
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const detail = toContractError(error);
            const status = /token is missing or invalid/.test(message) ? 401 : detail.code === 'CONFLICT' ? 409 : detail.code === 'LIMIT_EXCEEDED' ? 413 : 400;
            return json(res, status, { error: detail });
        }
    });
}
function readBody(req) {
    return new Promise((resolveBody, reject) => {
        if (!['POST', 'PUT', 'PATCH'].includes(req.method ?? ''))
            return resolveBody(undefined);
        let size = 0;
        const chunks = [];
        let tooLarge = false;
        req.on('data', c => { size += c.length; if (size > 48 * 1024 * 1024) {
            tooLarge = true;
            chunks.length = 0;
            reject(new Error('LIMIT_EXCEEDED: snapshot envelope exceeds 48 MB'));
        }
        else if (!tooLarge)
            chunks.push(c); });
        req.on('end', () => { try {
            resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined);
        }
        catch {
            reject(new Error('INVALID_JSON: runner body must be JSON'));
        } });
        req.on('error', reject);
    });
}
function json(res, status, value) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); }
export function startRunnerServer(service, port = 4321) {
    const ios = new IosRuntimeService(service.config);
    const server = createRunnerServer(service, ios);
    server.once('close', () => ios.close());
    return new Promise((resolveServer, reject) => {
        server.once('error', reject);
        server.listen(port, process.env.BUILD_RUNNER_HOST ?? '127.0.0.1', () => {
            const address = server.address();
            const bound = typeof address === 'object' && address ? address.port : port;
            console.log(`build-runner ${service.config.runnerId} listening on ${bound} (platform=${process.platform})`);
            resolveServer({ server, port: bound });
        });
    });
}
export function createRunnerService(root, patch = {}) {
    return new BuildRunnerService(new BuildStore(root), { ...runnerConfigFromEnv(), workspaceRoot: root, ...patch });
}
const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('build-runner/dist/server.js');
if (invokedDirectly) {
    const config = runnerConfigFromEnv();
    void startRunnerServer(new BuildRunnerService(new BuildStore(config.workspaceRoot), config), Number(process.env.BUILD_RUNNER_PORT ?? 4321));
}
