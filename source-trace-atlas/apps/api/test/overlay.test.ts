import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, open, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { TestContext } from 'node:test';
import { projectImportByteLimit } from '@atlas/contracts';
import type { BuildGraph, BuildSummary, CallEvent, EventBatch, ProjectBuildSummary, RequestEvent, RunDetail, RunSummary, RuntimeManifest, SourceFile } from '@atlas/contracts';
import { sampleEventBatch, sampleSnapshot } from '@atlas/contracts/sample';
import { createApiApp } from '../src/index.js';

const requestEvent = sampleEventBatch.events.find((event): event is RequestEvent => event.kind === 'request')!;
const reservedEvent = sampleEventBatch.events.find((event): event is CallEvent => event.kind === 'call')!;
const tracePath = `/api/runs/${sampleEventBatch.buildId}/${sampleEventBatch.traceId}`;
const buildPath = `/api/builds/${sampleSnapshot.buildId}`;
const source = sampleSnapshot.files[0]!;
const filePath = `${buildPath}/files/${source.fileId}`;

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'atlas-api-test-'));
  const dbPath = join(directory, 'store.sqlite');
  const closeFunctions: (() => Promise<void>)[] = [];
  t.after(async () => {
    try {
      await Promise.all(closeFunctions.map(close => close()));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  return {
    dbPath,
    directory,
    async start() {
      const app = createApiApp({ dbPath });
      let closePromise: Promise<void> | undefined;
      const close = () => closePromise ??= app.close();
      closeFunctions.push(close);
      const base = await app.listen({ host: '127.0.0.1', port: 0 });
      return {
        close,
        async json<T = unknown>(path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}) {
          const response = await fetch(`${base}${path}`, {
            method,
            signal: AbortSignal.timeout(5000),
            ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
          });
          return { status: response.status, data: await response.json() as T };
        },
      };
    },
  };
}

test('构建登记校验引用和路径，图只含文件元数据，源码按构建读取', async t => {
  const client = await (await fixture(t)).start();
  const write = { method: 'PUT', body: sampleSnapshot };
  assert.deepEqual(await client.json('/api/builds'), { status: 200, data: [] });
  assert.equal((await client.json(buildPath, write)).status, 201);
  const { schemaVersion, ...fields } = sampleSnapshot;
  assert.equal((await client.json(buildPath, { method: 'PUT', body: { ...fields, schemaVersion } })).status, 200);

  const builds = await client.json<BuildSummary[]>('/api/builds');
  assert.deepEqual(builds.data, [{ buildId: sampleSnapshot.buildId, routes: [{ method: 'POST', route: '/orders', entryEdgeId: 'entry-orders' }] }]);
  const graph = await client.json<BuildGraph>(buildPath);
  assert.equal(graph.status, 200);
  assert.deepEqual(graph.data.files, [{ fileId: source.fileId, path: source.path }]);
  assert.deepEqual(graph.data.edges, sampleSnapshot.edges);
  assert.deepEqual(await client.json<SourceFile>(filePath), { status: 200, data: source });

  const wrongPath = await client.json<{ code: string; path: string }>('/api/builds/other-build', write);
  assert.equal(wrongPath.status, 400);
  assert.equal(wrongPath.data.path, 'buildId');
  const invalid = structuredClone(sampleSnapshot);
  invalid.edges[0]!.to = 'dangling-node';
  const rejected = await client.json<{ code: string; path: string }>(buildPath, { method: 'PUT', body: invalid });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.data.path, 'edges[0].to');

  const conflict = structuredClone(sampleSnapshot);
  conflict.files[0]!.text += '\n// 内容变化';
  const denied = await client.json<{ code: string }>(buildPath, { method: 'PUT', body: conflict });
  assert.equal(denied.status, 409);
  assert.equal(denied.data.code, 'build_conflict');
  assert.deepEqual((await client.json(filePath)).data, source);

  const otherVersion = structuredClone(sampleSnapshot);
  otherVersion.buildId = 'other-version';
  otherVersion.files[0]!.fileId = 'version-specific-file';
  for (const node of otherVersion.nodes) {
    if (node.location) node.location.fileId = otherVersion.files[0]!.fileId;
  }
  for (const edge of otherVersion.edges) edge.location.fileId = otherVersion.files[0]!.fileId;
  assert.equal((await client.json('/api/builds/other-version', { method: 'PUT', body: otherVersion })).status, 201);
  assert.equal((await client.json(`${buildPath}/files/version-specific-file`)).status, 404);
  assert.equal((await client.json(`/api/builds/other-version/files/${source.fileId}`)).status, 404);
  assert.equal((await client.json(`${buildPath}/files/${encodeURIComponent('../package.json')}`)).status, 404);
  assert.equal((await client.json('/api/builds/missing')).status, 404);
});

