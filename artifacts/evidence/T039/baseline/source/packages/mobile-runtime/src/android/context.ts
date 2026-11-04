import type { StableId } from '@everyonecode/contracts';
import { traceSchema, type Trace, type DataSourceDeclaration } from '../protocol.js';
export type InspectionContext = { pageId?: StableId; runtimeId?: string; elementId?: StableId };
export function inspectionContext(previous: InspectionContext | undefined, mode: 'run' | 'select', pageId?: StableId, runtimeId?: string, elementId?: StableId): InspectionContext {
  // Flutter clears Inspector selection when its overlay closes. Keep the last
  // explicit inspection scope for interaction; it is not a live object handle.
  const retained = !runtimeId && mode === 'run' && previous?.pageId === pageId ? previous : undefined;
  return { ...(pageId ? { pageId } : {}), ...(runtimeId ? { runtimeId, ...(elementId ? { elementId } : {}) } : retained?.runtimeId ? { runtimeId: retained.runtimeId, ...(retained.elementId ? { elementId: retained.elementId } : {}) } : {}) };
}
export function mergeTraces(previous: Trace[], observed: Trace[]): Trace[] {
  const traces = new Map(previous.map(trace => [trace.id, trace]));
  for (const trace of observed) {
    const old = traces.get(trace.id);
    // A later selection must not attribute a previously observed request to it.
    const revised = old ? { ...trace, timestamp: old.timestamp, pageId: old.pageId, runtimeId: old.runtimeId, elementId: old.elementId, dataSource: old.dataSource, sourceEvidence: old.sourceEvidence, sourceReason: old.sourceReason, sourceDeclaredAt: old.sourceDeclaredAt, sourceDeclaredBy: old.sourceDeclaredBy } : trace;
    traces.set(trace.id, traceSchema.parse(Object.fromEntries(Object.entries(revised).filter(([, value]) => value !== undefined))));
  }
  return [...traces.values()].slice(-200);
}
export function declaredTraceSource(traces: Trace[], declaration: DataSourceDeclaration | undefined): Trace[] {
  if (!declaration) return traces;
  return traces.map(trace => traceSchema.parse({ ...trace, dataSource: declaration.dataSource, sourceEvidence: 'user-declared', sourceReason: declaration.reason, sourceDeclaredAt: declaration.declaredAt, sourceDeclaredBy: declaration.declaredBy }));
}
