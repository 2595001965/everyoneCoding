import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { lineAndColumn, snapshotRoutes, validateManifest, validateSnapshot } from '@atlas/contracts';
import type { BuildSnapshot, SourceEdge } from '@atlas/contracts';
import { buildFolderIndex, buildIndex, FolderIndexError, writeIndex } from '../src/index.js';

const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const demoDirectory = join(workspace, 'examples', 'orders');
const demoConfig = join(demoDirectory, 'tsconfig.json');
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

async function fixture(t: TestContext): Promise<string> {
  const directory = join(workspace, '.local');
  await mkdir(directory, { recursive: true });
  const path = await mkdtemp(join(directory, 'index-fixture-'));
  t.after(async () => {
    const target = await realpath(path);
    const child = relative(await realpath(directory), target);
    assert.ok(child.startsWith('index-fixture-') && !child.includes(sep) && !isAbsolute(child));
    await rm(target, { recursive: true });
  });
  return path;
}

async function writeProject(directory: string, sources: Record<string, string>): Promise<string> {
  const configPath = join(directory, 'tsconfig.json');
  await mkdir(join(directory, 'src'));
  await writeFile(configPath, JSON.stringify({ extends: '../../tsconfig.json', include: ['src/**/*.ts'], exclude: [] }));
  await Promise.all(Object.entries(sources).map(([path, source]) => writeFile(join(directory, path), source)));
  return configPath;
}

function sourceForEdge(snapshot: BuildSnapshot, edge: SourceEdge) {
  const { fileId, start, end } = edge.location;
  const file = snapshot.files.find(candidate => candidate.fileId === fileId);
  assert.ok(file);
  return { file, excerpt: file.text.slice(start, end), ...lineAndColumn(file.text, start) };
}

function markedCall(snapshot: BuildSnapshot, id: string) {
  const edge = snapshot.edges.find(candidate => candidate.kind === 'call' && candidate.callSiteId === id);
  assert.ok(edge?.kind === 'call', `缺少调用标记 ${id}`);
  return edge;
}

