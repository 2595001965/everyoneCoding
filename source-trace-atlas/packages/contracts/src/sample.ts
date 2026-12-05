import type { BuildSnapshot, EventBatch, RuntimeManifest, SourceLocation } from './index.js';

const fileId = 'file-orders';
const source = [
  'const audit = (state: string) => state;',
  'function handler(stockAvailable: boolean) {',
  '  if (stockAvailable) {',
  '    audit("reserved");',
  '    audit("confirmed");',
  '  }',
  '  return;',
  '}',
  'app.post("/orders", handler);',
].join('\n');

function location(fragment: string, searchFrom = 0): SourceLocation {
  const start = source.indexOf(fragment, searchFrom);
  if (start === -1) throw new Error(`样本中缺少片段 ${fragment}`);
  return { fileId, start, end: start + fragment.length };
}

const routeLocation = location('app.post("/orders", handler)');
const conditionLocation = location('stockAvailable', source.indexOf('  if ('));
const trueLocation = location('{\n    audit("reserved");\n    audit("confirmed");\n  }');
const continuationLocation = location('return;');

export const sampleSnapshot: BuildSnapshot = {
  schemaVersion: 1,
  buildId: 'sample-build',
  files: [{ fileId, path: 'src/orders.ts', text: source }],
  nodes: [
    { nodeId: 'route-orders', kind: 'route', label: 'POST /orders', method: 'POST', route: '/orders', location: routeLocation },
    { nodeId: 'orders-handler', kind: 'function', label: 'handler', location: location('function handler(stockAvailable: boolean) {') },
    { nodeId: 'audit', kind: 'function', label: 'audit', location: location('const audit = (state: string) => state;') },
    {
      nodeId: 'stock-available', kind: 'condition', label: 'stockAvailable', location: conditionLocation,
      branchId: 'orders.stockAvailable', functionNodeId: 'orders-handler',
    },
    { nodeId: 'stock-true', kind: 'branch_exit', label: '为真', location: trueLocation },
    { nodeId: 'stock-false', kind: 'branch_exit', label: '继续执行', location: continuationLocation },
  ],
  edges: [
    { edgeId: 'entry-orders', kind: 'entry', from: 'route-orders', to: 'orders-handler', location: routeLocation },
    {
      edgeId: 'audit-reserved', kind: 'call', from: 'orders-handler', to: 'audit',
      location: location('audit("reserved")'), callSiteId: 'orders.auditReserved',
    },
    {
      edgeId: 'audit-confirmed', kind: 'call', from: 'orders-handler', to: 'audit',
      location: location('audit("confirmed")'), callSiteId: 'orders.auditConfirmed',
    },
    {
      edgeId: 'stock-taken', kind: 'branch', from: 'stock-available', to: 'stock-true',
      location: trueLocation, branchId: 'orders.stockAvailable', outcome: true,
    },
    {
      edgeId: 'stock-skipped', kind: 'branch', from: 'stock-available', to: 'stock-false',
      location: continuationLocation, branchId: 'orders.stockAvailable', outcome: false,
    },
  ],
};

export const sampleManifest: RuntimeManifest = {
  schemaVersion: 1,
  buildId: sampleSnapshot.buildId,
  entries: { 'POST /orders': 'entry-orders' },
  callSiteIds: ['orders.auditReserved', 'orders.auditConfirmed'],
  branchIds: ['orders.stockAvailable'],
};

const requestSpanId = '0123456789abcdef';
const startMs = 1_760_000_000_000;

export const sampleEventBatch: EventBatch = {
  schemaVersion: 1,
  buildId: sampleSnapshot.buildId,
  traceId: '0123456789abcdef0123456789abcdef',
  events: [
    {
      eventId: 'event-request', kind: 'request', spanId: requestSpanId, entryEdgeId: 'entry-orders',
      method: 'POST', route: '/orders', startMs, endMs: startMs + 4, httpStatus: 201, result: 'confirmed',
    },
    {
      eventId: 'event-stock', kind: 'branch', parentSpanId: requestSpanId,
      branchId: 'orders.stockAvailable', outcome: true, atMs: startMs + 1,
    },
    {
      eventId: 'event-reserved', kind: 'call', spanId: 'fedcba9876543210', parentSpanId: requestSpanId,
      callSiteId: 'orders.auditReserved', startMs: startMs + 1.25, endMs: startMs + 2, status: 'ok',
    },
  ],
};
