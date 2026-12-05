import { errorCodes, isRunResult, routeKey, SPAN_ID_PATTERN, TRACE_ID_PATTERN } from './types.js';
import type {
  BuildSnapshot,
  CallEvent,
  EventBatch,
  RuntimeEvent,
  RuntimeManifest,
  SourceEdge,
  SourceFile,
  SourceLocation,
  SourceNode,
} from './types.js';

export class ValidationError extends TypeError {
  constructor(readonly path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'ValidationError';
  }
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError(path, '应为对象');
  }
  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, path: string, allowed: string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new ValidationError(`${path}.${key}`, '不允许该字段');
  }
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new ValidationError(path, '应为字符串');
  return value;
}

function stringMatching(value: unknown, path: string, pattern: RegExp, message: string): string {
  const result = text(value, path);
  if (!pattern.test(result)) throw new ValidationError(path, message);
  return result;
}

function identifier(value: unknown, path: string): string {
  return stringMatching(value, path, /^[A-Za-z0-9_][A-Za-z0-9._:-]*(?![\s\S])/, '标识格式无效');
}

function routeMethod(value: unknown, path: string): string {
  return stringMatching(value, path, /^[A-Z]+(?![\s\S])/, '应为大写 HTTP 方法');
}

function routeTemplate(value: unknown, path: string): string {
  return stringMatching(value, path, /^\/\S*(?![\s\S])/, '应为以 / 开头的路由模板');
}

function list<T>(value: unknown, path: string, item: (value: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) throw new ValidationError(path, '应为数组');
  return value.map((member: unknown, index: number) => item(member, `${path}[${index}]`));
}

function choice<T extends string>(value: unknown, path: string, choices: readonly T[]): T {
  const match = choices.find(candidate => candidate === value);
  if (match === undefined) throw new ValidationError(path, `应为以下值之一 ${choices.join(', ')}`);
  return match;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new ValidationError(path, '应为布尔值');
  return value;
}

function unsigned(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ValidationError(path, '应为有限的非负数');
  }
  return value;
}

function integer(value: unknown, path: string): number {
  const result = unsigned(value, path);
  if (!Number.isSafeInteger(result)) throw new ValidationError(path, '应为安全整数');
  return result;
}

function version(value: unknown): 1 {
  if (value !== 1) throw new ValidationError('schemaVersion', '应为 1');
  return value;
}

function unique(values: Set<string>, value: string, path: string): void {
  if (values.has(value)) throw new ValidationError(path, `标识重复 ${value}`);
  values.add(value);
}

function sourceFile(value: unknown, path: string): SourceFile {
  const file = object(value, path);
  fields(file, path, ['fileId', 'path', 'text']);
  const relativePath = text(file.path, `${path}.path`);
  if (/[\\:\u0000-\u001f]/.test(relativePath) || relativePath.split('/').some(part => ['', '.', '..'].includes(part))) {
    throw new ValidationError(`${path}.path`, '应为项目相对路径，使用 / 分隔且不得包含 . 或 .. 路径段');
  }
  return { fileId: identifier(file.fileId, `${path}.fileId`), path: relativePath, text: text(file.text, `${path}.text`) };
}

function locationOf(files: Map<string, SourceFile>) {
  return (value: unknown, path: string): SourceLocation => {
    const location = object(value, path);
    fields(location, path, ['fileId', 'start', 'end']);
    const fileId = identifier(location.fileId, `${path}.fileId`);
    const file = files.get(fileId);
    if (!file) throw new ValidationError(`${path}.fileId`, `找不到源码文件 ${fileId}`);
    const start = integer(location.start, `${path}.start`);
    const end = integer(location.end, `${path}.end`);
    if (start > file.text.length) throw new ValidationError(`${path}.start`, '超出源码 UTF-16 长度');
    if (end < start || end > file.text.length) {
      throw new ValidationError(`${path}.end`, '不得小于 start 或超出源码 UTF-16 长度');
    }
    return { fileId, start, end };
  };
}

type ReadLocation = ReturnType<typeof locationOf>;

