import { toContractError } from '@everyonecode/contracts';
import { createHash } from 'node:crypto';
import { logChunkSchema, runnerCapabilitiesSchema, buildStatusSchema, snapshotSchema, buildParamsSchema, type BuildParams, type BuildSnapshot, type BuildStatus, type LogChunk, type RunnerCapabilities } from './protocol.js';

export interface RemoteBuildTransport { (input: {
  method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown;
}): Promise<unknown> }

export class RemoteBuildRejected extends Error { constructor(readonly statusCode: number, message: string) { super(message); this.name = 'RemoteBuildRejected'; } }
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
    catch (error) {
      if (error instanceof RemoteBuildRejected) throw error;
      const unknown = new Error('Runner did not return a verified submit response; query the saved clientJobId (result unknown)'); unknown.name = 'RemoteBuildUnknown'; throw unknown;
    }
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
  const base = runnerUrl(baseUrl);
  return async ({ method, path, body }: { method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown }) => {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(new Error('Remote runner timed out')), timeoutMs);
    try {
      const response = await fetch(base + path, {
        method, signal: controller.signal, redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = new TextDecoder().decode(await boundedBody(response, 2 * 1024 * 1024));
      let parsed: unknown;
      try { parsed = text ? JSON.parse(text) : undefined; } catch { throw new Error('INVALID runner response: expected JSON'); }
      if (!response.ok) {
        const detail = (parsed as { error?: { code?: string; message?: string; issues?: { message: string }[] } } | undefined)?.error;
        const message = `${response.status} ${detail?.code ?? 'REMOTE_ERROR'}: ${detail?.issues?.[0]?.message ?? detail?.message ?? 'Runner rejected the request'}`;
        if (response.status >= 400 && response.status < 500) throw new RemoteBuildRejected(response.status, message);
        const unknown = new Error('Runner returned a server error before a verified result (result unknown)'); unknown.name = 'RemoteBuildUnknown'; throw unknown;
      }
      return parsed;
    } finally { clearTimeout(timer); }
  };
}
export function runnerUrl(value: string) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol) || (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('Runner URL requires HTTPS; HTTP is only allowed on loopback. Credentials, query and fragments are forbidden.');
  return url.href.replace(/\/$/, '');
}
async function boundedBody(response: Response, limit: number) {
  const chunks: Uint8Array[] = []; let bytes = 0;
  if (!response.body) throw new Error('Runner returned no response body');
  const reader = response.body.getReader();
  try { for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.length; if (bytes > limit) throw new Error('Runner response exceeded the configured size limit'); chunks.push(part.value); } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
export async function downloadArtifact(baseUrl: string, token: string, jobId: string, artifact: { name: string; bytes: number; sha256: string }, timeoutMs = 120000) {
  if (artifact.bytes > 512 * 1024 * 1024) throw new Error('Artifact exceeds 512 MB download budget');
  const response = await fetch(`${runnerUrl(baseUrl)}/v1/builds/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(artifact.name)}`, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Artifact download failed (${response.status}); query the original build before retrying`);
  const bytes = await boundedBody(response, artifact.bytes);
  if (bytes.length !== artifact.bytes || createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) throw new Error('Artifact SHA256 or size mismatch; no file was saved');
  return bytes;
}
