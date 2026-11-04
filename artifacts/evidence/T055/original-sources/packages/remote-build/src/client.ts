import { toContractError } from '@everyonecode/contracts';
import { logChunkSchema, runnerCapabilitiesSchema, buildStatusSchema, snapshotSchema, buildParamsSchema, type BuildParams, type BuildSnapshot, type BuildStatus, type LogChunk, type RunnerCapabilities } from './protocol.js';

export interface RemoteBuildTransport { (input: {
  method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown;
}): Promise<unknown> }

export class RemoteBuildClient {
  readonly #send: RemoteBuildTransport;
  constructor(send: RemoteBuildTransport) { this.#send = send; }
  async capabilities(): Promise<RunnerCapabilities> {
    try { return runnerCapabilitiesSchema.parse(await this.#send({ method: 'GET', path: '/v1/capabilities' })); }
    catch (error) { throw remoteError(error); }
  }
  // clientJobId is the idempotency key: a repeated submit returns the original execution.
  async submit(params: BuildParams, snapshot: BuildSnapshot): Promise<BuildStatus> {
    const body = { schemaVersion: 1, params: buildParamsSchema.parse(params), snapshot: snapshotSchema.parse(snapshot) };
    try { return buildStatusSchema.parse(await this.#send({ method: 'POST', path: '/v1/builds', body })); }
    catch (error) { throw remoteError(error); }
  }
  async status(clientJobId: string): Promise<BuildStatus> {
    try { return buildStatusSchema.parse(await this.#send({ method: 'GET', path: `/v1/builds/${encodeURIComponent(clientJobId)}` })); }
    catch (error) { throw remoteError(error); }
  }
  async logs(clientJobId: string, after = 0, limit = 20000): Promise<LogChunk> {
    try { return logChunkSchema.parse(await this.#send({ method: 'GET', path: `/v1/builds/${encodeURIComponent(clientJobId)}/logs?after=${after}&limit=${limit}` })); }
    catch (error) { throw remoteError(error); }
  }
  async cancel(clientJobId: string): Promise<BuildStatus> {
    try { return buildStatusSchema.parse(await this.#send({ method: 'DELETE', path: `/v1/builds/${encodeURIComponent(clientJobId)}` })); }
    catch (error) { throw remoteError(error); }
  }
}
function remoteError(error: unknown): Error {
  if (error instanceof Error && (error.name === 'RemoteBuildUnknown' || /timeout|aborted|ECONNRESET|socket hang up|fetch failed/i.test(error.message))) {
    const unknown = new Error('Runner connection lost before a verified response; reconnect and query the same clientJobId (result unknown)');
    unknown.name = 'RemoteBuildUnknown'; return unknown;
  }
  return error instanceof Error ? error : new Error(toContractError(error).message);
}
export function nodeTransport(baseUrl: string, token: string, timeoutMs = 60000): RemoteBuildTransport {
  return async ({ method, path, body }: { method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown }) => {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(new Error('Remote runner timed out')), timeoutMs);
    try {
      const response = await fetch(baseUrl.replace(/\/$/, '') + path, {
        method, signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let parsed: unknown;
      try { parsed = text ? JSON.parse(text) : undefined; } catch { throw new Error('INVALID runner response: expected JSON'); }
      if (!response.ok) {
        const detail = (parsed as { error?: { code?: string; message?: string } } | undefined)?.error;
        throw new Error(`${response.status} ${detail?.code ?? 'REMOTE_ERROR'}: ${detail?.message ?? text.slice(0, 500)}`);
      }
      return parsed;
    } finally { clearTimeout(timer); }
  };
}