test('示例索引保留两个实际入口、审计调用点、库存真假出口与动态调用', () => {
  const { snapshot, manifest } = buildIndex(demoConfig);
  const paths = snapshot.files.map(file => file.path);
  assert.deepEqual(paths, [...paths].sort());
  assert.ok(paths.every(path => /^src\/.+\.ts$/.test(path)));
  for (const file of ['audit', 'index', 'inventory', 'payment']) assert.ok(paths.includes(`src/${file}.ts`));
  const routes = snapshotRoutes(snapshot);
  assert.deepEqual(routes.map(route => [route.method, route.route]), [
    ['POST', '/orders'], ['GET', '/inventory/:sku'],
  ]);
  const nodes = new Map(snapshot.nodes.map(node => [node.nodeId, node]));
  const entry = (key: string) => snapshot.edges.find(edge => edge.edgeId === manifest.entries[key]);
  const orders = entry('POST /orders');
  const inventory = entry('GET /inventory/:sku');
  assert.ok(orders?.kind === 'entry' && inventory?.kind === 'entry');
  assert.equal(nodes.get(orders.to)?.label, 'placeOrder');
  assert.equal(nodes.get(inventory.to)?.label, 'readInventory');
  assert.match(sourceForEdge(snapshot, orders).excerpt, /^app\.post/);

  const reserved = markedCall(snapshot, 'orders.auditReserved');
  const confirmed = markedCall(snapshot, 'orders.auditConfirmed');
  assert.equal(reserved.to, confirmed.to);
  assert.equal(nodes.get(reserved.to)?.label, 'audit');
  assert.equal(reserved.from, orders.to);
  assert.equal(confirmed.from, orders.to);
  assert.notEqual(reserved.edgeId, confirmed.edgeId);
  const reservedSource = sourceForEdge(snapshot, reserved);
  const confirmedSource = sourceForEdge(snapshot, confirmed);
  assert.notEqual(reservedSource.line, confirmedSource.line);
  assert.match(reservedSource.excerpt, /^audit\(.*reserved/);
  assert.match(confirmedSource.excerpt, /^audit\(.*confirmed/);
  assert.equal(markedCall(snapshot, 'inventory.lookup').from, inventory.to);
  assert.ok(manifest.callSiteIds.includes('orders.charge'));

  const branch = snapshot.nodes.find(node => node.kind === 'condition' && node.branchId === 'orders.stockAvailable');
  assert.ok(branch?.kind === 'condition');
  assert.equal(branch.functionNodeId, orders.to);
  const outlets = snapshot.edges.filter(edge => edge.kind === 'branch' && edge.from === branch.nodeId);
  assert.deepEqual(outlets.map(edge => edge.kind === 'branch' && edge.outcome), [true, false]);
  assert.equal(outlets[1]?.location.start, outlets[1]?.location.end);
  assert.ok(manifest.branchIds.includes('orders.stockAvailable'));

  const dispatch = snapshot.edges.find(edge => edge.kind === 'call' && sourceForEdge(snapshot, edge).excerpt === 'payment.charge(input)');
  assert.ok(dispatch);
  assert.equal(nodes.get(dispatch.to)?.kind, 'unknown');
});

test('普通 TypeScript 支持跨文件别名、箭头入口和 if/else，同名本地函数仍是普通调用', async t => {
  const directory = await fixture(t);
  const config = await writeProject(directory, {
    'src/worker.ts': 'export const work = (value: number) => value * 2;\n',
    'src/service.ts': `import Fastify from 'fastify';
import { work as importedWork } from './worker.js';
const workAlias = importedWork;
const app = Fastify();
app.get('/plain', () => run(1, { send: importedWork }));
function at<T>(_key: string, thunk: () => T): T { return thunk(); }
function decision(_key: string, value: boolean) { return value; }
interface Adapter { send(value: number): number; }
function run(input: number, adapter: Adapter) {
  at('local.call', () => 0);
  if (decision('local.branch', input > 0)) {
    const label = '😀'; importedWork(label.length);
  } else {
    workAlias(2);
  }
  return adapter.send(input);
}
`,
    'outside.ts': 'export function notInProject() { throw new Error(); }\n',
  });
  const { snapshot, manifest } = buildIndex(config);
  assert.deepEqual(snapshot.files.map(file => file.path), ['src/service.ts', 'src/worker.ts']);
  assert.deepEqual(manifest.callSiteIds, []);
  assert.deepEqual(manifest.branchIds, []);
  const plain = snapshot.edges.find(edge => edge.edgeId === manifest.entries['GET /plain']);
  assert.ok(plain?.kind === 'entry');
  assert.equal(snapshot.nodes.find(node => node.nodeId === plain.to)?.kind, 'function');

  const worker = snapshot.nodes.find(node => node.label === 'work');
  assert.ok(worker);
  const links = snapshot.edges.filter(edge => edge.kind === 'call' && edge.to === worker.nodeId);
  assert.deepEqual(links.map(edge => sourceForEdge(snapshot, edge).excerpt), ['importedWork(label.length)', 'workAlias(2)']);
  assert.notEqual(links[0]?.edgeId, links[1]?.edgeId);
  assert.equal(sourceForEdge(snapshot, links[0]!).column, "    const label = '😀'; ".length + 1);
  const branch = snapshot.nodes.find(node => node.kind === 'condition');
  assert.ok(branch?.kind === 'condition');
  assert.match(branch.label, /decision\('local.branch'/);
  const paths = snapshot.edges.filter(edge => edge.kind === 'branch' && edge.from === branch.nodeId);
  assert.deepEqual(paths.map(edge => edge.kind === 'branch' && edge.outcome), [true, false]);
  assert.match(sourceForEdge(snapshot, paths[1]!).excerpt, /workAlias\(2\)/);
  const dynamic = snapshot.nodes.find(node => node.label === 'adapter.send');
  assert.equal(dynamic?.kind, 'unknown');
});

test('源码副本可复现，插入一行生成新构建并保留原始源码位置', async t => {
  const directory = await fixture(t);
  await cp(join(demoDirectory, 'src'), join(directory, 'src'), { recursive: true });
  const config = join(directory, 'tsconfig.json');
  await writeFile(config, JSON.stringify({ ...JSON.parse(await readFile(demoConfig, 'utf8')), exclude: [] }));
  const output = join(directory, 'builds');
  const first = await writeIndex(config, output);
  assert.deepEqual(first.snapshot, buildIndex(demoConfig).snapshot);
  assert.deepEqual(first, await writeIndex(config, output));
  assert.deepEqual(validateSnapshot(JSON.parse(await readFile(first.snapshotPath, 'utf8'))), first.snapshot);
  assert.deepEqual(validateManifest(JSON.parse(await readFile(first.manifestPath, 'utf8'))), first.manifest);

  const before = sourceForEdge(first.snapshot, markedCall(first.snapshot, 'orders.auditReserved'));
  const path = join(directory, before.file.path);
  const lines = (await readFile(path, 'utf8')).split('\n');
  lines.splice(before.line - 1, 0, '      // 在调用前插入一行');
  await writeFile(path, lines.join('\n'));
  const second = await writeIndex(config, output);
  const after = sourceForEdge(second.snapshot, markedCall(second.snapshot, 'orders.auditReserved'));
  assert.notEqual(first.snapshot.buildId, second.snapshot.buildId);
  assert.equal(after.line, before.line + 1);
  assert.equal(after.excerpt, before.excerpt);
  assert.deepEqual(validateSnapshot(JSON.parse(await readFile(first.snapshotPath, 'utf8'))), first.snapshot);

  await writeFile(config, JSON.stringify({
    extends: '../../tsconfig.json', include: ['src/**/*.ts'], exclude: [], compilerOptions: { target: 'ES2023' },
  }));
  assert.notEqual(second.snapshot.buildId, buildIndex(config).snapshot.buildId);
});

test('共享探针别名命中真实符号，重复键让 CLI 失败并指出两个位置', async t => {
  const directory = await fixture(t);
  const config = await writeProject(directory, {
    'src/probes.ts': "export { at as watch } from '@atlas/probes';\n",
    'src/service.ts': `import { watch } from './probes.js';
import * as probes from '@atlas/probes';
function target() { return true; }
export function run() {
  watch('example.call', () => target());
  if (probes.decision('example.condition', target())) return;
}
`,
  });
  const { snapshot, manifest } = buildIndex(config);
  assert.deepEqual(manifest.callSiteIds, ['example.call']);
  assert.deepEqual(manifest.branchIds, ['example.condition']);
  assert.equal(sourceForEdge(snapshot, markedCall(snapshot, 'example.call')).excerpt, 'target()');
  const path = join(directory, 'src', 'service.ts');
  await writeFile(path, (await readFile(path, 'utf8')).replace('example.condition', 'example.call'));
  await assert.rejects(promisify(execFile)(process.execPath, [
    '--import', 'tsx', cli, '--project', config, '--out', join(directory, 'builds'),
  ], { cwd: workspace }), (error: Error & { code?: number; stderr?: string }) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr ?? '', /src\/service\.ts:6:\d+ 标记 example\.call 重复/);
    assert.match(error.stderr ?? '', /首次声明位于 src\/service\.ts:5:\d+/);
    return true;
  });
});

test('导入项目读取目录内的配置引用、识别 Fastify 入口并解析源码别名', () => {
  const files = [
    { path: 'tsconfig.json', text: '{"files": [], "references": [{"path": "./tsconfig.app.json"}]}' },
    { path: 'tsconfig.app.json', text: '{"extends": "./config/base.json", "include": ["src"]}' },
    { path: 'config/base.json', text: '{"compilerOptions": {"module": "esnext", "moduleResolution": "bundler", "paths": {"@/*": ["../src/*"]}}}' },
    { path: 'src/worker.ts', text: 'export const worker = () => true;' },
    { path: 'src/server.ts', text: `import Fastify from 'fastify';
import { worker } from '@/worker';
const server = Fastify();
server.get('/ready', () => worker());` },
    { path: 'excluded.ts', text: 'export function excluded() {}' },
  ];
  const { snapshot } = buildFolderIndex(files, 'first');
  assert.deepEqual(snapshot.files.map(file => file.path), ['src/server.ts', 'src/worker.ts']);
  assert.equal(snapshotRoutes(snapshot)[0]?.route, '/ready');
  const worker = snapshot.nodes.find(node => node.label === 'worker');
  assert.ok(worker && snapshot.edges.some(edge => edge.kind === 'call' && edge.to === worker.nodeId));
  assert.deepEqual(buildFolderIndex(files.toReversed(), 'first').snapshot, snapshot);
  assert.notEqual(buildFolderIndex(files, 'second').snapshot.buildId, snapshot.buildId);
});

test('导入无配置的 JavaScript 项目，同时隔离 TypeScript 配置的本机路径', () => {
  const source = { path: 'src/index.js', text: 'export function greet() { return "hello"; }' };
  const { snapshot } = buildFolderIndex([source], 'javascript');
  assert.equal(snapshot.nodes[0]?.label, 'greet');
  assert.equal(snapshot.files[0]?.path, source.path);

  const outside = join(demoDirectory, 'tsconfig.json');
  const config = { path: 'tsconfig.json', text: JSON.stringify({ extends: outside, include: ['src'], compilerOptions: { allowJs: true } }) };
  assert.throws(() => buildFolderIndex([config, source], 'javascript'), FolderIndexError);
});

test('多应用目录保留相同路由的各处入口，并从运行清单移除歧义映射', () => {
  const files = ['apps/first.ts', 'apps/second.ts', 'templates/backend.ts'].map(path => ({
    path,
    text: `import Fastify from 'fastify';
const app = Fastify();
app.get('/health/live', () => ({ live: true }));`,
  }));
  files[0]!.text += `\napp.get('/health/ready', () => ({ ready: true }));`;

  const { snapshot, manifest } = buildFolderIndex(files, 'workspace');
  const routes = snapshotRoutes(snapshot);
  const live = routes.filter(route => route.route === '/health/live');
  assert.equal(live.length, 3);
  assert.equal(new Set(live.map(route => route.entryEdgeId)).size, 3);
  assert.deepEqual(snapshot.edges.filter(edge => live.some(route => route.entryEdgeId === edge.edgeId))
    .map(edge => sourceForEdge(snapshot, edge).file.path), files.map(file => file.path));
  assert.equal(manifest.entries['GET /health/live'], undefined);
  assert.equal(manifest.entries['GET /health/ready'], routes.find(route => route.route === '/health/ready')?.entryEdgeId);
  assert.deepEqual(validateSnapshot(snapshot, { allowDuplicateRoutes: true }), snapshot);
  assert.throws(() => validateSnapshot(snapshot), /标识重复 GET \/health\/live/);
});

test('从单一入口收录本地依赖、模块启动、构造及实例和对象方法的真实调用点', () => {
  const files = [
    { path: 'tsconfig.json', text: '{"files":["src/app.ts"],"compilerOptions":{"module":"esnext","moduleResolution":"bundler"}}' },
    { path: 'src/app.ts', text: `import Fastify from 'fastify';
import { Library, catalogue } from './library';
const library = new Library();
const server = Fastify();
server.patch('/books/:id', () => library.update());
catalogue.start();` },
    { path: 'src/library.ts', text: `function openShelf() { return 1; }
function start() { return openShelf(); }
export const catalogue = { start, save() { return openShelf(); }, next: () => openShelf() };
export class Library {
  constructor() { catalogue['next'](); }
  update() { return catalogue.save(); }
}` },
    { path: 'unused.ts', text: 'function unrelated() {}' },
  ];
  const { snapshot, manifest } = buildFolderIndex(files, 'library');
  assert.deepEqual(snapshot.files.map(file => file.path), ['src/app.ts', 'src/library.ts']);
  const nodes = new Map(snapshot.nodes.map(node => [node.nodeId, node]));
  const entry = snapshot.edges.find(edge => edge.edgeId === manifest.entries['PATCH /books/:id']);
  assert.ok(entry?.kind === 'entry');
  const call = (text: string) => {
    const edge = snapshot.edges.find(candidate => candidate.kind === 'call' && sourceForEdge(snapshot, candidate).excerpt === text);
    assert.ok(edge, text);
    return [nodes.get(edge.from), nodes.get(edge.to)] as const;
  };
  const [module, constructor] = call('new Library()');
  assert.equal(module?.kind, 'module');
  assert.equal(module.label, 'src/app.ts');
  assert.equal(constructor?.label, 'Library.constructor');
  assert.deepEqual(call("catalogue['next']()").map(node => node?.label), ['Library.constructor', 'next']);
  assert.equal(call('library.update()')[0]?.nodeId, entry.to);
  assert.equal(call('library.update()')[1]?.label, 'update');
  assert.deepEqual(call('catalogue.save()').map(node => node?.label), ['update', 'save']);
  assert.deepEqual(call('catalogue.start()').map(node => node?.label), ['src/app.ts', 'start']);
});

test('导入项目的别名探针映射到实际业务代码，保留本地同名函数的静态调用', () => {
  const files = [
    { path: 'src/observe.ts', text: `export { at as observe, decision } from '@atlas/probes';` },
    { path: 'src/book.ts', text: `import * as probes from './observe';
function available() { return true; }
function at(key: string, run: () => boolean) { return run(); }
export function reserve() {
  if (probes.decision('library.available', available())) return probes.observe('library.reserve', () => available());
  return at('local', () => false);
}` },
  ];
  const { snapshot, manifest } = buildFolderIndex(files, 'library');
  assert.deepEqual(manifest.callSiteIds, ['library.reserve']);
  assert.deepEqual(manifest.branchIds, ['library.available']);
  assert.equal(sourceForEdge(snapshot, markedCall(snapshot, 'library.reserve')).excerpt, 'available()');
  assert.ok(snapshot.nodes.some(node => node.kind === 'function' && node.label === 'at'));
});

test('跨文件 new 绑定隐式构造，实例字段保留所属构造函数，动态构造与联合分派保留未知', () => {
  const { snapshot } = buildFolderIndex([
    { path: 'models.ts', text: `function makePages() { return []; }
function fieldName() { return 'name' as const; }
export class Book {
  [fieldName()] = makePages();
  static sample = makePages();
  read() { return 1; }
}
export class Journal { read() { return 2; } }` },
    { path: 'entry.ts', text: `import { Book as BoundBook, Journal } from './models';
const Model = BoundBook;
new Model();
export function dynamic(ctor: typeof BoundBook, item: BoundBook | Journal) { new ctor(); item.read(); }` },
  ], 'library');
  const nodes = new Map(snapshot.nodes.map(node => [node.nodeId, node]));
  const links = snapshot.edges.map(edge => ({ from: nodes.get(edge.from), to: nodes.get(edge.to), text: sourceForEdge(snapshot, edge).excerpt }));
  const construct = links.find(link => link.text === 'new Model()');
  assert.equal(construct?.to?.label, 'Book.constructor');
  assert.equal(construct?.from?.kind, 'module');
  const initializers = links.filter(link => link.text === 'makePages()');
  assert.deepEqual(initializers.map(link => [link.from?.label, link.to?.label]), [['Book.constructor', 'makePages'], ['models.ts', 'makePages']]);
  assert.equal(construct.to.nodeId, initializers[0]?.from?.nodeId);
  assert.equal(links.find(link => link.text === 'fieldName()')?.from?.kind, 'module');
  assert.equal(links.find(link => link.text === 'new ctor()')?.to?.kind, 'unknown');
  assert.equal(links.find(link => link.text === 'item.read()')?.to?.kind, 'unknown');
});

test('CLI 配置以 TypeScript 入口引用本地 JavaScript 实现时收录完整调用链', async t => {
  const directory = await fixture(t);
  const config = await writeProject(directory, {
    'src/start.ts': `import { archive } from './archive.js';\narchive();`,
    'src/archive.js': `export function archive() { return 'ready'; }`,
    'src/unused.ts': 'export function unused() {}',
  });
  await writeFile(config, JSON.stringify({ files: ['src/start.ts'], compilerOptions: { allowJs: true } }));
  const { snapshot } = buildIndex(config);
  assert.deepEqual(snapshot.files.map(file => file.path), ['src/archive.js', 'src/start.ts']);
  const archive = snapshot.nodes.find(node => node.kind === 'function' && node.label === 'archive');
  const module = snapshot.nodes.find(node => node.kind === 'module' && node.label === 'src/start.ts');
  assert.ok(archive && module && snapshot.edges.some(edge => edge.kind === 'call' && edge.from === module.nodeId && edge.to === archive.nodeId));
});