test('大图按浏览器支持的传输编码返回，压缩前后的快照一致', async t => {
  const app = createApiApp({ dbPath: ':memory:' });
  t.after(() => app.close());
  const snapshot = structuredClone(sampleSnapshot);
  const location = snapshot.nodes[0]!.location!;
  for (let index = 0; index < 1000; index++) {
    snapshot.nodes.push({ nodeId: `extra-${index}`, kind: 'function', label: `函数 ${index}`, location });
  }
  const registration = await app.inject({ method: 'PUT', url: buildPath, payload: snapshot });
  assert.equal(registration.statusCode, 201);

  const [compressed, plain] = await Promise.all([
    app.inject({ url: buildPath, headers: { 'accept-encoding': 'gzip, deflate, br' } }),
    app.inject({ url: buildPath, headers: { 'accept-encoding': 'gzip;q=0, identity' } }),
  ]);
  assert.equal(compressed.statusCode, 200);
  assert.equal(compressed.headers['content-encoding'], 'gzip');
  assert.equal(compressed.headers.vary, 'accept-encoding');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.ok(compressed.rawPayload.length < plain.rawPayload.length);
  assert.equal(gunzipSync(compressed.rawPayload).toString('utf8'), plain.payload);
  assert.equal(plain.json<BuildGraph>().nodes.length, snapshot.nodes.length);
});

test('导入文件夹保存版本与源码，按项目分别查询运行历史', async t => {
  const database = await fixture(t);
  const client = await database.start();
  const text = `import Fastify from 'fastify';
export function value() { return 1; }
const app = Fastify();
app.post('/reports', value);`;
  const sourcePath = 'src/main.ts';
  const importProject = (name: string, sourceText = text) => client.json<ProjectBuildSummary>('/api/projects/import', {
    method: 'POST',
    body: { name, files: [{ path: 'tsconfig.json', text: '{"compilerOptions":{"moduleResolution":"bundler","module":"esnext"},"include":["src/**/*.ts"]}' }, { path: sourcePath, text: sourceText }] },
  });

  const { status, data: first } = await importProject('项目甲');
  assert.equal(status, 201);
  assert.equal(first.projectName, '项目甲');
  assert.deepEqual(await importProject('项目甲'), { status: 200, data: first });
  const revisedText = text.replace('1', '2');
  const { data: revised } = await importProject('项目甲', revisedText);
  const { data: other } = await importProject('项目乙');
  assert.equal(revised.projectId, first.projectId);
  assert.notEqual(revised.buildId, first.buildId);
  assert.notEqual(other.projectId, first.projectId);
  assert.notEqual(other.buildId, first.buildId);

  assert.deepEqual((await client.json(`/api/run-results?projectId=${first.projectId}`)).data, []);
  for (const [build, result] of [[first, '报告.已发布'], [revised, 'report.archived'], [other, 'report.queued']] as const) {
    const entry = build.routes[0]!;
    const events = [{ ...requestEvent, route: entry.route, method: entry.method, entryEdgeId: entry.entryEdgeId, result }];
    assert.equal((await client.json('/api/events', { method: 'POST', body: { ...sampleEventBatch, events, buildId: build.buildId } })).status, 200);
  }
  assert.equal((await client.json('/api/events', { method: 'POST', body: sampleEventBatch })).status, 200);
  await client.close();
  const restored = await database.start();
  assert.deepEqual((await restored.json('/api/builds')).data, [other, revised, first]);
  const graphPath = `/api/builds/${first.buildId}`;
  const graph = (await restored.json<BuildGraph>(graphPath)).data;
  assert.equal(graph.files[0]?.path, sourcePath);
  assert.ok(graph.nodes.some(node => node.label === 'value'));
  const readSource = async (build: ProjectBuildSummary) => (await restored.json<SourceFile>(`/api/builds/${build.buildId}/files/${graph.files[0]!.fileId}`)).data.text;
  assert.equal(await readSource(first), text);
  assert.equal(await readSource(revised), revisedText);
  const manifest = await restored.json<RuntimeManifest>(`${graphPath}/manifest`);
  assert.equal(manifest.status, 200);
  assert.equal(manifest.data.buildId, first.buildId);
  assert.equal(manifest.data.entries['POST /reports'], first.routes[0]?.entryEdgeId);

  assert.deepEqual((await restored.json(`/api/run-results?projectId=${first.projectId}`)).data, ['report.archived', '报告.已发布']);
  assert.deepEqual((await restored.json(`/api/run-results?projectId=${first.projectId}&buildId=${first.buildId}`)).data, ['报告.已发布']);
  assert.deepEqual((await restored.json(`/api/run-results?projectId=${first.projectId}&route=%2Fother`)).data, []);
  assert.deepEqual((await restored.json('/api/run-results?projectId=demo')).data, [requestEvent.result]);

  const runBuilds = async (query = '') => (await restored.json<RunSummary[]>(`/api/runs${query}`)).data.map(run => run.buildId).sort();
  assert.deepEqual(await runBuilds(`?projectId=${first.projectId}`), [first.buildId, revised.buildId].sort());
  assert.deepEqual(await runBuilds(`?projectId=${other.projectId}&route=%2Freports`), [other.buildId]);
  assert.deepEqual(await runBuilds(`?projectId=${first.projectId}&result=report.archived`), [revised.buildId]);
  assert.deepEqual(await runBuilds('?projectId=demo'), [sampleEventBatch.buildId]);
  assert.deepEqual(await runBuilds(), [first.buildId, revised.buildId, other.buildId, sampleEventBatch.buildId].sort());
});

