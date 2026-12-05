export interface SourceLocation {
  fileId: string;
  start: number;
  end: number;
}

export interface SourceFile {
  fileId: string;
  path: string;
  text: string;
}

interface NodeIdentity {
  nodeId: string;
  label: string;
}

export type SourceNode = NodeIdentity & (
  | { kind: 'route'; location: SourceLocation; method: string; route: string }
  | { kind: 'module' | 'function' | 'branch_exit'; location: SourceLocation }
  | { kind: 'condition'; location: SourceLocation; branchId: string; functionNodeId?: string }
  | { kind: 'unknown'; location?: SourceLocation }
);

interface EdgeIdentity {
  edgeId: string;
  from: string;
  to: string;
  location: SourceLocation;
}

export type SourceEdge = EdgeIdentity & (
  | { kind: 'entry' }
  | { kind: 'call'; callSiteId: string }
  | { kind: 'branch'; branchId: string; outcome: boolean }
);

export interface BuildSnapshot {
  schemaVersion: 1;
  buildId: string;
  files: SourceFile[];
  nodes: SourceNode[];
  edges: SourceEdge[];
}

export interface RouteEntry {
  method: string;
  route: string;
  entryEdgeId: string;
}

export interface BuildSummary {
  buildId: string;
  routes: RouteEntry[];
  projectId?: string;
  projectName?: string;
}

export interface ProjectBuildSummary extends BuildSummary {
  projectId: string;
  projectName: string;
}

export interface BuildGraph extends Omit<BuildSnapshot, 'files'>, BuildSummary {
  files: Omit<SourceFile, 'text'>[];
}

export interface RuntimeManifest {
  schemaVersion: 1;
  buildId: string;
  entries: Record<string, string>;
  callSiteIds: string[];
  branchIds: string[];
}

export const paymentScenarios = ['success', 'declined', 'timeout', 'retry-success'] as const;
export type PaymentScenario = typeof paymentScenarios[number];

/** @deprecated 仅保留旧版订单示例的结果代码，其他项目可使用自己的结果标识。 */
export const runResults = [
  'confirmed', 'rejected', 'payment_failed', 'payment_pending',
  'inventory', 'not_found', 'invalid_request', 'error',
] as const;
export type RunResult = string;

export function isRunResult(value: unknown): value is RunResult {
  return typeof value === 'string' && /^[\p{L}\p{N}_][\p{L}\p{N}_.:-]{0,63}(?![\s\S])/u.test(value);
}

export const errorCodes = [
  'payment_declined', 'payment_timeout', 'payment_not_sent', 'internal_error',
] as const;
export type ErrorCode = typeof errorCodes[number];

interface TimedEvent {
  eventId: string;
  spanId: string;
  startMs: number;
  endMs: number;
}

export interface RequestEvent extends TimedEvent {
  kind: 'request';
  entryEdgeId: string;
  route: string;
  method: string;
  httpStatus: number;
  result: RunResult;
}

export interface CallEvent extends TimedEvent {
  kind: 'call';
  parentSpanId: string;
  callSiteId: string;
  status: 'ok' | 'error';
  errorCode?: ErrorCode;
}

export interface BranchEvent {
  kind: 'branch';
  eventId: string;
  parentSpanId: string;
  branchId: string;
  outcome: boolean;
  atMs: number;
}

export type RuntimeEvent = RequestEvent | CallEvent | BranchEvent;

export interface EventBatch {
  schemaVersion: 1;
  buildId: string;
  traceId: string;
  events: RuntimeEvent[];
}

export type MappingStatus = 'mapped' | 'partial' | 'snapshot_missing';
export type TimelineEntry = RuntimeEvent & { edgeId?: string };

export interface EdgeHit {
  count: number;
  eventIds: string[];
}

export interface RunSummary {
  buildId: string;
  traceId: string;
  route: string;
  method: string;
  result: RunResult;
  httpStatus: number;
  startMs: number;
  endMs: number;
}

export interface RunDetail {
  buildId: string;
  traceId: string;
  mappingStatus: MappingStatus;
  timeline: TimelineEntry[];
  edgeHits: Record<string, EdgeHit>;
  unmappedEvents: RuntimeEvent[];
}

export const TRACE_ID_PATTERN = /^(?!0{32}$)[a-f0-9]{32}(?![\s\S])/;
export const SPAN_ID_PATTERN = /^(?!0{16}$)[a-f0-9]{16}(?![\s\S])/;

export function routeKey(method: string, route: string): string {
  return `${method} ${route}`;
}

export function snapshotRoutes(snapshot: BuildSnapshot): RouteEntry[] {
  const routes = new Map(snapshot.nodes.flatMap(node => node.kind === 'route' ? [[node.nodeId, node]] : []));
  return snapshot.edges.flatMap(edge => {
    const node = edge.kind === 'entry' ? routes.get(edge.from) : undefined;
    return node ? [{ method: node.method, route: node.route, entryEdgeId: edge.edgeId }] : [];
  });
}

export function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
    throw new RangeError('源码偏移超出文本范围');
  }
  let line = 1;
  let lineStart = 0;
  const lineBreaks = /\r\n|[\r\n\u2028\u2029]/g;
  for (const match of text.matchAll(lineBreaks)) {
    const nextLineStart = match.index + match[0].length;
    if (nextLineStart > offset) break;
    line += 1;
    lineStart = nextLineStart;
  }
  return { line, column: offset - lineStart + 1 };
}

