// Engineering diagnostics only. Product identities and protocols belong to T002.
export * from './release-scope.js';
export type CheckStatus = 'passed' | 'unavailable' | 'failed';
export interface HealthCheck { name: string; status: CheckStatus; detail: string }
export interface HealthReport {
  schemaVersion: 1;
  service: 'desktop' | 'platform-api' | 'business-api';
  checkedAt: string;
  readiness: 'ready' | 'unavailable' | 'failed';
  checks: HealthCheck[];
}

export function createHealth(service: HealthReport['service'], checks: HealthCheck[]): HealthReport {
  return parseHealth({ schemaVersion: 1, service, checkedAt: new Date().toISOString(),
    readiness: checks.some(c => c.status === 'failed') ? 'failed' : checks.some(c => c.status === 'unavailable') ? 'unavailable' : 'ready', checks });
}

export function parseHealth(value: unknown): HealthReport {
  if (!value || typeof value !== 'object') throw new Error('Invalid health report');
  const v = value as Record<string, unknown>;
  if (v.schemaVersion !== 1 || typeof v.service !== 'string' || !['desktop', 'platform-api', 'business-api'].includes(v.service) ||
      typeof v.checkedAt !== 'string' || !Number.isFinite(Date.parse(v.checkedAt)) ||
      typeof v.readiness !== 'string' || !['ready', 'unavailable', 'failed'].includes(v.readiness) || !Array.isArray(v.checks) || v.checks.length < 1 || v.checks.length > 32) {
    throw new Error('Invalid health report version or fields');
  }
  const checks = v.checks.map((item: unknown): HealthCheck => {
    if (!item || typeof item !== 'object') throw new Error('Invalid health check');
    const c = item as Record<string, unknown>;
    if (typeof c.name !== 'string' || !c.name.length || c.name.length > 80 || typeof c.detail !== 'string' || c.detail.length > 500 ||
        typeof c.status !== 'string' || !['passed', 'unavailable', 'failed'].includes(c.status)) throw new Error('Invalid health check fields');
    return { name: c.name, status: c.status as CheckStatus, detail: c.detail };
  });
  const expected = checks.some(c => c.status === 'failed') ? 'failed' : checks.some(c => c.status === 'unavailable') ? 'unavailable' : 'ready';
  if (v.readiness !== expected) throw new Error('Health readiness contradicts checks');
  return { schemaVersion: 1, service: v.service as HealthReport['service'], checkedAt: v.checkedAt, readiness: expected, checks };
}

export function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error('Port must be an integer between 1 and 65535');
  const port = Number(raw);
  if (port < 1 || port > 65535) throw new Error('Port must be an integer between 1 and 65535');
  return port;
}
