import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, lstatSync } from 'node:fs';
import { resolve, join, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { array, commandSchema, commandResultSchema, elementSelectionSchema, fail, object, stableIdSchema, text, toContractError, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { snapshotDirectory, snapshotHash, nodeTransport, RemoteBuildRejected, type RemoteBuildSettings } from '@everyonecode/remote-build';
import type { ProjectService } from '@everyonecode/projects';
import { type StorageScope } from '@everyonecode/storage/protocol';
import { checkedRoot, checkedFile, boundedRead, hash } from '@everyonecode/project-adapters/react';
import { iosEnvironmentSchema, iosFrameSchema, iosInspectionSchema, iosRequestSchema, iosStatusSchema, iosViewSchema, type IosView, type IosInspection, type IosFrame } from './protocol.js';
import { locateWidget } from '../android/inspector.js';
import { mobilePages } from '../android/pages.js';
import { redactLog } from '@everyonecode/runtime/redact';
import { APPLE_PAUSED_REASON, appleCommandPaused, appleExecutionPaused } from '@everyonecode/engineering';

const intentSchema = object({ sessionId: stableIdSchema, runnerUrl: text(1, 2000), root: text(1, 2000), snapshotHash: text(64, 64), sources: array(object({ path: text(1, 2000), hash: text(64, 64) }), 2000), status: iosStatusSchema });
type Intent = { -readonly [K in keyof Infer<typeof intentSchema>]: Infer<typeof intentSchema>[K] };
type State = { jobs: Intent[]; environment?: IosView['environment']; inspection?: IosInspection; frame?: IosFrame; source?: IosView['source']; selection?: IosView['selection']; excerpt: string };
function safeJournal(base: string, path: string) {
  const root = resolve(base); let current = resolve(path); if (current !== root && !current.startsWith(root + sep)) throw new Error('IOS_JOURNAL_OUTSIDE_ROOT');
  for (;;) { if (existsSync(current)) { const stat = lstatSync(current); if (stat.isSymbolicLink() || stat.isFile() && stat.nlink !== 1) throw new Error('IOS_JOURNAL_UNSAFE_LINK'); } if (current === root) break; current = dirname(current); }
}
const limits = ['画面来自远程 iOS：模拟器使用 simctl；新真机使用实际 Flutter 渲染树（不含原生覆盖层），刷新时间明确展示。', '选择模式不会触发业务；切回交互后可明确点击/输入，真实写入和费用由项目后端决定，断线不会自动重放。', 'Dart IO 请求来源默认未知；请核对真实后端日志/持久结果。插件原生网络不在覆盖范围，检查对象仅表示范围关联。', 'release/签名 IPA 复用远程构建入口且使用原始 main.dart；模拟器包不能安装到真机。Apple 原生验收与签名必须各自留证。'];
export class DesktopIosService {
  #states = new Map<string, State>(); #queues = new Map<string, Promise<unknown>>();
  constructor(readonly projects: ProjectService, readonly settings: (scope: StorageScope) => RemoteBuildSettings | undefined, readonly directory: string) {}
  #key(scope: StorageScope) { return createHash('sha256').update(JSON.stringify(scope)).digest('hex'); }
  #state(scope: StorageScope) {
    const key = this.#key(scope); let state = this.#states.get(key);
    if (!state) {
      const file = resolve(this.directory, key + '.json'); state = { jobs: [], excerpt: '' };
      if (existsSync(file)) {
        safeJournal(this.directory, file);
        const raw: unknown = JSON.parse(readFileSync(file, 'utf8')); if (!Array.isArray(raw) || raw.length > 100) throw new Error('CORRUPT_IOS_DESKTOP_JOURNAL'); state.jobs = raw.map(item => intentSchema.parse(item));
        state.jobs = state.jobs.map(intent => ['failed', 'stopped'].includes(intent.status.state) ? intent : { ...intent, status: { ...intent.status, state: 'unknown', connection: 'disconnected', message: '桌面已重启；按原会话 ID 查询，禁止自动重提' } });
      }
      this.#states.set(key, state);
    }
    return state;
  }
  #save(scope: StorageScope) { mkdirSync(this.directory, { recursive: true }); const file = join(this.directory, this.#key(scope) + '.json'); safeJournal(this.directory, file); safeJournal(this.directory, file + '.tmp'); writeFileSync(file + '.tmp', JSON.stringify(this.#state(scope).jobs), { mode: 0o600 }); renameSync(file + '.tmp', file); }
  async #root(scope: StorageScope) {
    this.projects.local.revision(scope); const project = scope.projectId && this.projects.local.get(scope, { kind: 'project', stableId: scope.projectId }); const setting = this.projects.settings(scope).value;
    if (!project || project.archived || !setting?.root || setting.removed) fail('CONFLICT', '$.project', '打开当前身份下活动的 Flutter 源码项目');
    const root = await checkedRoot(setting.root); if (root !== setting.root) fail('CONFLICT', '$.root', '项目绑定目录已变化；重新绑定后核对原会话'); return root;
  }
  #transport(scope: StorageScope) { const settings = this.settings(scope); if (!settings?.token) fail('CONFLICT', '$.runner', '尚未配置认证 Runner；在“远程构建”保存 macOS Runner 地址、相对目录与 Token（仅后台内存）'); return nodeTransport(settings.runnerUrl, settings.token, 30000); }
  #clean(scope: StorageScope, status: Intent['status']) { const token = this.settings(scope)?.token || '\0'; return { ...status, log: redactLog(status.log.replaceAll(token, '[redacted]')), message: redactLog(status.message.replaceAll(token, '[redacted]')) }; }
  async #owned(scope: StorageScope, id: string) {
    const state = this.#state(scope); const intent = state.jobs.find(item => item.sessionId === id);
    if (!intent || intent.runnerUrl !== this.settings(scope)?.runnerUrl || intent.root !== await this.#root(scope)) fail('CONFLICT', '$.sessionId', '会话不属于当前身份/项目/目录/Runner；恢复原范围后查询'); return intent;
  }
  async #status(scope: StorageScope, intent: Intent) {
    try {
      const status = iosStatusSchema.parse(await this.#transport(scope)({ method: 'GET', path: '/v1/ios/sessions/' + intent.sessionId }));
      if (status.sessionId !== intent.sessionId || status.snapshotHash !== intent.snapshotHash || status.deviceId !== intent.status.deviceId) throw new Error('IOS_IDENTITY_MISMATCH');
      intent.status = this.#clean(scope, status); this.#save(scope); return intent.status;
    } catch (error) {
      if (!['failed', 'stopped'].includes(intent.status.state)) { intent.status = { ...intent.status, state: 'unknown', connection: 'disconnected', message: 'Runner 通信中断/响应未通过校验；保留原会话，恢复连接后查询，勿重复运行' }; this.#save(scope); }
      this.#clear(this.#state(scope)); throw error;
    }
  }
  #clear(state: State) { delete state.frame; delete state.inspection; delete state.source; delete state.selection; state.excerpt = ''; }
  async #view(scope: StorageScope, message: string, id?: string) {
    const state = this.#state(scope); const intent = id ? await this.#owned(scope, id) : undefined;
    if (intent && !['starting', 'running'].includes(intent.status.state)) this.#clear(state);
    if (intent && state.source?.confidence === 'exact') {
      try { if (hash(await boundedRead(await checkedFile(intent.root, state.source.path))) !== state.source.revision) throw new Error('stale'); }
      catch { state.source = { ...state.source, confidence: 'stale', reason: '运行后本地源码变化；停止原会话并显式重新运行后定位' }; delete state.selection; state.excerpt = ''; }
    }
    return iosViewSchema.parse({ schemaVersion: 1, scope, configured: Boolean(this.settings(scope)?.token), message, history: state.jobs.map(job => ({ ...job.status, log: '' })).reverse(), pages: mobilePages(this.projects.local, scope, 'ios').map(page => ({ id: page.id, name: page.name })), ...(state.environment ? { environment: state.environment } : {}), ...(intent ? { status: intent.status } : {}), ...(state.inspection ? { inspection: state.inspection } : {}), ...(state.frame ? { frame: state.frame } : {}), ...(state.source ? { source: state.source } : {}), ...(state.selection ? { selection: state.selection } : {}), excerpt: state.excerpt, limits });
  }
  async #run(scope: StorageScope, input: unknown) {
    const request = iosRequestSchema.parse(input); const root = await this.#root(scope); const state = this.#state(scope); const send = () => this.#transport(scope); let id = 'sessionId' in request ? request.sessionId : undefined; let message = '读取已保存 iOS 会话；没有自动执行或重放。';
    if (request.action === 'read' && id) { this.#clear(state); await this.#status(scope, await this.#owned(scope, id)); }
    if (request.action === 'discover') { state.environment = iosEnvironmentSchema.parse(await send()({ method: 'GET', path: '/v1/ios/devices' })); message = state.environment.diagnostics.join('；') || '已读取 Apple 设备与可启动的 iOS 模拟器'; }
    if (request.action === 'start') {
      const config = this.settings(scope); const transport = send();
      if (request.projectDir !== config?.workspace) fail('CONFLICT', '$.projectDir', '运行目录必须与远程构建配置的相对目录一致');
      if (state.jobs.some(job => !['stopped', 'failed'].includes(job.status.state))) fail('CONFLICT', '$.history', '存在活动或未知会话；按原 ID 查询/停止并核对结果后再运行');
      if (state.jobs.length >= 100) fail('LIMIT_EXCEEDED', '$.history', 'iOS 历史已达 100；先保留 journal 后归档');
      const release = this.projects.acquireSource(scope); let intent: Intent;
      try {
        const snapshot = snapshotDirectory(root); const prefix = request.projectDir === '.' ? '' : request.projectDir + '/';
        if (!snapshot.files.some(file => file.path === prefix + 'lib/main.dart') || !snapshot.files.some(file => file.path === prefix + 'pubspec.yaml') || !snapshot.files.some(file => file.path.startsWith(prefix + 'ios/'))) fail('CONFLICT', '$.project', '所选目录不是含 ios/ 配置的 Flutter 工程');
        id = createStableId(); const now = new Date().toISOString(); const digest = snapshotHash(snapshot);
        intent = intentSchema.parse({ sessionId: id, runnerUrl: config!.runnerUrl, root, snapshotHash: digest, sources: snapshot.files.filter(file => file.path.endsWith('.dart')).map(file => ({ path: file.path, hash: hash(file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : file.content) })), status: { schemaVersion: 1, sessionId: id, deviceId: request.deviceId, simulator: false, state: 'unknown', createdAt: now, updatedAt: now, snapshotHash: digest, log: '', connection: 'starting', message: '提交意图已保存；等待 Runner 确认，响应丢失时按原会话查询' } });
        state.jobs.push(intent); this.#clear(state); this.#save(scope);
        try {
          const status = iosStatusSchema.parse(await transport({ method: 'POST', path: '/v1/ios/sessions', body: { schemaVersion: 1, sessionId: id, projectDir: request.projectDir, deviceId: request.deviceId, timeoutMs: 3600000, snapshot } }));
          if (status.sessionId !== id || status.snapshotHash !== digest || status.deviceId !== request.deviceId) throw new Error('IOS_IDENTITY_MISMATCH'); intent.status = this.#clean(scope, status); this.#save(scope);
        } catch (error) {
          if (error instanceof RemoteBuildRejected) { intent.status = { ...intent.status, state: 'failed', connection: 'disconnected', message: `Runner 明确拒绝请求（HTTP ${error.statusCode}）；修正认证/参数后显式运行` }; this.#save(scope); }
          throw error;
        }
        message = '远程运行已登记；只在 Runner 的隔离快照中注入 debug 桥，本地源码保持原字节。';
      } finally { release(); }
    }
    if (request.action === 'control' || request.action === 'locate') {
      const intent = await this.#owned(scope, request.sessionId); const previousId = state.inspection?.sessionId;
      if (previousId && previousId !== intent.sessionId) this.#clear(state);
      await this.#status(scope, intent);
      if (request.action === 'control') {
        // Lost mutation responses have unknown effects. No automatic retry, including taps/text.
        let raw: unknown;
        try { raw = await send()({ method: 'POST', path: '/v1/ios/sessions/' + intent.sessionId + '/control', body: { operationId: createStableId(), operation: request.operation } }); }
        catch (error) { if (request.operation.action === 'tap' || request.operation.action === 'text' || request.operation.action === 'stop') { intent.status = { ...intent.status, state: 'unknown', connection: 'disconnected', message: '操作响应丢失/拒绝；核对原会话的 interaction、设备和真实后端，勿盲目重复业务操作' }; this.#save(scope); } this.#clear(state); throw error; }
        if (request.operation.action === 'inspect') {
          const inspection = iosInspectionSchema.parse(raw); if (inspection.sessionId !== intent.sessionId) throw new Error('IOS_IDENTITY_MISMATCH');
          state.inspection = inspection; delete state.source; delete state.selection; state.excerpt = '';
        } else if (request.operation.action === 'frame') { const frame = iosFrameSchema.parse(raw); if (frame.sessionId !== intent.sessionId) throw new Error('IOS_IDENTITY_MISMATCH'); state.frame = frame; }
        else {
          try { const status = iosStatusSchema.parse(raw); if (status.sessionId !== intent.sessionId || status.snapshotHash !== intent.snapshotHash) throw new Error('IOS_IDENTITY_MISMATCH'); intent.status = this.#clean(scope, status); this.#save(scope); delete state.frame; }
          catch (error) { intent.status = { ...intent.status, state: 'unknown', connection: 'disconnected', message: '业务/停止操作响应未通过校验；核对原会话 interaction 与后端，禁止盲目重放' }; this.#save(scope); this.#clear(state); throw error; }
        }
        message = 'iOS 操作响应已验证；查看当前时间/连接/日志。业务操作只发送一次，未知结果先核对后端。';
      } else {
        const node = state.inspection?.sessionId === intent.sessionId && state.inspection.nodes.find(item => item.runtimeId === request.runtimeId);
        if (!node) fail('CONFLICT', '$.runtimeId', '先读取当前 iOS 会话 Widget 树');
        delete state.source; delete state.selection; state.excerpt = '';
        if (snapshotHash(snapshotDirectory(root)) !== intent.snapshotHash) fail('CONFLICT', '$.revision', '运行后本地源码/配置已变；重新运行，不能使用旧映射');
        const path = node.location?.file;
        if (path && (!intent.sources.some(file => file.path === path) || path.includes('\\') || path.startsWith('/') || path.split('/').some(p => !p || p === '.' || p === '..'))) fail('CONFLICT', '$.source', '远程创建位置不在已上传源码清单中');
        const localNode = { ...node, ...(node.location ? { location: { ...node.location, file: pathToFileURL(resolve(root, path!)).href } } : {}) };
        const mapped = await locateWidget(root, localNode, intent.sources); if (mapped.source) state.source = mapped.source; state.excerpt = mapped.excerpt; message = mapped.reason || '已核对快照、当前源码与真实 Dart AST';
        const page = request.pageId ? mobilePages(this.projects.local, scope, 'ios').find(page => page.id === request.pageId) : undefined;
        if (request.pageId && !page) fail('CONFLICT', '$.pageId', '页面不属于当前 iOS 项目');
        if (page) { const exact = Boolean(mapped.stableId && page.matches(mapped.stableId, mapped.source)); state.selection = elementSelectionSchema.parse({ ...scope, page: page.ref, target: 'ios', runtimeId: node.runtimeId, instanceId: intent.sessionId + ':' + node.runtimeId, ...(exact ? { stableId: mapped.stableId } : {}), sources: mapped.source ? [mapped.source] : [], confidence: exact ? 'exact' : mapped.source?.confidence === 'stale' ? 'stale' : 'unavailable', ...(exact ? {} : { reason: mapped.reason || '没有可验证的稳定页面/元素关联；保留临时运行实例' }) }); }
      }
    }
    return this.#view(scope, message, id);
  }
  async executeCurrentRelease(input: unknown, scope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'ios.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份／项目变化');
      const value = await (async () => {
    const pausedRequest = iosRequestSchema.parse(command.payload);
    if (appleCommandPaused('ios.execute', pausedRequest.action)) fail('UNSUPPORTED_FEATURE', '$.action', APPLE_PAUSED_REASON);
    if (appleExecutionPaused && pausedRequest.action === 'read') {
      const state = this.#state(scope);
      const saved = pausedRequest.sessionId ? state.jobs.find(job => job.sessionId === pausedRequest.sessionId) : undefined;
      if (pausedRequest.sessionId && !saved) fail('CONFLICT', '$.sessionId', '当前身份／项目没有此历史会话');
      return iosViewSchema.parse({ schemaVersion: 1, scope, configured: false, message: APPLE_PAUSED_REASON, history: state.jobs.map(job => ({ ...job.status, log: '' })).reverse(), pages: [], ...(saved ? { status: saved.status } : {}), excerpt: '', limits: [APPLE_PAUSED_REASON] });
    }
        return undefined;
      })();
      if (value) return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
      return this.execute(command, scope);
    } catch(error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
  }
  // Low-level historical protocol engine. Production workers use executeCurrentRelease.
  async execute(input: unknown, scope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'ios.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份/项目变化；重新读取 iOS 面板');
      const key = this.#key(scope); const previous = this.#queues.get(key) ?? Promise.resolve(); const work = previous.catch(() => {}).then(() => this.#run(scope, command.payload)); this.#queues.set(key, work);
      try { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: await work }); }
      finally { if (this.#queues.get(key) === work) this.#queues.delete(key); }
    } catch (error) {
      const contract = toContractError(error); const config = this.settings(scope);
      const message = (contract.issues?.[0]?.message ?? (error instanceof Error ? error.message : contract.message)).replaceAll(config?.token || '\0', '[redacted]').slice(0, 1500);
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { ...contract, message, retryable: false } });
    }
  }
}