function sourceNode(value: unknown, path: string, readLocation: ReadLocation): SourceNode {
  const node = object(value, path);
  const kind = choice(node.kind, `${path}.kind`, ['route', 'module', 'function', 'condition', 'branch_exit', 'unknown'] as const);
  const identity = { nodeId: identifier(node.nodeId, `${path}.nodeId`), label: text(node.label, `${path}.label`) };
  if (!identity.label.trim()) throw new ValidationError(`${path}.label`, '不得为空');
  const common = ['nodeId', 'kind', 'label', 'location'];
  if (kind === 'unknown') {
    fields(node, path, common);
    return node.location === undefined ? { ...identity, kind } : { ...identity, kind, location: readLocation(node.location, `${path}.location`) };
  }
  const location = readLocation(node.location, `${path}.location`);
  if (kind === 'route') {
    fields(node, path, [...common, 'method', 'route']);
    const method = routeMethod(node.method, `${path}.method`);
    const route = routeTemplate(node.route, `${path}.route`);
    return { ...identity, kind, location, method, route };
  }
  if (kind === 'condition') {
    fields(node, path, [...common, 'branchId', 'functionNodeId']);
    const condition: Extract<SourceNode, { kind: 'condition' }> = {
      ...identity, kind, location, branchId: identifier(node.branchId, `${path}.branchId`),
    };
    if (node.functionNodeId === undefined) return condition;
    return { ...condition, functionNodeId: identifier(node.functionNodeId, `${path}.functionNodeId`) };
  }
  fields(node, path, common);
  return { ...identity, kind, location };
}

function edgeOf(value: unknown, path: string, readLocation: ReadLocation, nodes: Map<string, SourceNode>): SourceEdge {
  const edge = object(value, path);
  const kind = choice(edge.kind, `${path}.kind`, ['entry', 'call', 'branch'] as const);
  const edgeId = identifier(edge.edgeId, `${path}.edgeId`);
  const from = identifier(edge.from, `${path}.from`);
  const to = identifier(edge.to, `${path}.to`);
  const origin = nodes.get(from);
  const target = nodes.get(to);
  if (!origin) throw new ValidationError(`${path}.from`, `找不到节点 ${from}`);
  if (!target) throw new ValidationError(`${path}.to`, `找不到节点 ${to}`);
  const location = readLocation(edge.location, `${path}.location`);
  const common = ['edgeId', 'kind', 'from', 'to', 'location'];
  const identity = { edgeId, from, to, location };
  if (kind === 'entry') {
    fields(edge, path, common);
    if (origin.kind !== 'route') throw new ValidationError(`${path}.from`, '入口边起点应为路由');
    if (target.kind !== 'function') throw new ValidationError(`${path}.to`, '入口边终点应为函数');
    return { ...identity, kind };
  }
  if (kind === 'call') {
    fields(edge, path, [...common, 'callSiteId']);
    if (origin.kind !== 'function' && origin.kind !== 'module') throw new ValidationError(`${path}.from`, '调用边起点应为函数或模块');
    if (target.kind !== 'function' && target.kind !== 'unknown') {
      throw new ValidationError(`${path}.to`, '调用边终点应为函数或未知调用目标');
    }
    return { ...identity, kind, callSiteId: identifier(edge.callSiteId, `${path}.callSiteId`) };
  }
  fields(edge, path, [...common, 'branchId', 'outcome']);
  if (origin.kind !== 'condition') throw new ValidationError(`${path}.from`, '分支边起点应为条件');
  if (target.kind !== 'branch_exit') throw new ValidationError(`${path}.to`, '分支边终点应为分支出口');
  const branchId = identifier(edge.branchId, `${path}.branchId`);
  if (origin.branchId !== branchId) throw new ValidationError(`${path}.branchId`, '应与起点条件的标识一致');
  return { ...identity, kind, branchId, outcome: boolean(edge.outcome, `${path}.outcome`) };
}

