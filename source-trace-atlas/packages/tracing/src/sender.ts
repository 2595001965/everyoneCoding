import type { EventBatch } from '@atlas/contracts';

export type EventSender = (batch: EventBatch) => void | Promise<void>;

export class DeliveryError extends Error {
  constructor(status?: number) {
    super(status ? `接收服务返回 HTTP ${status}` : '无法连接运行事件接收服务');
  }
}

export function createHttpEventSender(apiOrigin: string, fetchEvents: typeof fetch = fetch): EventSender {
  const endpoint = new URL('/api/events', apiOrigin);
  return async batch => {
    const body = JSON.stringify(batch);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetchEvents(endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
        signal: AbortSignal.timeout(2500),
      }).catch(() => undefined);
      if (response) await response.body?.cancel().catch(() => undefined);
      if (response?.ok) return;
      if (attempt === 1 || (response && response.status < 500 && response.status !== 429)) {
        throw new DeliveryError(response?.status);
      }
    }
  };
}