test('无效导入路径和无法解析的项目不会登记构建', async t => {
  const client = await (await fixture(t)).start();
  const post = (files: { path: string; text: string }[]) => client.json<{ code: string; path?: string }>('/api/projects/import', {
    method: 'POST', body: { name: '无效示例', files },
  });
  for (const path of ['../outside.ts', '/outside.ts', 'C:/outside.ts', 'a\\b.ts', 'a//b.ts']) {
    const invalid = await post([{ path, text: '' }]);
    assert.equal(invalid.status, 400);
    assert.equal(invalid.data.path, 'files[0].path');
  }
  const duplicate = await post([{ path: 'index.ts', text: '' }, { path: 'index.ts', text: 'duplicate' }]);
  assert.equal(duplicate.status, 400);
  assert.equal(duplicate.data.path, 'files[1].path');
  const brokenConfig = await post([{ path: 'tsconfig.json', text: '{"include": false}' }, { path: 'index.ts', text: 'export const value = 1;' }]);
  assert.equal(brokenConfig.status, 422);
  assert.equal(brokenConfig.data.code, 'invalid_project');
  assert.deepEqual(await client.json('/api/builds'), { status: 200, data: [] });
});

test('本机文件夹导入仅接受受信页面的回环 JSON 请求', async t => {
  const { directory } = await fixture(t);
  const app = createApiApp({ dbPath: ':memory:', localProjectOrigin: () => 'http://127.0.0.1:51473' });
  t.after(() => app.close());
  const host = '127.0.0.1:51473';
  const origin = `http://${host}`;
  const request = {
    method: 'POST' as const, url: '/api/projects/open',
    headers: { host, origin, 'content-type': 'application/json' }, payload: { path: directory },
    remoteAddress: '127.0.0.1',
  };
  const rejected = await Promise.all([
    app.inject({ ...request, remoteAddress: '10.1.1.5' }),
    app.inject({ ...request, headers: { host, 'content-type': 'application/json' } }),
    app.inject({ ...request, headers: { ...request.headers, origin: 'https://example.com' } }),
    app.inject({ ...request, headers: { ...request.headers, host: '127.0.0.1:51991' } }),
    app.inject({ ...request, headers: { ...request.headers, host: 'example.com:51473', origin: 'http://example.com:51473' } }),
    app.inject({ ...request, headers: { ...request.headers, 'sec-fetch-site': 'cross-site' } }),
  ]);
  assert.deepEqual(rejected.map(response => response.statusCode), [403, 403, 403, 403, 403, 403]);
  assert.equal((await app.inject({ ...request, headers: { ...request.headers, 'content-type': 'text/plain' }, payload: JSON.stringify(request.payload) })).statusCode, 415);
  assert.equal((await app.inject({ ...request, payload: { path: '..' } })).statusCode, 400);
  if (process.platform === 'win32') {
    assert.equal((await app.inject({ ...request, payload: { path: '\\\\remote\\share\\project' } })).statusCode, 400);
  }
  const localhost = await app.inject({ ...request, headers: { ...request.headers, host: 'localhost:51473', origin: 'http://localhost:51473' } });
  assert.equal(localhost.statusCode, 422);
  assert.match(localhost.json<{ message: string }>().message, /没有可分析/);
  assert.deepEqual((await app.inject('/api/builds')).json(), []);
});

