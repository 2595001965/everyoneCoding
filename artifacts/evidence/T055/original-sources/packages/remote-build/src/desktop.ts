import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fail } from '@everyonecode/contracts';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { nodeTransport, RemoteBuildClient } from './client.js';
import { redactBuildText } from './redact.js';
import { buildsRequestSchema, buildsViewSchema, snapshotSchema, type BuildSnapshot, type BuildsRequest, type BuildsView } from './protocol.js';

export interface RemoteScope { identityId: StorageScope['identityId']; projectId: StorageScope['projectId'] }
export interface RemoteBuildSettings { runnerUrl: string; workspace: string; token: string; timeoutMs: number }
export type ProjectRoot = string | undefined;

const SKIP = ['.git', 'build', '.dart_tool', 'Pods', 'DerivedData', 'node_modules', '.symlinks'];
// Snapshot the bound Flutter/Xcode directory as UTF-8/base64 entries. Generated outputs and
// VCS metadata are skipped; oversized trees are rejected before any upload.
export function snapshotDirectory(root: string, maxFiles = 2000, maxBytes = 32 * 1024 * 1024): BuildSnapshot {
  const baseDir = resolve(root); const entries: BuildSnapshot['files'] = []; let bytes = 0;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.includes(name)) continue;
      const path = join(dir, name); const info = statSync(path);
      if (info.isDirectory()) { walk(path); continue; }
      if (!info.isFile() || info.size > 8 * 1024 * 1024) continue;
      const data = readFileSync(path);
      const binary = /[\0-\b\v\f\x0e-\x1f]/.test(data.subarray(0, 4000).toString('utf8'));
      entries.push({ path: relative(baseDir, path).split(sep).join('/'), encoding: binary ? 'base64' : 'utf8', content: binary ? data.toString('base64') : data.toString('utf8') });
      bytes += entries[entries.length - 1]!.content.length;
      if (entries.length > maxFiles || bytes > maxBytes) fail('LIMIT_EXCEEDED', '$.snapshot', 'Project snapshot exceeds the upload budget; shrink build/ and generated outputs first');
    }
  };
  walk(baseDir);
  return snapshotSchema.parse({ files: entries });
}
export function snapshotHash(snapshot: BuildSnapshot) {
  const hash = createHash('sha256');
  for (const file of [...snapshot.files].sort((a, b) => a.path.localeCompare(b.path))) hash.update(file.path + '\0' + file.encoding + '\0' + file.content + '\0');
  return hash.digest('hex');
}
export class DesktopBuildService {
  readonly #settings = new Map<string, RemoteBuildSettings>();
  constructor(private readonly projectRoot: (scope: RemoteScope) => string | undefined) {}
  #key(scope: RemoteScope) { return `${scope.identityId}:${scope.projectId ?? ''}`; }
  #view(scope: RemoteScope, message: string, extra: Partial<BuildsView> = {}): BuildsView {
    const config = this.#settings.get(this.#key(scope));
    return buildsViewSchema.parse({
      schemaVersion: 1,
      config: { schemaVersion: 1, runnerUrl: config?.runnerUrl ?? 'http://127.0.0.1:4321', workspace: config?.workspace ?? 'ios', hasToken: Boolean(config?.token), timeoutMs: config?.timeoutMs ?? 900000 },
      message, ...extra,
    });
  }
  #client(scope: RemoteScope) {
    const config = this.#settings.get(this.#key(scope));
    if (!config) fail('CONFLICT', '$.runner', 'No remote macOS runner is configured for this project; configure the runner URL, workspace and token first');
    return new RemoteBuildClient(nodeTransport(config.runnerUrl, config.token, Math.min(config.timeoutMs, 120000)));
  }
  settings(scope: RemoteScope) { return this.#settings.get(this.#key(scope)); }
  // Unknown-result recovery: reconnect and query by idempotency key; never resubmit blindly.
  async recover(scope: RemoteScope, clientJobId: string) { return this.#client(scope).status(clientJobId); }
  async execute(scope: RemoteScope, input: unknown): Promise<BuildsView> {
    const request: BuildsRequest = buildsRequestSchema.parse(input);
    const client = () => this.#client(scope);
    switch (request.action) {
      case 'read': return this.#view(scope, this.#settings.has(this.#key(scope)) ? '已配置远程 Runner；可探测能力或提交构建。' : '尚未配置远程 macOS Runner；填写 Runner 地址、项目相对目录与 Token 后保存。');
      case 'configure': {
        if (!request.runnerUrl || !/^https?:\/\/[^/\s]+(\/[^/\s]*)*$/.test(request.runnerUrl)) fail('INVALID_VALUE', '$.runnerUrl', 'Runner URL must be an http(s) address');
        if (!request.workspace || /^(?:[a-z]:|\/|\\)/i.test(request.workspace) || request.workspace.split(/[\\/]/).some(p => !p || p === '..')) fail('INVALID_VALUE', '$.workspace', 'Workspace must be a project-relative directory');
        if (!request.token || request.token.length < 8) fail('INVALID_VALUE', '$.token', 'Runner token is required');
        this.#settings.set(this.#key(scope), { runnerUrl: request.runnerUrl, workspace: request.workspace, token: request.token, timeoutMs: 900000 });
        return this.#view(scope, 'Runner 配置已保存到本机主进程（Token 不回传界面、不写入日志）。');
      }
      case 'probe': {
        const capabilities = await client().capabilities();
        const detail = [capabilities.xcodeVersion ? `Xcode ${capabilities.xcodeVersion}` : '未探测到 Xcode', capabilities.flutterVersion ? `Flutter ${capabilities.flutterVersion}` : '未探测到 Flutter'].join('；');
        return this.#view(scope, `Runner ${capabilities.runnerId} · ${capabilities.platform}/${capabilities.arch} · 支持 ${capabilities.kinds.join('、')} · ${detail}`, { capabilities });
      }
      case 'submit': {
        if (!request.params) fail('MISSING_FIELD', '$.params', 'Submit requires build params');
        const root = this.projectRoot(scope);
        if (!root) fail('CONFLICT', '$.project', 'Bind a project directory before submitting a remote build');
        const snapshot = request.snapshot ?? snapshotDirectory(join(root, request.params.projectDir));
        const status = await client().submit(request.params, snapshot);
        return this.#view(scope, `已提交远程构建 ${status.clientJobId}；该幂等键重复提交不会创建第二次执行。`, {
          status, log: redactBuildText(`snapshot sha256=${snapshotHash(snapshot)} files=${snapshot.files.length}\nrunner job ${status.runnerJobId} state=${status.state}`).slice(0, 2000),
        });
      }
      case 'status': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Status requires a clientJobId');
        const status = await client().status(request.clientJobId);
        return this.#view(scope, `构建 ${status.clientJobId} 当前状态：${status.state}。`, { status });
      }
      case 'logs': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Logs require a clientJobId');
        const chunk = await client().logs(request.clientJobId, request.after ?? 0, request.limit ?? 20000);
        return this.#view(scope, `已读取日志片段（下一偏移 ${chunk.nextOffset}；Runner 状态 ${chunk.state}）。`, { log: redactBuildText(chunk.text), nextOffset: chunk.nextOffset });
      }
      case 'cancel': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Cancel requires a clientJobId');
        const status = await client().cancel(request.clientJobId);
        return this.#view(scope, `构建 ${status.clientJobId} 已请求取消（Runner 状态 ${status.state}）。`, { status });
      }
      case 'recover': {
        if (!request.clientJobId) fail('MISSING_FIELD', '$.clientJobId', 'Recover requires the original clientJobId');
        const status = await this.recover(scope, request.clientJobId);
        return this.#view(scope, `已恢复构建 ${status.clientJobId} 的 Runner 状态（${status.state}），未重复提交。`, { status });
      }
      default: fail('INVALID_VALUE', '$.action', 'Unknown builds action');
    }
  }
}