export function validateSnapshot(input: unknown, { allowDuplicateRoutes = false } = {}): BuildSnapshot {
  const data = object(input, 'snapshot');
  fields(data, 'snapshot', ['schemaVersion', 'buildId', 'files', 'nodes', 'edges']);
  const schemaVersion = version(data.schemaVersion);
  const buildId = identifier(data.buildId, 'buildId');
  const files = list(data.files, 'files', sourceFile);
  const fileIds = new Set<string>();
  const filePaths = new Set<string>();
  files.forEach((file, index) => {
    unique(fileIds, file.fileId, `files[${index}].fileId`);
    unique(filePaths, file.path, `files[${index}].path`);
  });
  const readLocation = locationOf(new Map(files.map(file => [file.fileId, file])));
  const nodes = list(data.nodes, 'nodes', (value, path) => sourceNode(value, path, readLocation));
  const nodeIds = new Set<string>();
  const routeKeys = new Set<string>();
  const branchIds = new Set<string>();
  const nodesById = new Map(nodes.map(node => [node.nodeId, node]));
  nodes.forEach((node, index) => {
    const path = `nodes[${index}]`;
    unique(nodeIds, node.nodeId, `${path}.nodeId`);
    if (!allowDuplicateRoutes && node.kind === 'route') unique(routeKeys, routeKey(node.method, node.route), `${path}.route`);
    if (node.kind === 'condition') {
      unique(branchIds, node.branchId, `${path}.branchId`);
      if (node.functionNodeId !== undefined && nodesById.get(node.functionNodeId)?.kind !== 'function') {
        throw new ValidationError(`${path}.functionNodeId`, '找不到所属函数节点');
      }
    }
  });
  const edges = list(data.edges, 'edges', (value, path) => edgeOf(value, path, readLocation, nodesById));
  const edgeIds = new Set<string>();
  const callSiteIds = new Set<string>();
  const branchOutcomes = new Map<string, Map<boolean, string>>();
  const routeEntries = new Set<string>();
  edges.forEach((edge, index) => {
    const path = `edges[${index}]`;
    unique(edgeIds, edge.edgeId, `${path}.edgeId`);
    if (edge.kind === 'entry') unique(routeEntries, edge.from, `${path}.from`);
    if (edge.kind === 'call') unique(callSiteIds, edge.callSiteId, `${path}.callSiteId`);
    if (edge.kind === 'branch') {
      const outcomes = branchOutcomes.get(edge.branchId) ?? new Map<boolean, string>();
      if (outcomes.has(edge.outcome) || outcomes.get(!edge.outcome) === edge.to) {
        throw new ValidationError(`${path}.outcome`, '条件应有两个独立的真假出口');
      }
      outcomes.set(edge.outcome, edge.to);
      branchOutcomes.set(edge.branchId, outcomes);
    }
  });
  nodes.forEach((node, index) => {
    if (node.kind === 'route' && !routeEntries.has(node.nodeId)) {
      throw new ValidationError(`nodes[${index}].nodeId`, '路由缺少入口边');
    }
    if (node.kind === 'condition' && branchOutcomes.get(node.branchId)?.size !== 2) {
      throw new ValidationError(`nodes[${index}].branchId`, '条件缺少真假分支出口');
    }
  });
  return { schemaVersion, buildId, files, nodes, edges };
}