test('按绝对路径分析目录时跳过隐藏产物、依赖和链接，并执行导入预算', async t => {
  const { directory } = await fixture(t);
  const project = join(directory, '源码 工程');
  const outside = join(directory, '项目之外');
  const ignored = ['.local', 'node_modules', 'dist'];
  await Promise.all([mkdir(outside), mkdir(join(project, 'src'), { recursive: true })]);
  await Promise.all(ignored.map(name => mkdir(join(project, name))));
  const secret = join(outside, 'outside.ts');
  const text = 'export function localSource() { return true; }';
  await Promise.all([
    writeFile(secret, 'export const unrelated = true;'),
    writeFile(join(project, 'src', 'index.ts'), text),
    writeFile(join(project, '.hidden.ts'), '{'),
    ...ignored.map(name => writeFile(join(project, name, 'generated.ts'), '{')),
  ]);
  await Promise.all([
    symlink(outside, join(project, 'external'), 'junction'),
    link(secret, join(project, 'hard-link.ts')),
  ]);

  const app = createApiApp({ dbPath: ':memory:', localProjectOrigin: () => 'http://127.0.0.1:51519' });
  t.after(() => app.close());
  const importLocal = (path: string) => app.inject({
    method: 'POST', url: '/api/projects/open', payload: { path },
    headers: { host: '127.0.0.1:51519', origin: 'http://127.0.0.1:51519', 'content-type': 'application/json; charset=utf-8' },
  });
  const imported = await importLocal(project);
  assert.equal(imported.statusCode, 201, imported.payload);
  const summary = imported.json<ProjectBuildSummary>();
  assert.equal(summary.projectName, '源码 工程');
  assert.ok(!imported.payload.includes(project));
  assert.equal((await importLocal(project)).statusCode, 200);
  const graphUrl = `/api/builds/${summary.buildId}`;
  const graph = (await app.inject(graphUrl)).json<BuildGraph>();
  assert.deepEqual(graph.files.map(file => file.path), ['src/index.ts']);
  assert.deepEqual(graph.nodes.map(node => node.label), ['localSource']);
  assert.equal((await app.inject(`${graphUrl}/files/${graph.files[0]!.fileId}`)).json<SourceFile>().text, text);
  assert.equal((await importLocal(join(project, 'external'))).statusCode, 422);

  const large = await open(join(project, 'large.ts'), 'w');
  try {
    await large.truncate(projectImportByteLimit + 1);
  } finally {
    await large.close();
  }
  assert.equal((await importLocal(project)).statusCode, 413);
  assert.deepEqual((await app.inject('/api/builds')).json(), [summary]);
});

