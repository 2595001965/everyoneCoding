import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import type { EventBatch, RuntimeEvent } from '@atlas/contracts';
import type { FastifyInstance } from 'fastify';

export function listen(app: FastifyInstance) {
  return app.listen({ host: '127.0.0.1', port: 0 });
}

export function eventsOf<T extends RuntimeEvent['kind']>(batch: EventBatch, kind: T) {
  return batch.events.filter((event): event is Extract<RuntimeEvent, { kind: T }> => event.kind === kind);
}

export function getBatch(response: Response, batches: EventBatch[], buildId: string) {
  assert.equal(response.headers.get('x-build-id'), buildId);
  const traceId = response.headers.get('x-trace-id');
  assert.ok(traceId, '已登记的响应应返回轨迹标识');
  const matches = batches.filter(batch => batch.traceId === traceId);
  assert.equal(matches.length, 1, `轨迹 ${traceId} 应收到一批事件`);
  return matches[0]!;
}

export function deferred() {
  return Promise.withResolvers<void>();
}

export async function within<T>(promise: Promise<T>, description: string): Promise<T> {
  const timeout = new AbortController();
  try {
    return await Promise.race([promise, setTimeout(5000, undefined, { signal: timeout.signal }).then(() => {
      throw new Error(`${description}等待超时`);
    })]);
  } finally {
    timeout.abort();
  }
}
