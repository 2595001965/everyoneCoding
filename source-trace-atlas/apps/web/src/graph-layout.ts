import type { BuildGraph, SourceEdge, SourceNode } from '@atlas/contracts';

const padding = 28;
const columnStep = 240;
const rowStep = 62;
export const graphNodeWidth = 153;
export const graphNodeHeight = 48;
export const graphHandleSize = 5;

export function edgeControls(x1: number, y1: number, x2: number, y2: number, parallel: number, owner = false) {
  const distance = x2 - x1;
  // 归属边沿用 React Flow 默认的水平贝塞尔控制点。
  const reach = owner ? (distance >= 0 ? distance / 2 : 6.25 * Math.sqrt(-distance)) : Math.max(32, distance * 0.46);
  return { c1x: x1 + reach, c1y: y1 + parallel * 30, c2x: x2 - reach, c2y: y2 + parallel * 30 };
}

export interface PositionedNode {
  node: SourceNode;
  x: number;
  y: number;
}

interface OwnerLink {
  from: string;
  to: string;
}

export interface GraphLayout {
  nodes: PositionedNode[];
  edges: SourceEdge[];
  owners: OwnerLink[];
}

function indexByOrigin<T extends OwnerLink>(items: T[]): Map<string, T[]> {
  const byOrigin = new Map<string, T[]>();
  for (const item of items) {
    const peers = byOrigin.get(item.from) ?? [];
    peers.push(item);
    byOrigin.set(item.from, peers);
  }
  return byOrigin;
}

function isProbeEdge(edge: SourceEdge): boolean {
  return edge.kind === 'call' && !edge.callSiteId.startsWith('callsite-') ||
    edge.kind === 'branch' && !edge.branchId.startsWith('branch-');
}

export function layoutGraph(graph: BuildGraph, entryEdgeId: string, full: boolean, fileId?: string): GraphLayout {
  const entry = graph.edges.find(edge => edge.edgeId === entryEdgeId);
  const owners = graph.nodes.flatMap(node => node.kind === 'condition' && node.functionNodeId ?
    [{ from: node.functionNodeId, to: node.nodeId }] : []);
  const fullByOrigin = entry ? indexByOrigin([...graph.edges, ...owners]) : undefined;
  const roots = entry ? [entry.from] : [];
  const reachable = new Set<string>(roots);
  const queue = [...roots];
  let candidates: SourceEdge[];
  if (fileId) {
    const local = new Set(graph.nodes.filter(node => node.location?.fileId === fileId).map(node => node.nodeId));
    for (const id of local) reachable.add(id);
    candidates = graph.edges.filter(edge => edge.location.fileId === fileId || local.has(edge.from) || local.has(edge.to));
    for (const { from, to } of candidates) {
      reachable.add(from);
      reachable.add(to);
    }
  } else if (fullByOrigin) {
    for (const from of queue) {
      for (const { to } of fullByOrigin.get(from) ?? []) {
        if (reachable.has(to)) continue;
        reachable.add(to);
        queue.push(to);
      }
    }
    candidates = graph.edges.filter(edge => reachable.has(edge.from) && reachable.has(edge.to));
  } else {
    for (const node of graph.nodes) reachable.add(node.nodeId);
    candidates = graph.edges;
  }

  const probes = full ? [] : candidates.filter(isProbeEdge);
  let included = reachable;
  if (fullByOrigin && probes.length) {
    included = new Set<string>();
    const nodesById = new Map(graph.nodes.map(node => [node.nodeId, node]));
    for (const edge of [...probes, ...candidates.filter(edge => edge.kind === 'entry')]) {
      included.add(edge.from);
      included.add(edge.to);
      const from = nodesById.get(edge.from);
      if (from?.kind === 'condition' && from.functionNodeId) included.add(from.functionNodeId);
    }
    // 保留从入口走向下层探针的静态调用路径。
    const incoming = new Map<string, string>();
    const visited = new Set(roots);
    const paths = [...roots];
    for (const from of paths) {
      for (const { to } of fullByOrigin.get(from) ?? []) {
        if (visited.has(to)) continue;
        incoming.set(to, from);
        visited.add(to);
        paths.push(to);
      }
    }
    for (const node of included) {
      const parent = incoming.get(node);
      if (parent) included.add(parent);
    }
  }

  const edges = included === reachable ? candidates : candidates.filter(edge => included.has(edge.from) && included.has(edge.to));
  const visibleOwners = owners.filter(link => included.has(link.from) && included.has(link.to));
  const byOrigin = indexByOrigin([...edges, ...visibleOwners]);
  if (!entry) {
    const targets = new Set([...edges, ...visibleOwners].map(link => link.to));
    for (const id of included) if (!targets.has(id)) roots.push(id);
  }
  const ranks = new Map(roots.map(nodeId => [nodeId, 0]));
  function assignRanks(ranked: string[]) {
    for (const from of ranked) {
      const rank = ranks.get(from)! + 1;
      for (const { to } of byOrigin.get(from) ?? []) {
        if (ranks.has(to)) continue;
        ranked.push(to);
        ranks.set(to, rank);
      }
    }
  }
  assignRanks([...roots]);
  // 独立的递归调用环可能没有入度为零的起点。
  for (const id of included) {
    if (ranks.has(id)) continue;
    ranks.set(id, 0);
    assignRanks([id]);
  }

  const columns = new Map<number, SourceNode[]>();
  for (const node of graph.nodes) {
    if (!included.has(node.nodeId)) continue;
    const rank = ranks.get(node.nodeId)!;
    const column = columns.get(rank) ?? [];
    column.push(node);
    columns.set(rank, column);
  }
  const maxRows = Math.max(1, ...[...columns.values()].map(column => column.length));
  const nodes = [...columns].flatMap(([column, members]) => members.map((node, row) => ({
    node,
    x: padding + column * columnStep,
    y: padding + ((maxRows - members.length) / 2 + row) * rowStep,
  })));
  return { nodes, edges, owners: visibleOwners };
}