function eventOf(value: unknown, path: string): RuntimeEvent {
  const event = object(value, path);
  const kind = choice(event.kind, `${path}.kind`, ['request', 'call', 'branch'] as const);
  const eventId = identifier(event.eventId, `${path}.eventId`);
  if (kind === 'branch') {
    fields(event, path, ['eventId', 'kind', 'parentSpanId', 'branchId', 'outcome', 'atMs']);
    const parentSpanId = stringMatching(event.parentSpanId, `${path}.parentSpanId`, SPAN_ID_PATTERN, 'OpenTelemetry span 标识无效');
    const branchId = identifier(event.branchId, `${path}.branchId`);
    const outcome = boolean(event.outcome, `${path}.outcome`);
    const atMs = unsigned(event.atMs, `${path}.atMs`);
    return { eventId, kind, parentSpanId, branchId, outcome, atMs };
  }
  const spanId = stringMatching(event.spanId, `${path}.spanId`, SPAN_ID_PATTERN, 'OpenTelemetry span 标识无效');
  const startMs = unsigned(event.startMs, `${path}.startMs`);
  const endMs = unsigned(event.endMs, `${path}.endMs`);
  if (endMs < startMs) throw new ValidationError(`${path}.endMs`, '不得早于 startMs');
  const timed = { eventId, spanId, startMs, endMs };
  const common = ['eventId', 'kind', 'spanId', 'startMs', 'endMs'];
  if (kind === 'request') {
    fields(event, path, [...common, 'entryEdgeId', 'method', 'route', 'httpStatus', 'result']);
    const entryEdgeId = identifier(event.entryEdgeId, `${path}.entryEdgeId`);
    const method = routeMethod(event.method, `${path}.method`);
    const route = routeTemplate(event.route, `${path}.route`);
    const httpStatus = integer(event.httpStatus, `${path}.httpStatus`);
    if (httpStatus < 100 || httpStatus > 599) throw new ValidationError(`${path}.httpStatus`, 'HTTP 状态应在 100 至 599 之间');
    const result = event.result;
    if (!isRunResult(result)) throw new ValidationError(`${path}.result`, '应为 1 至 64 个字符的业务结果标识');
    return { ...timed, kind, entryEdgeId, method, route, httpStatus, result };
  }
  fields(event, path, [...common, 'parentSpanId', 'callSiteId', 'status', 'errorCode']);
  const parentSpanId = stringMatching(event.parentSpanId, `${path}.parentSpanId`, SPAN_ID_PATTERN, 'OpenTelemetry span 标识无效');
  if (spanId === parentSpanId) throw new ValidationError(`${path}.parentSpanId`, '调用不能是自己的父级');
  const callSiteId = identifier(event.callSiteId, `${path}.callSiteId`);
  const status = choice(event.status, `${path}.status`, ['ok', 'error'] as const);
  const call: CallEvent = { ...timed, kind, parentSpanId, callSiteId, status };
  if (event.errorCode === undefined) return call;
  if (status !== 'error') throw new ValidationError(`${path}.errorCode`, '只有失败的调用可以附带错误码');
  return { ...call, errorCode: choice(event.errorCode, `${path}.errorCode`, errorCodes) };
}

export function validateEventBatch(input: unknown): EventBatch {
  const data = object(input, 'batch');
  fields(data, 'batch', ['schemaVersion', 'buildId', 'traceId', 'events']);
  const schemaVersion = version(data.schemaVersion);
  const buildId = identifier(data.buildId, 'buildId');
  const traceId = stringMatching(data.traceId, 'traceId', TRACE_ID_PATTERN, 'OpenTelemetry trace 标识无效');
  const events = list(data.events, 'events', eventOf);
  return { schemaVersion, buildId, traceId, events };
}

export function validateManifest(input: unknown): RuntimeManifest {
  const data = object(input, 'manifest');
  fields(data, 'manifest', ['schemaVersion', 'buildId', 'entries', 'callSiteIds', 'branchIds']);
  const schemaVersion = version(data.schemaVersion);
  const buildId = identifier(data.buildId, 'buildId');
  const entryIds = new Set<string>();
  const entries = Object.fromEntries(Object.entries(object(data.entries, 'entries')).map(([key, value]) => {
    const path = `entries[${JSON.stringify(key)}]`;
    const separator = key.indexOf(' ');
    if (separator < 0) throw new ValidationError(path, '入口键应包含 HTTP 方法和路由模板');
    routeMethod(key.slice(0, separator), path);
    routeTemplate(key.slice(separator + 1), path);
    const edgeId = identifier(value, path);
    unique(entryIds, edgeId, path);
    return [key, edgeId];
  }));
  const callSiteIds = list(data.callSiteIds, 'callSiteIds', identifier);
  const branchIds = list(data.branchIds, 'branchIds', identifier);
  const probeIds = new Set<string>();
  callSiteIds.forEach((id, index) => unique(probeIds, id, `callSiteIds[${index}]`));
  branchIds.forEach((id, index) => unique(probeIds, id, `branchIds[${index}]`));
  return { schemaVersion, buildId, entries, callSiteIds, branchIds };
}
