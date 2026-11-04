import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, lstatSync, mkdirSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep, dirname } from 'node:path';
import { fail } from '@everyonecode/contracts';
import { APPLE_PAUSED_REASON, appleCommandPaused } from '@everyonecode/engineering';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { nodeTransport, RemoteBuildClient, RemoteBuildRejected, runnerUrl, downloadArtifact } from './client.js';
import { redactBuildText } from './redact.js';
import { buildsRequestSchema, buildsViewSchema, snapshotSchema, buildStatusSchema, type BuildSnapshot, type BuildsView, type BuildStatus } from './protocol.js';
export interface RemoteScope { identityId: StorageScope['identityId']; projectId: StorageScope['projectId'] }
export interface RemoteBuildSettings { runnerUrl: string; workspace: string; token: string; timeoutMs: number }
export type ProjectRoot = string | undefined;
const SKIP = new Set(['.git', 'build', '.dart_tool', 'Pods', 'DerivedData', 'node_modules', '.symlinks', 'ephemeral', 'dev-bridge', '.everyonecode']);
const sensitive = (name: string) => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.netrc|key\.properties|local\.properties|Generated\.xcconfig|flutter_export_environment\.sh|\.flutter-plugins-dependencies)$/i.test(name) || /\.(?:pem|key|p12|pfx|mobileprovision|keystore|jks)$/i.test(name);
function safeDirectory(base: string, path: string) {
  if (path !== base && !path.startsWith(base + sep)) fail('INVALID_VALUE', '$.path', 'Build path escapes the bound project');
  let current = path;
  for (;;) { if (lstatSync(current).isSymbolicLink()) fail('CONFLICT', '$.path', 'Build snapshots and downloads cannot traverse a symbolic link'); if (current === base) break; current = dirname(current); }
}
export function snapshotDirectory(root: string, maxFiles = 2000, maxBytes = 32 * 1024 * 1024): BuildSnapshot {
  const base = resolve(root); safeDirectory(base, base); const files: BuildSnapshot['files'] = []; let bytes = 0;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (sensitive(name)) continue;
      const path = join(dir, name); const info = lstatSync(path);
      if (info.isDirectory() && SKIP.has(name)) continue;
      if (info.isSymbolicLink() || info.isFile() && info.nlink !== 1) fail('CONFLICT', '$.snapshot', 'Snapshot contains a symbolic or hard link; provide a regular source copy');
      if (info.isDirectory()) { walk(path); continue; }
      if (!info.isFile() || info.size > 8 * 1024 * 1024) fail('LIMIT_EXCEEDED', '$.snapshot', 'Unsupported or oversized source file; no partial snapshot was uploaded');
      const data = readFileSync(path); bytes += data.length;
      files.push({ path: relative(base, path).split(sep).join('/'), encoding: 'base64', content: data.toString('base64') });
      if (files.length > maxFiles || bytes > maxBytes) fail('LIMIT_EXCEEDED', '$.snapshot', 'Project snapshot exceeds the upload budget; exclude generated outputs first');
    }
  };
  walk(base); return snapshotSchema.parse({ files });
}
export function snapshotHash(snapshot: BuildSnapshot) {
  const hash = createHash('sha256');
  for (const file of [...snapshot.files].sort((a, b) => a.path.localeCompare(b.path))) hash.update(file.path + '\0' + file.encoding + '\0' + file.content + '\0');
  return hash.digest('hex');
}
type Intent = { runnerUrl: string; digest: string; status: BuildStatus };
type State = { config?: RemoteBuildSettings; jobs: Intent[] };
export class DesktopBuildService {
  readonly #states = new Map<string, State>();
  constructor(private readonly projectRoot: (scope: RemoteScope) => string | undefined, private readonly directory?: string) {}
  #key(scope: RemoteScope) { return createHash('sha256').update(`${scope.identityId}:${scope.projectId ?? ''}`).digest('hex'); }
  #state(scope: RemoteScope) {
    const key = this.#key(scope); let state = this.#states.get(key);
    if (!state) {
      state = { jobs: [] };
      const path = this.directory && join(this.directory, key + '.json');
      if (path && existsSync(path)) {
        safeDirectory(resolve(this.directory!), resolve(path)); const raw = JSON.parse(readFileSync(path, 'utf8'));
        if (raw.config) state.config = { runnerUrl: runnerUrl(raw.config.runnerUrl), workspace: raw.config.workspace, token: '', timeoutMs: 900000 };
        state.jobs = raw.jobs.map((job: Intent) => ({ runnerUrl: runnerUrl(job.runnerUrl), digest: job.digest, status: buildStatusSchema.parse(job.status) }));
      }
      this.#states.set(key, state);
    }
    return state;
  }
  #save(scope: RemoteScope) {
    if (!this.directory) return;
    mkdirSync(this.directory, { recursive: true }); safeDirectory(resolve(this.directory), resolve(this.directory));
    const state = this.#state(scope); const path = join(this.directory, this.#key(scope) + '.json');
    const data = { config: state.config ? { ...state.config, token: undefined } : undefined, jobs: state.jobs };
    writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600 }); renameSync(path + '.tmp', path);
  }
  #view(scope: RemoteScope, message: string, extra: Partial<BuildsView> = {}): BuildsView {
    const state = this.#state(scope); const config = state.config;
    return buildsViewSchema.parse({ schemaVersion: 1, config: { schemaVersion: 1, runnerUrl: config?.runnerUrl ?? 'http://127.0.0.1:4321', workspace: config?.workspace ?? '.', hasToken: Boolean(config?.token), timeoutMs: config?.timeoutMs ?? 900000 }, history: state.jobs.slice(-100).map(job => job.status).reverse(), message, ...extra });
  }
  #client(scope: RemoteScope) {
    const config = this.#state(scope).config;
    if (!config?.token) fail('CONFLICT', '$.runner', 'No authenticated remote macOS runner; enter the Runner URL, relative directory and token. Restart clears the in-memory token; saved job IDs remain available.');
    return new RemoteBuildClient(nodeTransport(config.runnerUrl, config.token, 30000));
  }
  settings(scope: RemoteScope) { return this.#state(scope).config; }
  async recover(scope: RemoteScope, id: string) {
    const state = this.#state(scope); const intent = state.jobs.find(job => job.status.clientJobId === id);
    if (!intent || intent.runnerUrl !== state.config?.runnerUrl) fail('CONFLICT', '$.clientJobId', 'Job does not belong to this identity/project and configured Runner; restore the original configuration');
    let status: BuildStatus;
    try { status = await this.#client(scope).status(id); }
    catch (error) {
      if (error instanceof Error && error.name === 'RemoteBuildUnknown' && !['succeeded', 'failed', 'cancelled'].includes(intent.status.state)) {
        intent.status = { ...intent.status, state: 'unknown', updatedAt: new Date().toISOString(), error: { code: 'RESULT_UNKNOWN', message: 'Runner disconnected; reconnect and query the original job ID before starting another build', retryable: false } }; this.#save(scope);
      }
      throw error;
    }
    if (status.clientJobId !== id) throw new Error('Runner returned a different build identity');
    intent.status = status; this.#save(scope); return status;
  }
  async executeCurrentRelease(scope: RemoteScope, input: unknown): Promise<BuildsView> {
    const request = buildsRequestSchema.parse(input);
    if (appleCommandPaused('builds.execute', request.action)) fail('UNSUPPORTED_FEATURE', '$.action', APPLE_PAUSED_REASON);
    return this.execute(scope, request);
  }
  // Low-level protocol engine retained for historical contract verification and recovery.
  async execute(scope: RemoteScope, input: unknown): Promise<BuildsView> {
    const request = buildsRequestSchema.parse(input); const state = this.#state(scope); const client = () => this.#client(scope);
    switch (request.action) {
      case 'read': return this.#view(scope, state.config?.token ? '已配置远程 Runner；历史任务按原幂等键查询，不自动重提。' : '尚未配置认证 Runner；输入 Token 后可查询持久历史，重启不会自动重提构建。');
      case 'configure': {
        if (!request.runnerUrl) fail('MISSING_FIELD', '$.runnerUrl', 'Runner URL is required');
        let url: string; try { url = runnerUrl(request.runnerUrl); } catch { fail('INVALID_VALUE', '$.runnerUrl', 'Runner URL requires HTTPS (HTTP only on loopback), without credentials, query or fragment'); }
        if (!request.workspace || request.workspace !== '.' && (request.workspace.includes('\\') || /[\x00-\x1f<>:"|?*]/.test(request.workspace) || request.workspace.split('/').some(p => !p || p === '.' || p === '..'))) fail('INVALID_VALUE', '$.workspace', 'Workspace must be a canonical project-relative directory or Xcode workspace');
        if (!request.token || request.token.length < 16 || /[\r\n]/.test(request.token)) fail('INVALID_VALUE', '$.token', 'Runner token requires at least 16 characters');
        state.config = { runnerUrl: url, workspace: request.workspace, token: request.token, timeoutMs: 900000 }; this.#save(scope);
        return this.#view(scope, 'Runner 配置已保存；Token 仅驻留后台内存，重启后需重新输入。');
      }
      case 'probe': {
        const capabilities = await client().capabilities();
        return this.#view(scope, `Runner ${capabilities.runnerId} · ${capabilities.platform}/${capabilities.arch} · ${capabilities.kinds.length ? '可用构建能力：' + capabilities.kinds.join('、') : '无可用 Apple 构建能力；检查 macOS/Xcode/Flutter'}`, { capabilities });
      }
      case 'submit': {
        if (!request.params) fail('MISSING_FIELD', '$.params', 'Submit requires build params');
        const connection = client(); const config = state.config!;
        if (request.params.projectDir !== config.workspace) fail('CONFLICT', '$.projectDir', 'Build directory differs from the configured project-relative target');
        const root = this.projectRoot(scope); if (!root) fail('CONFLICT', '$.project', 'Bind a project directory before submitting a remote build');
        safeDirectory(resolve(root), resolve(root, request.params.projectDir));
        // Snapshot the entire bound project; projectDir is relative inside that same snapshot.
        const snapshot = snapshotDirectory(root); const digest = createHash('sha256').update(JSON.stringify({ params: request.params, hash: snapshotHash(snapshot) })).digest('hex');
        let intent = state.jobs.find(job => job.status.clientJobId === request.params!.clientJobId);
        if (intent) fail('CONFLICT', '$.clientJobId', 'This job ID already has a saved intent; query or recover it instead of resubmitting');
        const now = new Date().toISOString(); intent = { runnerUrl: config.runnerUrl, digest, status: { schemaVersion: 1, clientJobId: request.params.clientJobId, runnerJobId: 'awaiting-runner-response', state: 'unknown', attempt: 1, createdAt: now, updatedAt: now, artifacts: [], logBytes: 0, logTruncated: false } };
        if (state.jobs.length >= 100) fail('LIMIT_EXCEEDED', '$.history', 'Project remote build history reached 100 records; retain the journal before archiving it');
        state.jobs.push(intent); this.#save(scope); // intent exists before the network can accept work
        let status: BuildStatus;
        try { status = await connection.submit(request.params, snapshot); }
        catch (error) {
          if (error instanceof RemoteBuildRejected) {
            intent.status = { ...intent.status, state: 'failed', updatedAt: new Date().toISOString(), error: { code: 'REQUEST_REJECTED', message: `Runner rejected the request with HTTP ${error.statusCode}; correct authentication or parameters before creating another job`, retryable: false } }; this.#save(scope);
          }
          throw error;
        }
        if (status.clientJobId !== request.params.clientJobId) throw new Error('Runner returned a different build identity');
        intent.status = status; this.#save(scope);
        return this.#view(scope, `远程构建已登记 ${status.clientJobId}；源码快照 ${snapshot.files.length} 文件。`, { status, log: `snapshot sha256=${snapshotHash(snapshot)} files=${snapshot.files.length}` });
      }
      case 'status': case 'recover': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Query requires the original job ID');
        const status = await this.recover(scope, request.clientJobId); return this.#view(scope, `构建 ${status.clientJobId} 当前状态 ${status.state}；未重复提交。`, { status });
      }
      case 'logs': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Logs require a job ID');
        const status = await this.recover(scope, request.clientJobId); const chunk = await client().logs(request.clientJobId, request.after ?? 0, request.limit ?? 20000);
        if (chunk.clientJobId !== request.clientJobId) throw new Error('Runner log identity mismatch');
        return this.#view(scope, `日志下一偏移 ${chunk.nextOffset}${chunk.truncated ? '（Runner 日志已截断）' : ''}`, { status, log: redactBuildText(chunk.text.replaceAll(state.config!.token, '[redacted]')), nextOffset: chunk.nextOffset });
      }
      case 'cancel': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Cancel requires a job ID');
        await this.recover(scope, request.clientJobId); const status = await client().cancel(request.clientJobId);
        state.jobs.find(job => job.status.clientJobId === request.clientJobId)!.status = status; this.#save(scope);
        return this.#view(scope, '已请求停止；等待进程退出后才标记取消，远程副作用请查日志。', { status });
      }
      case 'download': {
        if (!request.clientJobId || !request.artifactName || !this.directory) fail('MISSING_FIELD', '$.artifactName', 'Choose a verified artifact from a saved build');
        const status = await this.recover(scope, request.clientJobId); const artifact = status.artifacts.find(item => item.name === request.artifactName);
        if (status.state !== 'succeeded' || !artifact || !/^[a-z0-9_.-]+\.(?:zip|ipa)$/i.test(artifact.name)) fail('CONFLICT', '$.artifactName', 'No verified artifact for this build');
        const config = state.config!; const bytes = await downloadArtifact(config.runnerUrl, config.token, request.clientJobId, artifact);
        const dir = resolve(this.directory, 'downloads', this.#key(scope)); mkdirSync(dir, { recursive: true }); safeDirectory(resolve(this.directory), dir);
        const path = join(dir, request.clientJobId + '-' + artifact.name);
        if (existsSync(path)) { safeDirectory(dir, path); if (lstatSync(path).nlink !== 1 || createHash('sha256').update(readFileSync(path)).digest('hex') !== artifact.sha256) fail('CONFLICT', '$.download', 'Existing download changed; preserve it and inspect before retrying'); }
        else writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
        return this.#view(scope, '制品已下载，字节数及 SHA256 校验通过。', { status, downloaded: path });
      }
    }
  }
}
