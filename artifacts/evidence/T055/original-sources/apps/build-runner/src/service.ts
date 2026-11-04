import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fail } from '@everyonecode/contracts';
import { buildParamsSchema, snapshotSchema, runnerCapabilitiesSchema, logChunkSchema, type BuildParams, type BuildSnapshot, type BuildState, type BuildStatus, type RunnerCapabilities } from '@everyonecode/remote-build/protocol';
import { redactBuildText } from '@everyonecode/remote-build';
import { BuildStore } from './store.js';
import { executeBuild, type RunnerConfig, type ExecutionHandle } from './execute.js';

const run = promisify(execFile);

export class BuildRunnerService {
  readonly #store: BuildStore; readonly #config: RunnerConfig;
  readonly #executions = new Map<string, ExecutionHandle>();
  #active = 0;
  constructor(store: BuildStore, config: RunnerConfig) { this.#store = store; this.#config = config; }
  get config() { return this.#config; }
  authorize(bearer: string | undefined) {
    const expected = `Bearer ${this.#config.token}`;
    if (!bearer || bearer.length !== expected.length || !constantTimeEquals(bearer, expected)) fail('CONFLICT', '$.authorization', 'Runner token is missing or invalid');
  }
  async capabilities(): Promise<RunnerCapabilities> {
    const versions = await probeToolchain(this.#config);
    return runnerCapabilitiesSchema.parse({
      schemaVersion: 1, runnerId: this.#config.runnerId, platform: process.platform, arch: process.arch,
      ...(versions.xcode ? { xcodeVersion: versions.xcode } : {}), ...(versions.flutter ? { flutterVersion: versions.flutter } : {}),
      kinds: ['flutter-ios', 'flutter-ios-release', 'xcode-archive'], workspaceRoot: this.#config.workspaceRoot, receivedAt: new Date().toISOString(),
    });
  }
  status(clientJobId: string): BuildStatus {
    const record = this.#store.get(clientJobId);
    if (!record) fail('CONFLICT', '$.clientJobId', 'Unknown build; the runner has no record for this idempotency key');
    return record.status;
  }
  logs(clientJobId: string, after = 0, limit = 20000) {
    const record = this.#store.get(clientJobId);
    if (!record) fail('CONFLICT', '$.clientJobId', 'Unknown build log');
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100000) fail('INVALID_VALUE', '$.after', 'Invalid log window');
    const text = record.log.slice(after, after + limit);
    return logChunkSchema.parse({ schemaVersion: 1, clientJobId, state: record.status.state, nextOffset: after + text.length, truncated: record.status.logTruncated, text: redactBuildText(text) });
  }
  async submit(params: unknown, snapshot: unknown): Promise<BuildStatus> {
    const parsed = buildParamsSchema.parse(params);
    const files = snapshotSchema.parse(snapshot);
    if (parsed.timeoutMs !== undefined && (parsed.timeoutMs < 1000 || parsed.timeoutMs > 7200000)) fail('LIMIT_EXCEEDED', '$.params.timeoutMs', 'Build timeout is outside the supported 1s..2h window');
    for (const file of files.files) if (file.encoding === 'base64' && !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content)) fail('INVALID_VALUE', '$.snapshot', 'Snapshot file content is not canonical base64');
    // Idempotency: one clientJobId maps to exactly one execution, even across concurrent submits.
    const existing = this.#store.get(parsed.clientJobId);
    if (existing) return existing.status;
    if (this.#active >= this.#config.maxConcurrent) fail('LIMIT_EXCEEDED', '$', 'Runner is at capacity; query the running build or retry after it finishes');
    this.#store.create(parsed, files, this.#config.workspaceRoot, `${this.#config.runnerId}-${Date.now()}-${parsed.clientJobId.slice(0, 8)}`);
    this.#start(parsed, files);
    return this.status(parsed.clientJobId);
  }
  #start(params: BuildParams, files: BuildSnapshot) {
    this.#active++;
    const log = (text: string) => this.#store.appendLog(params.clientJobId, text);
    let handle: ExecutionHandle | undefined;
    const finish = (state: BuildState, patch: Partial<BuildStatus>) => { this.#store.finishLog(params.clientJobId); this.#store.transition(params.clientJobId, state, patch); };
    void Promise.resolve()
      .then(() => {
        this.#store.transition(params.clientJobId, 'running', { attempt: (this.#store.get(params.clientJobId)?.status.attempt ?? 0) });
        handle = executeBuild(params.kind, params, files, this.#store, this.#config, log);
        this.#executions.set(params.clientJobId, handle);
        if (this.#store.get(params.clientJobId)?.status.state === 'cancelled') { handle.cancel(); return undefined; }
        return handle.done;
      })
      .then(outcome => {
        this.#executions.delete(params.clientJobId);
        if (!outcome) return; // cancelled before/while starting
        const current = this.#store.get(params.clientJobId); if (!current || ['cancelled', 'failed', 'succeeded'].includes(current.status.state)) return;
        if (handle?.cancelled()) return finish('cancelled', {});
        if (handle?.timedOut()) return finish('failed', { error: { code: 'TIMEOUT', message: 'Build exceeded its timeout and was terminated; the runner left no artifact for this attempt', retryable: true } });
        if (outcome.code !== 0) return finish('failed', { exitCode: outcome.code ?? -1, error: { code: 'BUILD_FAILED', message: `Build tool exited with code ${outcome.code ?? 'unknown'}; read the build log for the failing step`, retryable: false } });
        finish('succeeded', { exitCode: 0, artifacts: this.#collect(params.clientJobId) });
      })
      .catch(error => {
        const message = error instanceof Error ? error.message : String(error);
        const mapped = message === 'UNSUPPORTED_PLATFORM'
          ? { code: 'UNSUPPORTED_PLATFORM', message: 'This runner only executes on macOS; configure a macOS/Xcode runner for a real build', retryable: false }
          : message === 'INVALID_PROJECT_DIR'
            ? { code: 'INVALID_VALUE', message: 'projectDir escapes the uploaded snapshot; use a runner-relative Flutter/Xcode directory', retryable: false }
            : message === 'MISSING_SCHEME'
              ? { code: 'MISSING_FIELD', message: 'xcode-archive requires a scheme', retryable: false }
              : message.startsWith('TIMEOUT_EXCEEDED')
                ? { code: 'LIMIT_EXCEEDED', message: 'Requested timeout exceeds the runner limit', retryable: false }
                : { code: 'RUNNER_ERROR', message: redactBuildText(message).slice(0, 500), retryable: true };
        finish('failed', { error: mapped });
      })
      .finally(() => { this.#active--; this.#executions.delete(params.clientJobId); });
  }
  #collect(clientJobId: string): BuildStatus['artifacts'] {
    const dir = this.#store.artifactsDir(clientJobId); const artifacts: BuildStatus['artifacts'] = [];
    try {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name); const info = statSync(path);
        if (!info.isFile()) continue;
        artifacts.push({ name, sha256: BuildStore.sha256(path), bytes: info.size, downloadPath: `/v1/builds/${encodeURIComponent(clientJobId)}/artifacts/${encodeURIComponent(name)}` });
      }
    } catch { /* a successful build may produce no publishable artifacts */ }
    return artifacts;
  }
  cancel(clientJobId: string): BuildStatus {
    const record = this.#store.get(clientJobId);
    if (!record) fail('CONFLICT', '$.clientJobId', 'Unknown build; nothing to cancel');
    if (['succeeded', 'failed', 'cancelled'].includes(record.status.state)) return record.status;
    this.#executions.get(clientJobId)?.cancel();
    this.#store.finishLog(clientJobId);
    return this.#store.transition(clientJobId, 'cancelled')!.status;
  }
  artifactPath(clientJobId: string, name: string): string {
    const record = this.#store.get(clientJobId);
    if (!record || record.status.state !== 'succeeded') fail('CONFLICT', '$.clientJobId', 'Artifacts are only available for succeeded builds');
    if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..' || name.length > 500) fail('INVALID_VALUE', '$.name', 'Invalid artifact name');
    const root = resolve(this.#store.artifactsDir(clientJobId)); const target = resolve(root, name);
    if (target !== root && !target.startsWith(root + sep)) fail('INVALID_VALUE', '$.name', 'Invalid artifact name');
    if (!BuildStore.exists(target)) fail('CONFLICT', '$.name', 'Artifact is unavailable for this build');
    if (!record.status.artifacts.some(a => a.name === name)) fail('CONFLICT', '$.name', 'Artifact is not one of the verified build outputs');
    return target;
  }
  // Restore/inspect helpers used by recovery tests and the desktop status surface.
  knownBuilds() { return this.#store.list().map(entry => entry.status); }
  async settled(clientJobId: string) {
    for (let i = 0; i < 600; i++) {
      const state = this.#store.get(clientJobId)?.status.state;
      if (state && ['succeeded', 'failed', 'cancelled'].includes(state)) return;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('Build did not reach a terminal state');
  }
}
function constantTimeEquals(a: string, b: string) {
  if (a.length !== b.length) return false; let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function probeToolchain(config: RunnerConfig) {
  const versions: { xcode?: string | undefined; flutter?: string | undefined } = {};
  if (process.platform !== 'darwin') return versions;
  try { versions.xcode = String((await run(config.xcodebuildBin, ['-version'])).stdout).split('\n')[0]?.slice(0, 100) || undefined; } catch { /* absent Xcode is reported as missing capability */ }
  try { versions.flutter = String((await run(config.flutterBin, ['--version'])).stdout).split('\n')[0]?.slice(0, 100) || undefined; } catch { /* absent Flutter likewise */ }
  return versions;
}