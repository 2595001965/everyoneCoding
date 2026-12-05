import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { constants, createGzip } from 'node:zlib';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isRunResult, projectImportByteLimit, snapshotRoutes, TRACE_ID_PATTERN, validateEventBatch, validateSnapshot, ValidationError } from '@atlas/contracts';
import type { ProjectBuildSummary } from '@atlas/contracts';
import { buildFolderIndex, FolderIndexError } from '@atlas/indexer';
import { LocalProjectError, readLocalProject } from './local-project.js';
import { overlayRun } from './overlay.js';
import { readProjectImport } from './projects.js';
import { AtlasStore, ConflictError } from './store.js';
import type { RunFilters } from './store.js';

interface BuildParams {
  buildId: string;
}

interface FileParams extends BuildParams {
  fileId: string;
}

interface RunParams extends BuildParams {
  traceId: string;
}

export interface ApiOptions {
  dbPath: string;
  localProjectOrigin?: () => string | undefined;
  liveProject?: { path: string; name: string };
}

const importRoute = '/api/projects/import';
const graphCompressionThreshold = 64 * 1024;

function isLocalProjectRequest(request: FastifyRequest, webOrigin: string | undefined): boolean {
  const { remoteAddress } = request.raw.socket;
  if (!webOrigin || (remoteAddress !== '127.0.0.1' && remoteAddress !== '::1' && remoteAddress !== '::ffff:127.0.0.1')) return false;
  const { port } = new URL(webOrigin);
  const host = request.headers.host?.toLowerCase();
  const portSuffix = port ? `:${port}` : '';
  return (host === `127.0.0.1${portSuffix}` || host === `localhost${portSuffix}`) &&
    request.headers.origin === `http://${host}` && request.headers['sec-fetch-site'] !== 'cross-site';
}

function acceptsGzip(header: string | undefined): boolean {
  return header?.split(',').some(coding => {
    const [name, ...parameters] = coding.toLowerCase().split(';');
    return name?.trim() === 'gzip' && !parameters.some(parameter => /^q\s*=\s*0(?:\.0*)?$/.test(parameter.trim()));
  }) ?? false;
}

function readFilters(query: Record<string, unknown>): RunFilters {
  const filters: RunFilters = {};
  for (const [filter, value] of Object.entries(query)) {
    if (typeof value !== 'string' || !value.length) throw new ValidationError(filter, '应为单个非空值');
    switch (filter) {
      case 'buildId':
        filters.buildId = value;
        break;
      case 'projectId':
        filters.projectId = value;
        break;
      case 'route':
        filters.route = value;
        break;
      case 'result': {
        if (!isRunResult(value)) throw new ValidationError('result', '运行结果标识无效');
        filters.result = value;
        break;
      }
      default:
        throw new ValidationError(filter, '未知查询筛选条件');
    }
  }
  return filters;
}

