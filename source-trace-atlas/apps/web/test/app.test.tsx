import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { projectImportByteLimit, projectImportFileLimit, snapshotRoutes } from '@atlas/contracts';
import type { BuildGraph, RunDetail, RunSummary } from '@atlas/contracts';
import { sampleEventBatch, sampleSnapshot } from '@atlas/contracts/sample';
import type { DirectoryPickerWindow, UploadDirectory } from '../src/folder-upload.js';

const dom = new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/',
});
class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const browserGlobals = {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  SVGElement: dom.window.SVGElement,
  ResizeObserver,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
};
const previousGlobals = new Map(Object.keys(browserGlobals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(browserGlobals)) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { cleanup, fireEvent, render, screen, within, waitFor, act } = await import('@testing-library/react');
const { App } = await import('../src/App.js');
const pickerWindow = window as DirectoryPickerWindow;
afterEach(() => {
  cleanup();
  delete pickerWindow.showDirectoryPicker;
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});
after(() => {
  dom.window.close();
  for (const [key, descriptor] of previousGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const { buildId, traceId } = sampleEventBatch;
const graph: BuildGraph = {
  ...sampleSnapshot,
  files: sampleSnapshot.files.map(({ path, fileId }) => ({ path, fileId })),
  routes: snapshotRoutes(sampleSnapshot),
};
const summaries = [{ buildId, routes: graph.routes }];
const order: RunSummary = {
  buildId, traceId, method: 'POST', route: '/orders', result: 'confirmed',
  httpStatus: 201, startMs: 1_760_000_000_000, endMs: 1_760_000_000_004,
};
const mapped: RunDetail = {
  buildId, traceId, mappingStatus: 'mapped',
  timeline: sampleEventBatch.events.map((event, index) => ({ ...event, edgeId: ['entry-orders', 'stock-taken', 'audit-reserved'][index] })),
  edgeHits: {
    'entry-orders': { count: 1, eventIds: ['event-request'] },
    'stock-taken': { count: 1, eventIds: ['event-stock'] },
    'audit-reserved': { count: 1, eventIds: ['event-reserved'] },
  },
  unmappedEvents: [],
};

const normalReplies = {
  '/api/builds': summaries,
  [`/api/builds/${buildId}`]: graph,
  [`/api/builds/${buildId}/files/${sampleSnapshot.files[0]!.fileId}`]: sampleSnapshot.files[0],
  [`/api/runs/${buildId}/${traceId}`]: mapped,
  '/api/runs?projectId=demo': [] as RunSummary[],
};

const json = (body: unknown, init?: ResponseInit) => Response.json(body, init);

function makeClient(replies: Record<string, unknown> = {}, custom?: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined): typeof fetch {
  const values = { ...normalReplies, ...replies };
  return async (input, init) => {
    const path = String(input);
    return await custom?.(path, init) ?? (Object.hasOwn(values, path) ? json(values[path]) : json({}, { status: 404 }));
  };
}

function uploadFile(name: string, getFile: () => Promise<File>) {
  return { kind: 'file' as const, name, getFile };
}

function uploadDirectory(name: string, entries: () => Iterable<UploadDirectory | ReturnType<typeof uploadFile>>): UploadDirectory {
  return { kind: 'directory', name, async *values() { yield* entries(); } };
}

function openUpload(): HTMLButtonElement {
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  return screen.getByRole<HTMLButtonElement>('button', { name: '上传文件夹' });
}

test('没有运行记录时仍可按入口浏览图并打开静态函数定义', async () => {
  render(<App fetcher={makeClient()} />);
  await screen.findByText('暂无请求记录。');
  assert.equal((screen.getByLabelText('图中入口') as HTMLSelectElement).value, 'POST /orders');
  fireEvent.click(await screen.findByText('handler'));
  const panel = screen.getByTestId('source-panel');
  await within(panel).findByText('第 2 行');
  assert.ok(panel.querySelector('[data-source-line="2"][data-selected="true"]'));
  assert.ok(screen.getByText('选择一条请求查看执行实例。'));
});

test('同名路由可按源码文件区分，运行记录使用采集的实际入口', async () => {
  const otherFile = { fileId: 'file-other', path: 'other/orders.ts' };
  const otherLocation = { fileId: otherFile.fileId, start: 0, end: 1 };
  const otherEntry = { edgeId: 'entry-other', kind: 'entry', from: 'route-other', to: 'other-handler', location: otherLocation } as const;
  const duplicateGraph: BuildGraph = {
    ...graph,
    files: [...graph.files, otherFile],
    nodes: [...graph.nodes,
      { nodeId: otherEntry.from, kind: 'route', label: 'POST /orders', method: 'POST', route: '/orders', location: otherLocation },
      { nodeId: otherEntry.to, kind: 'function', label: 'otherHandler', location: otherLocation },
    ],
    edges: [...graph.edges, otherEntry],
    routes: [...graph.routes, { method: 'POST', route: '/orders', entryEdgeId: otherEntry.edgeId }],
  };
  const otherRun: RunDetail = {
    ...mapped,
    timeline: mapped.timeline.flatMap(event => event.kind === 'request' ? [{ ...event, entryEdgeId: otherEntry.edgeId, edgeId: otherEntry.edgeId }] : []),
    edgeHits: { [otherEntry.edgeId]: { count: 1, eventIds: ['event-request'] } },
  };
  render(<App fetcher={makeClient({
    '/api/builds': [{ buildId, routes: duplicateGraph.routes }],
    [`/api/builds/${buildId}`]: duplicateGraph,
    [`/api/runs/${buildId}/${traceId}`]: otherRun,
    '/api/runs?projectId=demo': [order],
  })} />);

  const selector = screen.getByLabelText('图中入口') as HTMLSelectElement;
  await within(selector).findByRole('option', { name: 'POST /orders · other/orders.ts' });
  assert.ok(within(selector).getByRole('option', { name: 'POST /orders · src/orders.ts' }));
  assert.equal(selector.value, graph.routes[0]!.entryEdgeId);
  fireEvent.change(selector, { target: { value: otherEntry.edgeId } });
  await screen.findByText('otherHandler');
  assert.equal(screen.queryByText('handler'), null);

  fireEvent.change(selector, { target: { value: graph.routes[0]!.entryEdgeId } });
  await screen.findByText('handler');
  fireEvent.click(screen.getByTestId('run-choice'));
  await screen.findByText('otherHandler');
  assert.equal(selector.value, otherEntry.edgeId);
});

test('打开没有调用图节点的项目时仍可直接查看源码文件', async () => {
  const projectBuild = { projectId: 'project-settings', projectName: 'settings', buildId: 'build-settings', routes: [] };
  const file = { fileId: 'file-settings', path: 'settings.ts', text: 'export const port = 8080;' };
  render(<App fetcher={makeClient({
    '/api/builds': [...summaries, projectBuild],
    '/api/builds/build-settings': { ...projectBuild, schemaVersion: 1, files: [{ fileId: file.fileId, path: file.path }], nodes: [], edges: [] },
    '/api/builds/build-settings/files/file-settings': file,
    '/api/runs?projectId=project-settings': [],
    '/api/run-results?projectId=project-settings': [],
  })} />);

  await screen.findByRole('option', { name: 'settings' });
  fireEvent.change(screen.getByLabelText('项目'), { target: { value: projectBuild.projectId } });
  await screen.findByText('此构建没有可显示的源码节点。');
  assert.equal(screen.queryByText('示例请求'), null);
  const result = screen.getByLabelText<HTMLSelectElement>('业务结果');
  assert.equal(result.disabled, true);
  assert.deepEqual([...result.options].map(option => option.textContent), ['全部结果']);

  fireEvent.change(screen.getByLabelText('源码文件'), { target: { value: file.fileId } });
  const source = await screen.findByLabelText('源码文本');
  assert.equal(source.querySelector('code')?.textContent, file.text);
  assert.equal(source.querySelector('[data-selected]'), null);
});

test('导入项目按实际结果筛选，重复使用的结果键在列表、时间轴和源码实例中均保留项目含义', async () => {
  const project = { buildId: 'build-appointments', projectId: 'project-appointments', projectName: '预约系统', routes: graph.routes };
  const appointment = { ...order, buildId: project.buildId, result: 'confirmed' };
  const detail = { ...mapped, buildId: project.buildId };
  const listPath = `/api/runs?projectId=${project.projectId}`;
  const view = render(<App fetcher={makeClient({
    '/api/builds': [...summaries, project],
    [`/api/builds/${project.buildId}`]: { ...graph, ...project },
    [`/api/run-results?projectId=${project.projectId}`]: ['confirmed', 'appointment.cancelled'],
    [listPath]: [appointment],
    [`${listPath}&result=confirmed`]: [appointment],
    [`/api/runs/${project.buildId}/${traceId}`]: detail,
  })} />);
  await screen.findByRole('option', { name: project.projectName });
  const projects = screen.getByLabelText('项目');
  fireEvent.change(projects, { target: { value: project.projectId } });
  const result = screen.getByLabelText<HTMLSelectElement>('业务结果');
  await within(result).findByRole('option', { name: 'appointment.cancelled' });
  assert.deepEqual([...result.options].map(option => option.textContent), ['全部结果', 'confirmed', 'appointment.cancelled']);
  fireEvent.change(result, { target: { value: 'confirmed' } });
  const record = await screen.findByTestId('run-choice');
  assert.match(record.textContent!, /201 confirmed/);
  fireEvent.click(record);
  const request = await screen.findByText('201 confirmed', { selector: '.event-result small' });
  fireEvent.click(request);
  await within(screen.getByTestId('source-instances')).findByText('201 confirmed');
  assert.doesNotMatch(view.container.textContent!, /订单已确认|库存不足/);

  fireEvent.change(projects, { target: { value: 'demo' } });
  assert.equal(result.value, '');
  assert.ok(within(result).getByRole('option', { name: '订单已确认' }));
  assert.equal(within(result).queryByRole('option', { name: 'appointment.cancelled' }), null);
});

test('旧版后台没有导入接口时提示重启并保留当前项目', async () => {
  const view = render(<App fetcher={makeClient()} />);
  await screen.findByText('暂无请求记录。');
  const input = view.container.querySelector('input[webkitdirectory]')!;
  let fallbackClicks = 0;
  input.addEventListener('click', () => { fallbackClicks += 1; });
  fireEvent.click(openUpload());
  assert.equal(fallbackClicks, 1);
  const file = { webkitRelativePath: 'example/src/index.ts', size: 22, text: async () => 'export const value = 1;' };
  fireEvent.change(input, { target: { files: [file] } });
  assert.match((await screen.findByRole('alert')).textContent ?? '', /重启本地服务/);
  assert.equal((screen.getByLabelText('项目') as HTMLSelectElement).value, 'demo');
  assert.equal((screen.getByRole('button', { name: '打开文件夹' }) as HTMLButtonElement).disabled, false);
});

test('支持目录选择时按层过滤文件，跳过依赖和产物且不打开旧选择器', async () => {
  const sourceText = 'export const answer = 42;';
  const source = uploadFile('index.ts', async () => ({ size: sourceText.length, text: async () => sourceText }) as File);
  function failAccess(): never { throw new Error('不应读取排除项'); }
  const root = uploadDirectory('sample', () => [
    uploadDirectory('node_modules', failAccess),
    uploadDirectory('.git', failAccess),
    uploadDirectory('src', () => [source, uploadDirectory('dist', failAccess), uploadFile('example.txt', failAccess)]),
  ]);
  let directoryPickerCalls = 0;
  pickerWindow.showDirectoryPicker = async options => {
    directoryPickerCalls += 1;
    assert.deepEqual(options, { mode: 'read' });
    return root;
  };
  let submitted: unknown;
  const project = { projectId: 'sample-dir', projectName: 'sample', buildId: 'sample-dir-build', routes: [] };
  const fetcher = makeClient({}, (path, init) => {
    if (path === '/api/builds') return json(submitted ? [project, ...summaries] : summaries);
    if (path !== '/api/projects/import') return;
    submitted = JSON.parse(String(init?.body));
    return json(project, { status: 201 });
  });
  const view = render(<App fetcher={fetcher} />);
  let fallbackClicks = 0;
  view.container.querySelector('input[webkitdirectory]')!.addEventListener('click', () => { fallbackClicks += 1; });

  fireEvent.click(openUpload());
  await screen.findByText('「sample」分析完成。');
  assert.equal(directoryPickerCalls, 1);
  assert.equal(fallbackClicks, 0);
  assert.deepEqual(submitted, { name: 'sample', files: [{ path: 'src/index.ts', text: sourceText }] });
});

test('取消系统目录选择会恢复上传按钮，不发送请求或显示错误', async () => {
  const selection = Promise.withResolvers<UploadDirectory>();
  pickerWindow.showDirectoryPicker = () => selection.promise;
  let requestCount = 0;
  render(<App fetcher={makeClient({}, path => {
    if (path === '/api/projects/import') requestCount += 1;
    return undefined;
  })} />);
  const upload = openUpload();
  fireEvent.click(upload);
  assert.equal(upload.disabled, true);
  await act(async () => selection.reject(new DOMException('Cancelled', 'AbortError')));
  assert.equal(upload.disabled, false);
  assert.equal(requestCount, 0);
  assert.equal(screen.queryByRole('alert'), null);
});

test('分层上传在文件数或字节超限时停止枚举，未读源码内容也不会上传', async () => {
  let bytesChecked = 0;
  let countChecked = 0;
  let contentReads = 0;
  let uploadRequests = 0;
  const file = (size: number) => ({ size, text: async () => { contentReads += 1; return 'let value;'; } }) as File;
  const oversized = uploadDirectory('oversized', function* () {
    yield uploadFile('large.ts', async () => { bytesChecked += 1; return file(projectImportByteLimit + 1); });
    yield uploadFile('skipped.ts', async () => { bytesChecked += 1; return file(1); });
  });
  const tooMany = uploadDirectory('too-many', function* () {
    for (let index = 0; index < projectImportFileLimit + 2; index++) {
      yield uploadFile(`source-${index}.ts`, async () => { countChecked += 1; return file(1); });
    }
  });
  pickerWindow.showDirectoryPicker = async () => oversized;
  render(<App fetcher={makeClient({}, path => {
    if (path === '/api/projects/import') uploadRequests += 1;
    return undefined;
  })} />);

  const upload = openUpload();
  fireEvent.click(upload);
  assert.match((await screen.findByRole('alert')).textContent ?? '', /32 MiB/);
  assert.equal(bytesChecked, 1);

  pickerWindow.showDirectoryPicker = async () => tooMany;
  fireEvent.click(upload);
  await waitFor(() => assert.equal(countChecked, projectImportFileLimit));
  assert.match((await screen.findByRole('alert')).textContent ?? '', /10,000/);
  assert.equal(contentReads, 0);
  assert.equal(uploadRequests, 0);
});

test('本机路径分析成功后恢复项目，提交失败时保留上次成功选择', async () => {
  const savedBuild = { projectId: 'project-local', projectName: 'local', buildId: 'build-local', routes: [] };
  const projectPath = 'F:\\code\\program\\project with spaces';
  const submittedPaths: string[] = [];
  let imported = false;
  const fetcher = makeClient({
    '/api/builds/build-local': { ...savedBuild, schemaVersion: 1, files: [], nodes: [], edges: [] },
    '/api/runs?projectId=project-local': [],
  }, (path, init) => {
    if (path === '/api/builds') return json(imported ? [savedBuild, ...summaries] : summaries);
    if (path !== '/api/projects/open') return;
    assert.equal(init?.method, 'POST');
    const payload = JSON.parse(String(init.body)) as { path: string };
    submittedPaths.push(payload.path);
    if (payload.path !== projectPath) return json({ code: 'invalid_path', message: '找不到文件夹。' }, { status: 400 });
    imported = true;
    return json(savedBuild, { status: 201 });
  });
  const view = render(<App fetcher={fetcher} />);
  await screen.findByText('handler');

  function submitPath(path: string) {
    fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
    fireEvent.change(screen.getByLabelText('本机文件夹路径'), { target: { value: path } });
    fireEvent.click(screen.getByRole('button', { name: '分析文件夹' }));
  }

  submitPath(`"${projectPath}"`);
  await screen.findByText('「local」分析完成。');
  await screen.findByText('此构建没有可显示的源码节点。');
  assert.equal((screen.getByLabelText('项目') as HTMLSelectElement).value, savedBuild.projectId);
  assert.equal(screen.queryByLabelText('本机文件夹路径'), null);
  assert.equal(window.location.search, `?project=${savedBuild.projectId}`);

  submitPath('F:\\code\\does-not-exist');
  assert.equal((await screen.findByRole('alert')).textContent, '找不到文件夹。');
  assert.equal((screen.getByLabelText('项目') as HTMLSelectElement).value, savedBuild.projectId);
  assert.deepEqual(submittedPaths, [projectPath, 'F:\\code\\does-not-exist']);

  view.unmount();
  window.history.replaceState(null, '', '/');
  render(<App fetcher={fetcher} />);
  await screen.findByText('此构建没有可显示的源码节点。');
  assert.equal((screen.getByLabelText('项目') as HTMLSelectElement).value, savedBuild.projectId);
  assert.equal((screen.getByLabelText('构建版本') as HTMLSelectElement).value, savedBuild.buildId);
});

test('恢复旧项目选择时使用可用构建，数据库清空后回到默认项目', async () => {
  const storedKey = 'source-trace-atlas.project';
  const newest = { projectId: 'project-local', projectName: 'local', buildId: 'build-newest', routes: [] };
  window.localStorage.setItem(storedKey, JSON.stringify({ projectId: newest.projectId, buildId: 'removed-build' }));
  window.history.replaceState(null, '', '/?project=removed-project');
  const view = render(<App fetcher={makeClient({
    '/api/builds': [newest, ...summaries],
    '/api/builds/build-newest': { ...newest, schemaVersion: 1, files: [], nodes: [], edges: [] },
    '/api/runs?projectId=project-local': [],
  })} />);
  await screen.findByText('此构建没有可显示的源码节点。');
  assert.equal((screen.getByLabelText('构建版本') as HTMLSelectElement).value, newest.buildId);
  assert.equal(window.location.search, `?project=${newest.projectId}`);

  view.unmount();
  render(<App fetcher={makeClient({ '/api/builds': [] })} />);
  await screen.findByText('暂无已登记的构建。');
  assert.equal((screen.getByLabelText('项目') as HTMLSelectElement).value, 'demo');
  await waitFor(() => assert.equal(window.localStorage.getItem(storedKey), null));
});

test('直达链接优先于已保存项目，切换时更新链接并保留其他查询参数', async () => {
  const linked = { projectId: 'project-linked', projectName: 'linked', buildId: 'build-linked', routes: [] };
  window.localStorage.setItem('source-trace-atlas.project', JSON.stringify({ projectId: 'demo', buildId }));
  window.history.replaceState(null, '', `/?project=${linked.projectId}&view=static#anchor`);
  render(<App fetcher={makeClient({
    '/api/builds': [linked, ...summaries],
    '/api/builds/build-linked': { ...linked, schemaVersion: 1, files: [], nodes: [], edges: [] },
    '/api/runs?projectId=project-linked': [],
  })} />);
  await screen.findByText('此构建没有可显示的源码节点。');
  const project = screen.getByLabelText('项目') as HTMLSelectElement;
  assert.equal(project.value, linked.projectId);

  fireEvent.change(project, { target: { value: 'demo' } });
  await screen.findByText('handler');
  assert.equal(window.location.search, '?project=demo&view=static');
  assert.equal(window.location.hash, '#anchor');
});

test('选择缺少快照的请求仍能查看时间轴和未映射状态', async () => {
  const missing = { ...order, buildId: 'earlier-build' };
  const detail: RunDetail = {
    buildId: missing.buildId, traceId, mappingStatus: 'snapshot_missing',
    timeline: sampleEventBatch.events, edgeHits: {}, unmappedEvents: sampleEventBatch.events,
  };
  render(<App fetcher={makeClient({ '/api/runs?projectId=demo': [missing], [`/api/runs/${missing.buildId}/${traceId}`]: detail })} />);
  fireEvent.click(await screen.findByTestId('run-choice'));
  await screen.findByText('源码快照缺失，仍可查看执行时间轴。');
  assert.ok(screen.getByText('缺少此构建的源码快照。'));
  assert.equal(screen.getAllByTestId('timeline-event').length, 3);
  const call = screen.getAllByTestId('timeline-event').find(row => row.dataset.eventId === 'event-reserved')!;
  fireEvent.click(call);
  const panel = screen.getByTestId('source-panel');
  assert.ok(within(panel).getByText('没有可定位的源码位置。'));
  assert.equal(call.dataset.mapped, 'false');
});

test('快速切换轨迹时忽略已过期的数据并点击当前实例定位源码', async () => {
  const previous = { ...order, traceId: '11111111111111111111111111111111' };
  const previousRun = Promise.withResolvers<Response>();
  let previousSignal: AbortSignal | null | undefined;
  const fetcher = makeClient({ '/api/runs?projectId=demo': [previous, order] }, (path, init) => {
    if (path === `/api/runs/${buildId}/${previous.traceId}`) {
      previousSignal = init?.signal;
      return previousRun.promise;
    }
  });
  render(<App fetcher={fetcher} />);
  const [first, second] = await screen.findAllByTestId('run-choice');
  const reserved = (await screen.findAllByTestId('graph-edge')).find(edge => edge.dataset.callSiteId === 'orders.auditReserved')!;
  assert.equal(reserved.dataset.hitCount, '0');
  fireEvent.click(first!);
  await waitFor(() => assert.equal(previousSignal?.aborted, false));
  fireEvent.click(second!);
  await screen.findByText('3 条边已命中');
  assert.equal((previousSignal as AbortSignal).aborted, true);
  await act(async () => previousRun.resolve(json({ ...mapped, ...previous, mappingStatus: 'partial', timeline: [], unmappedEvents: [mapped.timeline[0]] })));
  assert.equal(screen.getByTestId('mapping-status').dataset.mappingStatus, 'mapped');
  assert.equal(second?.getAttribute('aria-pressed'), 'true');
  assert.equal(reserved.dataset.hitCount, '1');

  const call = screen.getAllByTestId('timeline-event').find(row => row.dataset.eventId === 'event-reserved')!;
  fireEvent.click(call);
  const panel = screen.getByTestId('source-panel');
  await within(panel).findByText('第 4 行');
  assert.equal(screen.getByTestId('source-selection').dataset.edgeId, 'audit-reserved');
  assert.equal(call.getAttribute('aria-pressed'), 'true');
  assert.equal(reserved.getAttribute('aria-pressed'), 'true');
});

test('示例响应采用返回头给出的请求标识并等待运行记录落库', async () => {
  const eventWrite = Promise.withResolvers<Response>();
  let writes = 0;
  let capturedBody: unknown;
  const fetcher = makeClient({ '/api/runs?projectId=demo': [order] }, (path, init) => {
    if (path === '/orders') {
      assert.equal(init?.method, 'POST');
      capturedBody = JSON.parse(String(init.body));
      return json({ status: 'payment_failed' }, { status: 402, headers: { 'x-build-id': buildId, 'x-trace-id': traceId } });
    }
    if (path === `/api/runs/${buildId}/${traceId}`) {
      writes += 1;
      return writes === 1 ? json({}, { status: 404 }) : eventWrite.promise;
    }
  });
  render(<App fetcher={fetcher} />);
  fireEvent.change(screen.getByLabelText('支付场景'), { target: { value: 'declined' } });
  fireEvent.click(screen.getByRole('button', { name: '运行示例' }));
  await screen.findByText('等待采集记录落库…');
  assert.deepEqual(capturedBody, { sku: 'SKU-A', qty: 1, paymentScenario: 'declined' });
  assert.equal(screen.getByTestId('demo-result').dataset.traceId, traceId);
  await waitFor(() => assert.ok(writes >= 2));
  await act(async () => eventWrite.resolve(json(mapped)));
  await screen.findByText('3 条边已命中');
  assert.equal(screen.getByTestId('demo-result').dataset.httpStatus, '402');
  assert.equal((await screen.findByTestId('run-choice')).getAttribute('aria-pressed'), 'true');
});
