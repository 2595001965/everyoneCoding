export interface AuditEvent {
  orderId: string;
  sku: string;
  qty: number;
  action: 'reserved' | 'confirmed';
}

export interface AuditLog {
  record(event: AuditEvent): void;
}

export interface InMemoryAuditLog extends AuditLog {
  events: readonly AuditEvent[];
}

export function createAuditLog(): InMemoryAuditLog {
  const events: AuditEvent[] = [];
  return {
    events,
    record(event) {
      events.push({ ...event });
    },
  };
}

export function audit(log: AuditLog, event: AuditEvent): void {
  log.record(event);
}