test('乱序、重发和独立实例正确叠加，未登记与迟到快照可恢复映射', async t => {
  const client = await (await fixture(t)).start();
  const post = (events: EventBatch['events']) => client.json('/api/events', { method: 'POST', body: { ...sampleEventBatch, events } });
  const retry: CallEvent = { ...reservedEvent, eventId: 'event-retry', spanId: '1111111111111111', status: 'error', errorCode: 'payment_not_sent' };

  assert.deepEqual(await post([retry]), { status: 200, data: { inserted: 1, duplicates: 0 } });
  assert.deepEqual((await client.json('/api/runs')).data, []);
  const first = await client.json<RunDetail>(tracePath);
  assert.equal(first.status, 200);
  assert.equal(first.data.mappingStatus, 'snapshot_missing');
  assert.deepEqual(first.data.timeline, [retry]);
  assert.deepEqual(first.data.unmappedEvents, [retry]);
  assert.deepEqual(first.data.edgeHits, {});

  assert.deepEqual(await post(sampleEventBatch.events.slice().reverse()), { status: 200, data: { inserted: 3, duplicates: 0 } });
  const { eventId, ...retryFields } = retry;
  assert.deepEqual(await post([{ ...retryFields, eventId }, retry]), { status: 200, data: { inserted: 0, duplicates: 2 } });
  assert.equal((await client.json(buildPath, { method: 'PUT', body: sampleSnapshot })).status, 201);
  const mapped = (await client.json<RunDetail>(tracePath)).data;
  assert.equal(mapped.mappingStatus, 'mapped');
  assert.deepEqual(mapped.timeline.map(event => event.eventId), ['event-request', 'event-stock', 'event-reserved', 'event-retry']);
  assert.deepEqual(mapped.timeline.filter(event => event.kind === 'call').map(event => [event.spanId, event.parentSpanId, event.edgeId]), [
    [reservedEvent.spanId, requestEvent.spanId, 'audit-reserved'], [retry.spanId, requestEvent.spanId, 'audit-reserved'],
  ]);
  assert.deepEqual(mapped.edgeHits, {
    'entry-orders': { count: 1, eventIds: ['event-request'] },
    'stock-taken': { count: 1, eventIds: ['event-stock'] },
    'audit-reserved': { count: 2, eventIds: ['event-reserved', 'event-retry'] },
  });
  assert.deepEqual(mapped.unmappedEvents, []);

  const unmapped: CallEvent = { ...reservedEvent, eventId: 'event-unmapped', spanId: '2222222222222222', callSiteId: 'sample.notIndexed' };
  assert.equal((await post([unmapped])).status, 200);
  const partial = (await client.json<RunDetail>(tracePath)).data;
  assert.equal(partial.mappingStatus, 'partial');
  assert.deepEqual(partial.unmappedEvents, [unmapped]);
  assert.deepEqual(partial.edgeHits, mapped.edgeHits);
  assert.ok(partial.timeline.some(event => event.eventId === unmapped.eventId && event.edgeId === undefined));
});

