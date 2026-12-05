import type { BuildGraph, EdgeHit, RunDetail, RuntimeEvent } from '@atlas/contracts';

function edgeLookup(graph: BuildGraph | undefined): (event: RuntimeEvent) => string | undefined {
  if (!graph) return () => undefined;
  const entries = new Map(graph.routes.map(route => [route.entryEdgeId, route]));
  const calls = new Map<string, string>();
  const branches = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.kind === 'call') calls.set(edge.callSiteId, edge.edgeId);
    if (edge.kind === 'branch') branches.set(`${edge.branchId}:${edge.outcome}`, edge.edgeId);
  }
  return event => {
    switch (event.kind) {
      case 'request': {
        const route = entries.get(event.entryEdgeId);
        return route?.method === event.method && route.route === event.route ? event.entryEdgeId : undefined;
      }
      case 'call':
        return calls.get(event.callSiteId);
      case 'branch':
        return branches.get(`${event.branchId}:${event.outcome}`);
    }
  };
}

export function overlayRun(
  buildId: string,
  traceId: string,
  events: RuntimeEvent[],
  graph: BuildGraph | undefined,
): RunDetail {
  const findEdge = edgeLookup(graph);
  const hits = new Map<string, EdgeHit>();
  const unmappedEvents: RuntimeEvent[] = [];
  const timeline = events.map(event => {
    const edgeId = findEdge(event);
    if (edgeId === undefined) {
      unmappedEvents.push(event);
      return event;
    }
    const hit = hits.get(edgeId) ?? { count: 0, eventIds: [] };
    hit.count += 1;
    hit.eventIds.push(event.eventId);
    hits.set(edgeId, hit);
    return { ...event, edgeId };
  });
  return {
    buildId,
    traceId,
    mappingStatus: graph ? unmappedEvents.length ? 'partial' : 'mapped' : 'snapshot_missing',
    timeline,
    edgeHits: Object.fromEntries(hits),
    unmappedEvents,
  };
}
