import { readFile, mkdir, writeFile, lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative } from 'node:path';
import { commandSchema, commandResultSchema, fail, toContractError, elementSelectionSchema, type EntityOf, array, object, literal, text, enumeration, optional, stableIdSchema, integer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { StorageScope } from '@everyonecode/storage/protocol';
import type { ProjectService } from '@everyonecode/projects';
import { jobSpecSchema, type JobPlan } from '@everyonecode/runtime/protocol';
import { redactLog } from '@everyonecode/runtime/redact';
import { checkedRoot, checkedFile, boundedRead, scan, hash, inside } from '@everyonecode/project-adapters/react';
import { sdk } from '@everyonecode/codegen-flutter';
import { requestSchema, viewSchema, environmentSchema, limits, traceSchema, dataSourceDeclarationSchema, type AndroidView, type AndroidEnvironment } from '../protocol.js';
import { discover } from './environment.js';
import { VmService } from './vm.js';
import { record, widgetTree, locateWidget, httpTraces, processTraces } from './inspector.js';
import { androidPages } from './pages.js';
import { inspectionContext, mergeTraces, declaredTraceSource } from './context.js';
const workspace = fileURLToPath(new URL('../../../../', import.meta.url));
const sessionSchema = object({ format: literal('everyonecode.android-session'), schemaVersion: literal(1), jobId: stableIdSchema, root: text(1, 2000), appPath: text(1, 2000), kind: enumeration(['run', 'build-debug', 'build-release', 'launch-emulator']), device: optional(text(1, 200)), avd: optional(text(1, 200)),
  sourceRevision: text(64, 64), sources: array(object({ path: text(1, 2000), hash: text(64, 64) }), 5000), wrapper: optional(object({ path: text(1, 2000), entryHash: text(64, 64), bridgeHash: text(64, 64) })), artifactBefore: optional(integer()), context: optional(object({ pageId: optional(stableIdSchema), runtimeId: optional(text(1, 200)), elementId: optional(stableIdSchema) })), dataSourceDeclaration: optional(dataSourceDeclarationSchema), lastLogSequence: optional(integer()), traces: array(traceSchema, 200) });
type Session = ReturnType<typeof sessionSchema.parse>;
type Pending = { session: Session; plan: JobPlan; toolHash: string };
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Connected = { vm: VmService; isolate: string; group: string; view: Mutable<Pick<AndroidView, 'nodes' | 'truncated' | 'mode' | 'connection' | 'selected' | 'source' | 'selection' | 'excerpt'>> };
export class AndroidService {
  #environment = environmentSchema.parse({ devices: [], avds: [], diagnostics: ['点击扫描，检查 Android SDK、设备与权限'] });
  #plans = new Map<string, Pending>(); #connections = new Map<string, Connected>(); #queues = new Map<string, Promise<unknown>>();
  constructor(readonly projects: ProjectService, readonly environmentProvider: () => Promise<AndroidEnvironment> = discover) {}
  async serial<T>(scope: StorageScope, work: () => Promise<T>) { const key = JSON.stringify(scope); const previous = this.#queues.get(key) ?? Promise.resolve(); const promise = previous.catch(() => {}).then(work); this.#queues.set(key, promise); try { return await promise; } finally { if (this.#queues.get(key) === promise) this.#queues.delete(key); } }
  async root(scope: StorageScope) {
    this.projects.local.revision(scope); const project = scope.projectId && this.projects.local.get(scope, { kind: 'project', stableId: scope.projectId }); const settings = this.projects.settings(scope).value;
    if (!settings?.root || settings.removed || !project || project.archived) fail('CONFLICT', '$.scope', '选择当前身份下已绑定且活动的源码项目');
    const root = await checkedRoot(settings.root); if (root !== settings.root) fail('CONFLICT', '$.root', '项目目录已变化；重新绑定'); return root;
  }
  saved(scope: StorageScope, id: string) {
    for (const item of this.projects.local.scan(scope)) if (item.entity.ref.kind === 'document') { try { const document = item.entity as EntityOf<'document'>; const session = sessionSchema.parse(JSON.parse(document.body)); if (session.jobId === id) return { document, session }; } catch { /* unrelated document */ } }
    return undefined;
  }
  save(scope: StorageScope, session: Session) {
    const before = this.saved(scope, session.jobId)?.document; const body = JSON.stringify(sessionSchema.parse(session)); if (body.length > 900000) fail('LIMIT_EXCEEDED', '$.session', '移动运行清单超出存储限制；选择较小项目');
    if (before?.body === body) return;
    const document: EntityOf<'document'> = { schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: before?.ref.stableId ?? createStableId(), version: (before?.ref.version ?? 0) + 1 }, name: 'Android 运行 ' + session.jobId, documentType: 'other', status: 'draft', body };
    this.projects.local.save(scope, { entity: document, expectedVersion: before?.ref.version ?? 0 });
  }
  async sources(root: string) { const files = await scan(root, new AbortController().signal, () => {}); return { revision: hash(JSON.stringify(files.map(file => [file.path, hash(file.bytes)]))), files: files.filter(file => file.path.endsWith('.dart')).map(file => ({ path: file.path, hash: hash(file.bytes) })) }; }
  async app(root: string, path: string) {
    const dir = path === '.' ? root : await checkedFile(root, path); if (!(await lstat(dir)).isDirectory()) fail('INVALID_VALUE', '$.appPath', '选择 Flutter 子应用目录');
    const pub = (await boundedRead(await checkedFile(dir, 'pubspec.yaml'))).toString('utf8'); if (!/^\s+sdk:\s*flutter\s*$/m.test(pub)) fail('CONFLICT', '$.appPath', 'pubspec.yaml 未声明 Flutter SDK');
    await checkedFile(dir, 'android/app'); await checkedFile(dir, 'lib/main.dart'); return dir;
  }
  async prepare(scope: StorageScope, request: Extract<ReturnType<typeof requestSchema.parse>, { action: 'prepare' }>) {
    this.projects.assertNotDeleting(scope); const root = await this.root(scope); const app = await this.app(root, request.appPath); const environment = this.#environment = environmentSchema.parse(await this.environmentProvider());
    if (this.#plans.size >= 100) fail('LIMIT_EXCEEDED', '$.plans', '未执行计划达到 100 个；重启客户端清理失效计划后重新审核');
    if (!environment.sdk || !environment.java || !environment.adb) fail('CONFLICT', '$.environment', environment.diagnostics.join('；').slice(0, 900));
    const toolchain = await sdk(); const powershell = this.projects.runner.policy.tools.powershell; const git = this.projects.runner.policy.tools.git;
    if (!powershell || !git) fail('CONFLICT', '$.tools', 'PowerShell/Git 未注册；安装工程基线工具后重启');
    if (request.kind === 'run' && !environment.devices.some(device => device.serial === request.device && device.state === 'device')) fail('CONFLICT', '$.device', '所选设备未就绪；检查 USB 授权/连接后重新扫描');
    if (request.kind === 'launch-emulator' && (!environment.emulator || !request.avd || !environment.avds.includes(request.avd))) fail('CONFLICT', '$.avd', '选择实际 AVD；缺镜像或虚拟化时先在 Android SDK 管理器配置');
    // All outputs are isolated to the SDK's ignored working directory. Never rewrite the app entrypoint.
    const jobId = createStableId(); let wrapper: Session['wrapper']; const workPath = relative(root, resolve(app, '.dart_tool/everyonecode-android', jobId)).replaceAll('\\', '/');
    if (request.kind === 'run') {
      const bridge = await readFile(resolve(workspace, 'templates/flutter-app/dev-bridge/bridge.dart'), 'utf8');
      const entry = "import 'dart:async';\nimport '../../../lib/main.dart' as app;\nimport 'bridge.dart';\nFuture<void> main() async { installEveryoneCodeDebugBridge(); await Future<void>.sync(app.main); }\n";
      await this.ownedDirectory(root, workPath); await writeFile(resolve(root, workPath, 'entry.dart'), entry, { flag: 'wx' }); await writeFile(resolve(root, workPath, 'bridge.dart'), bridge, { flag: 'wx' });
      wrapper = { path: workPath, entryHash: hash(entry), bridgeHash: hash(bridge) };
    }
    const source = await this.sources(root); const output = 'build/app/outputs/flutter-apk/app-' + (request.kind === 'build-release' ? 'release' : 'debug') + '.apk'; let artifactBefore;
    try { artifactBefore = (await lstat(await checkedFile(app, output))).mtimeMs; } catch { /* no previous artifact */ }
    const session = sessionSchema.parse({ format: 'everyonecode.android-session', schemaVersion: 1, jobId, root, appPath: request.appPath, kind: request.kind, ...(request.device ? { device: request.device } : {}), ...(request.avd ? { avd: request.avd } : {}), sourceRevision: source.revision, sources: source.files, ...(wrapper ? { wrapper } : {}), ...(artifactBefore ? { artifactBefore: Math.floor(artifactBefore) } : {}), traces: [] });
    const args = request.kind === 'run' ? ['run', '--debug', '--machine', '--track-widget-creation', '--no-pub', '-d', request.device!, '--target=' + relative(app, resolve(root, workPath, 'entry.dart')).replaceAll('\\', '/'), '--vmservice-out-file=' + resolve(root, workPath, 'vm-uri.txt')]
      : request.kind === 'launch-emulator' ? ['-avd', request.avd!] : ['build', 'apk', request.kind === 'build-release' ? '--release' : '--debug', '--no-pub', '--target=lib/main.dart'];
    const script = resolve(workspace, 'tooling/android/run-tool.ps1');
    const argv = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Mode', request.kind === 'launch-emulator' ? 'Emulator' : 'Flutter', '-SdkRoot', toolchain.root, '-AndroidRoot', environment.sdk, '-JavaRoot', resolve(environment.java, '../..'), '-GitExe', git,
      ...(process.env.ANDROID_USER_HOME ? ['-AndroidUserRoot', process.env.ANDROID_USER_HOME] : []),
      ...((process.env.ANDROID_EMULATOR_HOME ?? process.env.ANDROID_USER_HOME) ? ['-EmulatorUserRoot', (process.env.ANDROID_EMULATOR_HOME ?? process.env.ANDROID_USER_HOME)!] : []),
      ...(process.env.ANDROID_AVD_HOME ? ['-AvdRoot', process.env.ANDROID_AVD_HOME] : []), '-ArgumentsBase64', Buffer.from(JSON.stringify(args)).toString('base64')];
    if (!this.projects.runner.policy.roots.includes(root)) this.projects.runner.policy.roots.push(root);
    const spec = jobSpecSchema.parse({ schemaVersion: 1, jobId, name: 'Android ' + request.kind, scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: 'Android ' + request.kind, tool: 'powershell', argv, cwd: app, timeoutMs: 3600000, recovery: 'manual' }] });
    const plan = this.projects.runner.prepare(spec); this.#plans.set(jobId, { session, plan, toolHash: hash(await readFile(script)) }); return plan;
  }
  async ownedDirectory(root: string, path: string) {
    let cursor = root;
    for (const part of path.split('/')) { if (!part || part === '.' || part === '..') fail('INVALID_VALUE', '$.path', '调试目录必须位于项目内'); cursor = resolve(cursor, part); if (!inside(root, cursor)) fail('CONFLICT', '$.path', '调试目录越界'); try { await mkdir(cursor); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; } await checkedFile(root, relative(root, cursor).replaceAll('\\', '/')); if (!(await lstat(cursor)).isDirectory()) fail('CONFLICT', '$.path', '调试目录被文件占用'); }
  }
  async authorize(scope: StorageScope, id: string) {
    const pending = this.#plans.get(id); if (!pending || JSON.stringify(pending.plan.spec.scope) !== JSON.stringify(scope)) fail('CONFLICT', '$.plan', '计划已失效或不属于当前项目；重新检查命令');
    const { session, plan } = pending;
    if (await this.root(scope) !== session.root || (await this.sources(session.root)).revision !== session.sourceRevision) fail('CONFLICT', '$.revision', '审核后源码/目录变化；重新检查启动命令');
    if (hash(await readFile(resolve(workspace, 'tooling/android/run-tool.ps1'))) !== pending.toolHash) fail('CONFLICT', '$.tool', '运行脚本已变化；重新检查命令');
    const environment = this.#environment = environmentSchema.parse(await this.environmentProvider());
    if (session.kind === 'run' && !environment.devices.some(device => device.serial === session.device && device.state === 'device')) fail('CONFLICT', '$.device', '设备已断开或未授权；重新连接并检查命令');
    if (session.wrapper) for (const [name, expected] of [['entry.dart', session.wrapper.entryHash], ['bridge.dart', session.wrapper.bridgeHash]]) if (hash(await boundedRead(await checkedFile(session.root, session.wrapper.path + '/' + name))) !== expected) fail('CONFLICT', '$.wrapper', '调试入口变化；重新检查命令');
    this.save(scope, session); const grant = this.projects.runner.authorize(plan.spec, plan.digest); this.projects.runner.submit(plan.spec, grant); this.#plans.delete(id);
  }
  async connect(scope: StorageScope, session: Session) {
    const previous = this.#connections.get(session.jobId); if (previous && !previous.vm.closed) return previous;
    if (!session.wrapper) fail('CONFLICT', '$.session', '仅 debug 运行提供 Inspector；发布构建没有调试桥');
    const address = (await boundedRead(await checkedFile(session.root, session.wrapper.path + '/vm-uri.txt'), 4000)).toString('utf8'); const vm = await VmService.connect(address);
    try {
      const list = (await vm.call('getVM')).isolates; if (!Array.isArray(list)) throw new Error('VM 没有主 isolate'); let isolate: string | undefined;
      for (const item of list.slice(0, 20)) { const id = record(item).id; if (typeof id !== 'string') continue; const info = await vm.call('getIsolate', { isolateId: id }); if (Array.isArray(info.extensionRPCs) && info.extensionRPCs.includes('ext.everyonecode.version')) { isolate = id; break; } }
      if (!isolate) throw new Error('调试桥未就绪或版本不支持；等待启动完成后读取');
      const version = await vm.call('ext.everyonecode.version', { isolateId: isolate }); if (version.schemaVersion !== 1 || version.debugOnly !== true) throw new Error('调试桥版本不支持');
      const connection: Connected = { vm, isolate, group: 'everyonecode-' + session.jobId, view: { nodes: [], truncated: false, mode: 'run', connection: 'connected', excerpt: '' } }; this.#connections.set(session.jobId, connection); return connection;
    } catch (error) { vm.close(); throw error; }
  }
  async inspect(scope: StorageScope, session: Session, request: Extract<ReturnType<typeof requestSchema.parse>, { action: 'inspect' }>) {
    if (session.kind !== 'run') fail('CONFLICT', '$.kind', '只有 debug 运行支持元素检查');
    const page = request.pageId ? androidPages(this.projects.local, scope).find(item => item.id === request.pageId) : undefined;
    if (request.pageId && !page) fail('CONFLICT', '$.pageId', '页面不属于当前项目的 Android 目标');
    const connection = await this.connect(scope, session); const params = { isolateId: connection.isolate, objectGroup: connection.group };
    await connection.vm.call('ext.flutter.inspector.show', { isolateId: connection.isolate, enabled: String(request.mode === 'select') });
    if (request.runtimeId && !connection.view.nodes.some(node => node.runtimeId === request.runtimeId)) fail('CONFLICT', '$.runtimeId', '实例已失效或不在当前树；重新读取元素');
    if (request.runtimeId) await connection.vm.call('ext.flutter.inspector.setSelectionById', { ...params, arg: request.runtimeId });
    // Retain only the current tree. The selected Element is owned by Flutter, not this object group.
    await connection.vm.call('ext.flutter.inspector.disposeGroup', params);
    const tree = await connection.vm.call('ext.flutter.inspector.getRootWidgetSummaryTree', params); const parsed = widgetTree(tree.result);
    const chosen = await connection.vm.call('ext.flutter.inspector.getSelectedSummaryWidget', params);
    const selectedNode = widgetTree(chosen.result).nodes[0]; const selected = selectedNode?.runtimeId; const node = parsed.nodes.find(item => item.runtimeId === selected) ?? selectedNode;
    if (node && !parsed.nodes.some(item => item.runtimeId === node.runtimeId)) { if (parsed.nodes.length >= 300) parsed.nodes.pop(); parsed.nodes.push(node); parsed.truncated = true; }
    const view: Connected['view'] = { ...parsed, mode: request.mode, connection: 'connected', excerpt: '', ...(selected ? { selected } : {}) };
    if (node) { const mapped = await locateWidget(session.root, node, session.sources); if (mapped.source) view.source = mapped.source; view.excerpt = mapped.excerpt;
      if (page && scope.projectId) { const exact = Boolean(mapped.stableId && page.matches(mapped.stableId, mapped.source)); view.selection = elementSelectionSchema.parse({ ...scope, page: page.ref, target: 'android', runtimeId: node.runtimeId, instanceId: session.jobId + ':' + node.runtimeId, ...(exact ? { stableId: mapped.stableId } : {}), sources: mapped.source ? [mapped.source] : [], confidence: exact ? 'exact' : mapped.source?.confidence === 'stale' ? 'stale' : 'unavailable', ...(exact ? {} : { reason: mapped.reason || '源码位置已核对，但稳定对象/页面关联尚未验证' }) }); }
    }
    const context = inspectionContext(session.context, request.mode, request.pageId, selected, view.selection?.confidence === 'exact' ? view.selection.stableId : undefined);
    let observed: Session['traces'];
    try { const profile = await connection.vm.call('ext.dart.io.getHttpProfile', { isolateId: connection.isolate }); observed = declaredTraceSource(httpTraces(profile, context), session.dataSourceDeclaration); }
    catch { observed = [{ id: 'network-profile-unavailable', timestamp: new Date().toISOString(), kind: 'boundary', message: 'Dart IO HttpProfile 不可用或连接中断；请求追踪尚未验证，检查进程日志并重新运行', transport: 'inspector', dataSource: 'unknown' }]; }
    this.save(scope, { ...session, context, traces: mergeTraces(session.traces, observed) }); connection.view = view; return view;
  }
  async view(scope: StorageScope, jobId?: string): Promise<AndroidView> {
    const root = await this.root(scope); const pending = jobId ? this.#plans.get(jobId) : undefined;
    if (pending && JSON.stringify(pending.plan.spec.scope) !== JSON.stringify(scope)) fail('CONFLICT', '$.jobId', '任务不属于当前范围');
    const saved = jobId ? this.saved(scope, jobId) : undefined; let session = saved?.session ?? pending?.session;
    if (session && session.root !== root) fail('CONFLICT', '$.root', '运行属于原绑定目录；恢复绑定后核对，不自动迁移');
    const job = jobId && saved ? this.projects.runner.list(scope).find(job => job.spec.jobId === jobId) : undefined;
    if (jobId && !session) fail('CONFLICT', '$.jobId', '没有当前范围的 Android 记录；重新检查命令');
    let message = this.#environment.diagnostics.join('；') || '读取完成；检查设备后审核启动或构建命令'; let artifact: AndroidView['artifact'];
    const connected = jobId ? this.#connections.get(jobId) : undefined;
    if (connected && (!job || job.state !== 'running')) { connected.vm.close(); this.#connections.delete(jobId!); }
    if (connected?.view.source?.confidence === 'exact' && !connected.vm.closed) {
      const source = connected.view.source; let stale = false;
      try { stale = hash(await boundedRead(await checkedFile(root, source.path))) !== source.revision; } catch { stale = true; }
      if (stale) { const reason = '运行后源码已变化/不可读取；重新运行并读取元素'; connected.view.source = { ...source, confidence: 'stale', reason }; connected.view.excerpt = ''; if (connected.view.selection) connected.view.selection = { ...connected.view.selection, confidence: 'stale', reason, sources: [connected.view.source] }; }
    }
    if (job?.state === 'failed' || job?.state === 'waiting') message = '任务失败/中断，保留持久日志；核对设备、工具链、依赖、许可证或签名后重新检查命令。安装/远程请求可能已发生，不能盲重试。';
    if (job?.state === 'running') message = session?.kind === 'run' ? '正在构建/安装/运行；启动完成后读取实际 Widget。断连时先检查 USB/模拟器，再停止并重新审核。' : '原生工具运行中；查看持久日志或停止';
    if (connected?.vm.closed && job?.state === 'running') message = '设备调试连接已断开；保留持久日志，检查 USB/模拟器后重新读取，无法恢复时停止并重新审核运行。设备进程和已发出的请求结果待核对。';
    const events = job ? this.projects.runner.events(scope, job.spec.jobId, Math.max(0, job.sequence - 500)) : [];
    if (session && job && session.lastLogSequence !== job.sequence) { const extra = declaredTraceSource(processTraces(events.filter(event => event.sequence > (session!.lastLogSequence ?? 0)), session.context ?? {}), session.dataSourceDeclaration); session = { ...session, lastLogSequence: job.sequence, traces: [...session.traces, ...extra].slice(-200) }; this.save(scope, session); }
    if (job?.state === 'completed' && session && ['build-debug', 'build-release'].includes(session.kind)) {
      const path = (session.appPath === '.' ? '' : session.appPath + '/') + 'build/app/outputs/flutter-apk/app-' + (session.kind === 'build-release' ? 'release' : 'debug') + '.apk';
      try { const absolute = await checkedFile(root, path); const stat = await lstat(absolute); if (session.artifactBefore && Math.floor(stat.mtimeMs) === session.artifactBefore) throw new Error('stale artifact'); const bytes = await boundedRead(absolute, 256 * 1048576); if (!bytes.length) throw new Error('empty artifact'); artifact = { path, sha256: hash(bytes), bytes: bytes.length, kind: session.kind === 'build-release' ? 'release-apk' : 'debug-apk', installTarget: session.kind === 'build-release' ? 'Android APK；签名身份须独立核对，未声明生产可发布' : 'Android 调试 APK（非商店制品）' }; } catch { message = '工具已退出 0，但没有可验证的新 APK；检查输出与签名，不把旧制品记为成功'; }
    }
    let reviewedArgs: string[] = [];
    const stepArgs = pending?.plan.spec.steps[0]?.argv ?? job?.spec.steps[0]?.argv;
    const encodedIndex = stepArgs?.indexOf('-ArgumentsBase64') ?? -1;
    if (stepArgs && encodedIndex >= 0) { try { const decoded: unknown = JSON.parse(Buffer.from(stepArgs[encodedIndex + 1]!, 'base64').toString('utf8')); if (Array.isArray(decoded) && decoded.every(item => typeof item === 'string')) reviewedArgs = decoded; } catch { /* legacy/non-launcher jobs retain their original argv and logs */ } }
    return viewSchema.parse({ schemaVersion: 1, scope, message, environment: this.#environment, ...(pending ? { plan: pending.plan } : {}), ...(job ? { job } : {}), ...(session ? { operation: { kind: session.kind, appPath: session.appPath, ...(session.device ? { device: session.device } : {}), ...(session.avd ? { avd: session.avd } : {}), argv: reviewedArgs } } : {}), events: events.map(event => ({ ...event, payload: JSON.parse(redactLog(JSON.stringify(event.payload))) })),
      pages: androidPages(this.projects.local, scope).map(item => ({ id: item.id, name: item.name })), sessions: this.projects.runner.list(scope).filter(job => this.saved(scope, job.spec.jobId)?.session.root === root).slice(0, 200).map(job => ({ jobId: job.spec.jobId, kind: this.saved(scope, job.spec.jobId)!.session.kind })),
      connection: connected && !connected.vm.closed ? 'connected' : connected?.vm.closed ? 'disconnected' : job?.state === 'running' && session?.kind === 'run' ? 'starting' : session?.kind === 'run' ? 'disconnected' : 'idle', mode: 'run', nodes: [], truncated: false, excerpt: '', ...(connected && !connected.vm.closed ? connected.view : {}), traces: session?.traces ?? [], ...(session?.dataSourceDeclaration ? { dataSourceDeclaration: session.dataSourceDeclaration } : {}), ...(artifact ? { artifact } : {}), limits });
  }
  async execute(input: unknown, scope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'android.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份/项目变化；重新读取 Android 面板');
      return await this.serial(scope, async () => {
        const request = requestSchema.parse(command.payload); await this.root(scope); let jobId = 'jobId' in request ? request.jobId : undefined;
        if (request.action === 'discover') this.#environment = environmentSchema.parse(await this.environmentProvider());
        if (request.action === 'declare-data-source') {
          const saved = this.saved(scope, request.jobId); const job = this.projects.runner.list(scope).find(item => item.spec.jobId === request.jobId);
          if (!saved || saved.session.kind !== 'run' || job?.state !== 'running') fail('CONFLICT', '$.jobId', '选择当前项目正在运行的 Android debug 任务后声明来源');
          if (request.dataSource !== 'unknown' && !request.reason.trim()) fail('MISSING_FIELD', '$.reason', '填写真实/模拟/混合来源的确认依据；未核对时保留未知');
          this.save(scope, { ...saved.session, dataSourceDeclaration: { dataSource: request.dataSource, reason: redactLog(request.reason.trim()).slice(0, 500), declaredBy: scope.identityId, declaredAt: new Date().toISOString() } });
        }
        if (request.action === 'prepare' || request.action === 'authorize') { const release = this.projects.acquireSource(scope); try { if (request.action === 'prepare') jobId = (await this.prepare(scope, request)).spec.jobId; else await this.authorize(scope, request.jobId); } finally { release(); } }
        if (request.action === 'stop') {
          const saved = this.saved(scope, request.jobId); if (!saved) fail('CONFLICT', '$.jobId', '任务不属于当前范围');
          if (saved.session.kind === 'run') {
            try { const connection = await this.connect(scope, saved.session); await connection.vm.call('ext.flutter.exit', { isolateId: connection.isolate }); } catch { /* VM may close before exit replies; device result still requires verification. */ }
            this.save(scope, { ...saved.session, traces: [...saved.session.traces, traceSchema.parse({ id: 'stop-' + Date.now(), timestamp: new Date().toISOString(), kind: 'boundary', message: '已尝试通过 Flutter 调试服务退出并停止本地任务；设备退出结果待核对，断连时请在设备上关闭应用，业务请求结果另行核对', transport: 'inspector', dataSource: 'unknown' })].slice(-200) });
          }
          await this.projects.runner.cancel(scope, request.jobId); this.#connections.get(request.jobId)?.vm.close(); this.#connections.delete(request.jobId);
        }
        if (request.action === 'inspect') { const session = this.saved(scope, request.jobId)?.session; const job = this.projects.runner.list(scope).find(job => job.spec.jobId === request.jobId); if (!session || job?.state !== 'running') fail('CONFLICT', '$.jobId', '先运行当前项目的 Android debug 任务'); await this.inspect(scope, session, request); }
        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: await this.view(scope, jobId) });
      });
    } catch (error) { const contract = toContractError(error); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { ...contract, message: contract.issues?.[0]?.message ?? (error instanceof Error ? redactLog(error.message).slice(0, 950) : contract.message) } }); }
  }
  close() { for (const connection of this.#connections.values()) connection.vm.close(); this.#connections.clear(); }
}
