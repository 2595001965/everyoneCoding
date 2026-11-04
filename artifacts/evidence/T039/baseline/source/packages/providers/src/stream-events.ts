import type { JsonValue } from '@everyonecode/contracts';
// Persist bounded text batches instead of one journal event per transport token.
// Lifecycle/tool/usage events keep their order and always flush preceding text.
export function coalesceTextEvents<K extends string>(send: (kind: K, payload: JsonValue) => Promise<void>) {
  let pending = '', pendingKind: K | undefined, metadata: Record<string, JsonValue> = {}, firstVisible = true;
  const flush = async () => { const kind = pendingKind, delta = pending, extra = metadata; pending = ''; pendingKind = undefined; metadata = {}; if (kind !== undefined && delta) await send(kind, { ...extra, delta }); };
  return { flush, async emit(kind: K, payload: JsonValue) {
    if ((kind === 'text' || kind === 'refusal') && payload && typeof payload === 'object' && !Array.isArray(payload) && typeof payload.delta === 'string') {
      // Keep the actual first visible event for T015 latency measurements.
      if (firstVisible && payload.delta) { firstVisible = false; await send(kind, payload); return; }
      const { delta, ...extra } = payload;
      if (pendingKind !== undefined && (pendingKind !== kind || JSON.stringify(metadata) !== JSON.stringify(extra))) await flush();
      pendingKind = kind; metadata = extra; pending += delta; if (pending.length >= 128) await flush();
    } else { await flush(); await send(kind, payload); }
  } };
}