test('运行按请求和构建隔离，列表按开始时间和筛选条件查询', async t => {
  const client = await (await fixture(t)).start();
  const otherBuild = { ...sampleSnapshot, buildId: 'second-build' };
  await Promise.all([sampleSnapshot, otherBuild].map(async snapshot => {
    assert.equal((await client.json(`/api/builds/${snapshot.buildId}`, { method: 'PUT', body: snapshot })).status, 201);
  }));
  const secondTraceId = '11111111111111111111111111111111';
  const thirdStart = requestEvent.startMs + 10;
  const batches: EventBatch[] = [
    sampleEventBatch,
    {
      ...sampleEventBatch, traceId: secondTraceId,
      events: [
        { ...requestEvent, result: 'payment_failed', httpStatus: 402, startMs: requestEvent.startMs + 4 },
        { ...reservedEvent, callSiteId: 'orders.auditConfirmed' },
      ],
    },
    {
      ...sampleEventBatch, buildId: otherBuild.buildId,
      events: [{ ...requestEvent, startMs: thirdStart, endMs: thirdStart + 2 }, { ...reservedEvent, callSiteId: 'orders.auditConfirmed' }],
    },
  ];
  await Promise.all(batches.map(async body => {
    assert.equal((await client.json('/api/events', { method: 'POST', body })).status, 200);
  }));
  const initial = (await client.json<RunDetail>(tracePath)).data;
  const second = (await client.json<RunDetail>(`/api/runs/${sampleSnapshot.buildId}/${secondTraceId}`)).data;
  const third = (await client.json<RunDetail>(`/api/runs/${otherBuild.buildId}/${sampleEventBatch.traceId}`)).data;
  assert.equal(initial.edgeHits['audit-reserved']?.count, 1);
  assert.equal(initial.edgeHits['audit-confirmed'], undefined);
  assert.equal(second.edgeHits['audit-confirmed']?.count, 1);
  assert.equal(second.edgeHits['audit-reserved'], undefined);
  assert.equal(third.edgeHits['audit-confirmed']?.count, 1);
  assert.equal(third.edgeHits['audit-reserved'], undefined);

  const runs = await client.json<RunSummary[]>('/api/runs');
  assert.deepEqual(runs.data.map(run => [run.buildId, run.traceId, run.result]), [
    [otherBuild.buildId, sampleEventBatch.traceId, 'confirmed'],
    [sampleSnapshot.buildId, secondTraceId, 'payment_failed'],
    [sampleSnapshot.buildId, sampleEventBatch.traceId, 'confirmed'],
  ]);
  const filtered = await client.json<RunSummary[]>(`/api/runs?buildId=${sampleSnapshot.buildId}&route=%2Forders&result=payment_failed`);
  assert.deepEqual(filtered.data, [runs.data[1]]);
  assert.deepEqual((await client.json('/api/runs?route=%2Finventory')).data, []);
  assert.deepEqual(await client.json('/api/runs?result=unknown'), { status: 200, data: [] });
  assert.equal((await client.json('/api/runs?result=invalid%20value')).status, 400);
  assert.equal((await client.json('/api/runs?result=confirmed&result=rejected')).status, 400);
  assert.equal((await client.json(`/api/runs/missing/${sampleEventBatch.traceId}`)).status, 404);
});

test('冲突批次整体回滚，重启后持续读取原快照、源码与运行事件', async t => {
  const database = await fixture(t);
  const client = await database.start();
  assert.equal((await client.json(buildPath, { method: 'PUT', body: sampleSnapshot })).status, 201);
  const post = (body: unknown) => client.json<{ code: string; path?: string }>('/api/events', { method: 'POST', body });
  const bodyMarker = '本地测试正文标记-1f6ca2e9';
  const forbiddenPayload = { ...requestEvent, body: { extra: bodyMarker } };
  const invalid = await post({ ...sampleEventBatch, events: [reservedEvent, forbiddenPayload] });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.path, 'events[1].body');
  assert.equal((await client.json(tracePath)).status, 404);

  assert.equal((await post(sampleEventBatch)).status, 200);
  const before = await client.json<RunDetail>(tracePath);
  const newEvent = { ...reservedEvent, eventId: 'event-new', spanId: '3333333333333333' };
  const conflictingEvent = { ...reservedEvent, status: 'error', errorCode: 'internal_error' };
  const conflict = await post({ ...sampleEventBatch, events: [newEvent, conflictingEvent] });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.code, 'event_conflict');
  assert.deepEqual(await client.json(tracePath), before);

  const newTrace = '22222222222222222222222222222222';
  const localConflict = await post({ ...sampleEventBatch, traceId: newTrace, events: [requestEvent, { ...requestEvent, httpStatus: 409 }] });
  assert.equal(localConflict.status, 409);
  assert.equal((await client.json(`/api/runs/${sampleSnapshot.buildId}/${newTrace}`)).status, 404);
  assert.equal((await client.json<RunSummary[]>('/api/runs')).data.length, 1);

  await client.close();
  const sqlite = new DatabaseSync(database.dbPath, { readOnly: true });
  try {
    const rows = sqlite.prepare('SELECT event_json FROM runtime_events').all();
    assert.equal(rows.length, sampleEventBatch.events.length);
    assert.ok(!JSON.stringify(rows).includes(bodyMarker));
  } finally {
    sqlite.close();
  }
  const restored = await database.start();
  assert.deepEqual(await restored.json(tracePath), before);
  assert.deepEqual(await restored.json(filePath), { status: 200, data: source });
  assert.equal((await restored.json<RunSummary[]>('/api/runs')).data.length, 1);
});