export function createApiApp({ dbPath, localProjectOrigin, liveProject }: ApiOptions): FastifyInstance {
  const store = new AtlasStore(dbPath);
  const app = Fastify();
  app.addHook('onClose', async () => store.close());

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ValidationError) {
      return reply.code(400).send({ code: 'invalid_payload', path: error.path, message: error.message });
    }
    if (error instanceof ConflictError) {
      return reply.code(409).send({ code: error.code, message: error.message });
    }
    if (error instanceof FolderIndexError) {
      return reply.code(422).send({ code: 'invalid_project', message: error.message });
    }
    if (error instanceof LocalProjectError) {
      return reply.code(error.status).send({ code: error.status === 413 ? 'payload_too_large' : 'invalid_project', message: error.message });
    }
    const status = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
    if (status === 413 && request.routeOptions.url === importRoute) {
      return reply.code(413).send({ code: 'payload_too_large', message: '导入文件夹的请求超过 32 MiB。' });
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({ code: 'invalid_request', message: '无法解析请求' });
    }
    request.log.error({ err: error }, '查询服务处理请求失败');
    return reply.code(500).send({ code: 'internal_error', message: '查询服务处理请求失败' });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));

  function indexProject(input: unknown) {
    const { files, project } = readProjectImport(input);
    const { snapshot, manifest } = buildFolderIndex(files, project.projectId);
    const created = store.registerBuild(snapshot, project, manifest);
    const summary: ProjectBuildSummary = { ...project, buildId: snapshot.buildId, routes: snapshotRoutes(snapshot) };
    return { created, summary };
  }

  function registerProject(input: unknown, reply: FastifyReply) {
    const { created, summary } = indexProject(input);
    return reply.code(created ? 201 : 200).send(summary);
  }

  if (liveProject) {
    let last: { fingerprint: string; summary: ProjectBuildSummary } | undefined;
    let pending: Promise<ProjectBuildSummary> | undefined;
    async function scan(project: NonNullable<ApiOptions['liveProject']>) {
      const { files } = await readLocalProject({ path: project.path }, AbortSignal.timeout(30_000));
      files.sort((left, right) => left.path < right.path ? -1 : Number(left.path > right.path));
      const fingerprint = createHash('sha256');
      for (const file of files) fingerprint.update(JSON.stringify([file.path, file.text]));
      const digest = fingerprint.digest('hex');
      if (last?.fingerprint === digest) return last.summary;
      const { summary } = indexProject({ name: project.name, files });
      last = { fingerprint: digest, summary };
      return summary;
    }

    app.post('/api/projects/live', async (request, reply) => {
      if (!isLocalProjectRequest(request, localProjectOrigin?.())) {
        return reply.code(403).send({ code: 'local_origin_required', message: '请从工作台打开源码图谱。' });
      }
      pending ??= scan(liveProject).finally(() => { pending = undefined; });
      return reply.header('cache-control', 'no-store').send(await pending);
    });
  }

  app.post(importRoute, { bodyLimit: projectImportByteLimit }, async (request, reply) => registerProject(request.body, reply));

  app.post('/api/projects/open', {
    bodyLimit: 32 * 1024,
    async onRequest(request, reply) {
      if (liveProject || !isLocalProjectRequest(request, localProjectOrigin?.())) {
        return reply.code(403).send({ code: 'local_origin_required', message: '请从独立图谱应用打开其他本机文件夹。' });
      }
      if (request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
        return reply.code(415).send({ code: 'invalid_request', message: '本机文件夹导入需要 JSON 请求。' });
      }
    },
  }, async (request, reply) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    reply.raw.once('close', abort);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
      const project = await readLocalProject(request.body, signal);
      return registerProject(project, reply);
    } finally {
      reply.raw.off('close', abort);
    }
  });

  app.put<{ Params: BuildParams }>('/api/builds/:buildId', { bodyLimit: 32 * 1024 * 1024 }, async (request, reply) => {
    const snapshot = validateSnapshot(request.body);
    if (request.params.buildId !== snapshot.buildId) {
      throw new ValidationError('buildId', '路径与快照的构建标识不一致');
    }
    const created = store.registerBuild(snapshot);
    return reply.code(created ? 201 : 200).send({ buildId: snapshot.buildId });
  });

  app.get('/api/builds', async () => store.listBuilds());

  app.get<{ Params: BuildParams }>('/api/builds/:buildId/manifest', async (request, reply) => {
    const manifest = store.getManifest(request.params.buildId);
    return manifest ?? reply.code(404).send({ code: 'manifest_not_found', message: '此构建没有已保存的运行清单。导入项目可重新打开文件夹生成清单。' });
  });

  app.get<{ Params: BuildParams }>('/api/builds/:buildId', async (request, reply) => {
    const graph = store.getBuildJson(request.params.buildId);
    if (graph === undefined) return reply.code(404).send({ code: 'build_not_found', message: '找不到构建快照' });
    reply.type('application/json; charset=utf-8');
    if (Buffer.byteLength(graph) >= graphCompressionThreshold) {
      reply.header('vary', 'accept-encoding');
      if (acceptsGzip(request.headers['accept-encoding'])) {
        const gzip = createGzip({ level: constants.Z_BEST_SPEED });
        return reply.header('content-encoding', 'gzip').send(Readable.from([graph]).pipe(gzip));
      }
    }
    return reply.send(graph);
  });

  app.get<{ Params: FileParams }>('/api/builds/:buildId/files/:fileId', async (request, reply) => {
    const { buildId, fileId } = request.params;
    const file = store.getFile(buildId, fileId);
    return file ?? reply.code(404).send({ code: 'file_not_found', message: '找不到此构建中的源码文件' });
  });

  app.post('/api/events', async request => store.ingest(validateEventBatch(request.body)));

  app.get<{ Querystring: Record<string, unknown> }>('/api/runs', async request => store.listRuns(readFilters(request.query)));

  app.get<{ Querystring: Record<string, unknown> }>('/api/run-results', async request => store.listRunResults(readFilters(request.query)));

  app.get<{ Params: RunParams }>('/api/runs/:buildId/:traceId', async (request, reply) => {
    const { buildId, traceId } = request.params;
    if (!TRACE_ID_PATTERN.test(traceId)) throw new ValidationError('traceId', 'OpenTelemetry trace 标识无效');
    const events = store.getEvents(buildId, traceId);
    if (!events.length) return reply.code(404).send({ code: 'run_not_found', message: '找不到运行记录' });
    return overlayRun(buildId, traceId, events, store.getBuild(buildId));
  });

  return app;
}
