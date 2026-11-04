import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, relative } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createHash } from 'node:crypto';
import { fail, stableIdSchema } from '@everyonecode/contracts';
import { snapshotHash, redactBuildText } from '@everyonecode/remote-build';
import { iosControlSchema, iosEnvironmentSchema, iosFrameSchema, iosInspectionSchema, iosStartSchema, iosStatusSchema, type IosStart, type IosStatus, type IosInspection, type IosAction } from '@everyonecode/mobile-runtime/ios/protocol';
import { VmService } from '@everyonecode/mobile-runtime/vm';
import { record, widgetTree, httpTraces } from '@everyonecode/mobile-runtime/inspector';
import { BuildStore, atomicJson, noLinks, inside } from './store.js';
import { toolEnvironment, type RunnerConfig } from './execute.js';
import { redactLog } from '@everyonecode/runtime/redact';
const run = promisify(execFile);
const terminal = (state: string) => ['stopped', 'failed'].includes(state);
type Session = { status: IosStatus; digest: string; root: string; projectDir: string; operations: { id: string; digest: string; state: 'pending' | 'completed' | 'unknown' }[]; child?: ChildProcess; vm?: VmService; address?: string; isolate?: string; inspection?: IosInspection; mode: 'run' | 'select'; timer?: ReturnType<typeof setTimeout>; stopping?: boolean; privateKey?: boolean };

// The raw VM URI remains on the authenticated Apple runner. No arbitrary RPC proxy is exposed.
export async function inspectIosVm(vm: VmService, isolate: string, id: string, mode: 'run' | 'select', runtimeId?: string): Promise<IosInspection> {
  const params = { isolateId: isolate, objectGroup: 'everyonecode-ios-' + id };
  await vm.call('ext.flutter.inspector.show', { isolateId: isolate, enabled: String(mode === 'select') });
  if (runtimeId) await vm.call('ext.flutter.inspector.setSelectionById', { ...params, arg: runtimeId });
  await vm.call('ext.flutter.inspector.disposeGroup', params);
  const tree = widgetTree((await vm.call('ext.flutter.inspector.getRootWidgetSummaryTree', params)).result);
  const selected = widgetTree((await vm.call('ext.flutter.inspector.getSelectedSummaryWidget', params)).result).nodes[0];
  if (selected && !tree.nodes.some(node => node.runtimeId === selected.runtimeId)) { if (tree.nodes.length >= 300) tree.nodes.pop(); tree.nodes.push(selected); tree.truncated = true; }
  let traces: IosInspection['traces'];
  try { traces = httpTraces(await vm.call('ext.dart.io.getHttpProfile', { isolateId: isolate }), selected ? { runtimeId: selected.runtimeId } : {}); }
  catch { traces = [{ id: 'profile-unavailable', timestamp: new Date().toISOString(), kind: 'boundary', message: 'Dart IO 请求追踪不可用；查看运行日志和真实后端，不把缺失记录当成没有请求', transport: 'inspector', dataSource: 'unknown' }]; }
  return iosInspectionSchema.parse({ schemaVersion: 1, sessionId: id, ...tree, ...(selected ? { selected: selected.runtimeId } : {}), mode, traces });
}
export class IosRuntimeService {
  readonly #root: string; readonly #lock: BuildStore; readonly #sessions = new Map<string, Session>(); readonly #queues = new Map<string, Promise<unknown>>();
  constructor(readonly config: RunnerConfig) {
    this.#root = resolve(config.workspaceRoot, 'ios-runtime'); this.#lock = new BuildStore(this.#root);
    try {
      for (const file of readdirSync(this.#root).filter(name => name.endsWith('.session'))) {
        const raw = JSON.parse(readFileSync(noLinks(this.#root, resolve(this.#root, file)), 'utf8'));
        const status = iosStatusSchema.parse(raw.status); if (file !== status.sessionId + '.session' || !/^[a-f0-9]{64}$/.test(raw.digest)) throw new Error('CORRUPT_IOS_JOURNAL');
        if (!Array.isArray(raw.operations) || raw.operations.length > 1000 || raw.operations.some((operation: { id: string; digest: string; state: string }) => { stableIdSchema.parse(operation.id); return !/^[a-f0-9]{64}$/.test(operation.digest) || !['pending', 'completed', 'unknown'].includes(operation.state); })) throw new Error('CORRUPT_IOS_OPERATIONS');
        const session: Session = { status, digest: raw.digest, root: resolve(this.#root, 'snapshots', status.sessionId), projectDir: String(raw.projectDir), operations: raw.operations.map((item: Session['operations'][number]) => ({ ...item, state: item.state === 'pending' ? 'unknown' : item.state })), mode: 'run' };
        if (!terminal(status.state)) session.status = { ...status, state: 'unknown', connection: 'disconnected', updatedAt: new Date().toISOString(), message: 'Runner 重启；原进程/设备/业务请求结果未知，核对保留目录与设备后人工恢复，禁止自动重放' };
        this.#sessions.set(status.sessionId, session); this.#save(session);
      }
    } catch (error) { this.#lock.close(); throw error; }
  }
  #save(session: Session) {
    try { atomicJson(resolve(this.#root, session.status.sessionId + '.session'), { status: iosStatusSchema.parse(session.status), digest: session.digest, projectDir: session.projectDir, operations: session.operations }); }
    catch { session.status = { ...session.status, state: 'unknown', connection: 'disconnected', message: 'PERSISTENCE_FAILED：停止操作并修复 Runner 存储，保留原会话；不要重新提交' }; this.#kill(session); throw new Error('PERSISTENCE_FAILED'); }
  }
  #patch(session: Session, patch: Partial<IosStatus>) { session.status = iosStatusSchema.parse({ ...session.status, ...patch, updatedAt: new Date().toISOString() }); this.#save(session); }
  #get(id: string) { stableIdSchema.parse(id); const session = this.#sessions.get(id); if (!session) fail('CONFLICT', '$.sessionId', 'Runner 没有原会话；核对原 Runner，勿盲目重新运行'); return session; }
  #safeLog(input: string) { return redactLog(redactBuildText(input.replaceAll(this.config.token, '[redacted]').replace(/(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/[^\s"']*/g, '[VM service redacted]'))).slice(0, 2000); }
  #log(session: Session, input: string) {
    if (/-----BEGIN .*PRIVATE KEY-----/.test(input)) session.privateKey = true;
    if (session.privateKey) { if (/-----END .*PRIVATE KEY-----/.test(input)) session.privateKey = false; input = '[private key redacted]\n'; }
    const log = (session.status.log + this.#safeLog(input)).slice(-200000); this.#patch(session, { log });
  }
  async discover() {
    if (process.platform !== 'darwin') return iosEnvironmentSchema.parse({ schemaVersion: 1, platform: process.platform, devices: [], diagnostics: ['UNSUPPORTED_PLATFORM：iOS 运行需要认证 macOS/Xcode Runner，Windows/Android 不替代 iOS'] });
    const options = { timeout: 30000, maxBuffer: 1000000, env: toolEnvironment('ios-discovery') };
    const diagnostics: string[] = []; const devices: ReturnType<typeof iosEnvironmentSchema.parse>['devices'] = [];
    try {
      const result = JSON.parse((await run('/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '--json'], options)).stdout);
      for (const [runtime, group] of Object.entries(record(result.devices))) {
        if (!runtime.includes('iOS') || !Array.isArray(group)) continue;
        for (const item of group) if (item.isAvailable === true) devices.push({ id: item.udid, name: item.name, simulator: true, state: item.state, runtime });
      }
    } catch { diagnostics.push('simctl 列表失败；检查 Xcode 选择、许可证和 iOS 模拟器 runtime'); }
    try {
      const result = JSON.parse((await run(this.config.flutterBin, ['devices', '--machine'], options)).stdout);
      if (!Array.isArray(result)) throw new Error('Invalid Flutter device list');
      for (const item of result) if (String(item.targetPlatform).startsWith('ios') && item.isSupported === true && !devices.some(device => device.id === item.id)) devices.push({ id: item.id, name: item.name, simulator: Boolean(item.emulator), state: 'connected', runtime: String(item.sdk ?? '') });
    } catch { diagnostics.push('Flutter 设备列表失败；检查固定 SDK、设备信任、Developer Mode 和签名'); }
    return iosEnvironmentSchema.parse({ schemaVersion: 1, platform: process.platform, devices: devices.slice(0, 200), diagnostics });
  }
  status(id: string) {
    const session = this.#get(id);
    if (session.vm?.closed && session.status.connection === 'connected') this.#patch(session, { connection: 'disconnected', message: 'iOS VM 已断开；读取原会话日志并核对设备，停止/重新运行前核对业务副作用' });
    return session.status;
  }
  async start(input: unknown) {
    const request = iosStartSchema.parse(input); const id = request.sessionId;
    if (request.timeoutMs > 7200000 || request.projectDir !== '.' && (request.projectDir.includes('\\') || request.projectDir.startsWith('/') || request.projectDir.split('/').some(p => !p || p === '.' || p === '..' || /[:\x00-\x1f]/.test(p)))) fail('INVALID_VALUE', '$.projectDir', '使用快照内规范 Flutter 相对目录；最长运行两小时');
    const digest = createHash('sha256').update(JSON.stringify({ ...request, snapshot: snapshotHash(request.snapshot) })).digest('hex');
    const existing = this.#sessions.get(id); if (existing) { if (existing.digest !== digest) fail('CONFLICT', '$.sessionId', '原会话 ID 已绑定不同内容'); return existing.status; }
    if ([...this.#sessions.values()].some(item => !terminal(item.status.state))) fail('CONFLICT', '$.sessionId', 'Runner 有活动/未知 iOS 会话；先核对原会话及设备，不自动重放');
    const now = new Date().toISOString(); const session: Session = { digest, root: resolve(this.#root, 'snapshots', id), projectDir: request.projectDir, operations: [], mode: 'run', status: { schemaVersion: 1, sessionId: id, deviceId: request.deviceId, simulator: false, state: 'starting', createdAt: now, updatedAt: now, snapshotHash: snapshotHash(request.snapshot), log: '', connection: 'starting', message: '已持久保存运行意图；准备 Apple 设备及隔离 debug 入口' } };
    this.#sessions.set(id, session); this.#save(session);
    void this.#launch(session, request).catch(error => { clearTimeout(session.timer); if (session.status.state === 'unknown') return; try { this.#patch(session, { state: session.stopping ? 'stopped' : 'failed', connection: 'disconnected', message: session.stopping ? '启动/运行已停止；核对设备与已发生的业务结果' : this.#safeLog(error instanceof Error ? error.message : String(error)) || 'iOS 启动失败' }); } catch { /* unknown retained in memory; original durable intent remains */ } });
    return session.status;
  }
  async #launch(session: Session, request: IosStart) {
    if (process.platform !== 'darwin') throw new Error('UNSUPPORTED_PLATFORM：iOS 只能在真实 macOS/Xcode Runner 运行');
    const environment = await this.discover(); const device = environment.devices.find(item => item.id === request.deviceId);
    if (session.stopping) return this.#patch(session, { state: 'stopped', connection: 'disconnected', message: '设备发现期间已停止；没有继续构建或启动模拟器' });
    if (!device) throw new Error('DEVICE_UNAVAILABLE：设备未连接或模拟器不可用，检查信任/Developer Mode/签名');
    this.#patch(session, { simulator: device.simulator });
    BuildStore.writeSnapshot(session.root, request.snapshot); const app = noLinks(session.root, resolve(session.root, request.projectDir));
    noLinks(session.root, resolve(app, 'pubspec.yaml')); noLinks(session.root, resolve(app, 'lib/main.dart')); noLinks(session.root, resolve(app, 'ios'));
    const bridge = fileURLToPath(new URL('../../../templates/flutter-app/dev-bridge/ios.dart', import.meta.url));
    // Never trust/upload a project's own debug bridge or add debug code to release sources.
    const debugDir = resolve(app, 'lib/everyonecode_debug_' + request.sessionId.replaceAll('-', '')); mkdirSync(debugDir, { recursive: false });
    writeFileSync(resolve(debugDir, 'bridge.dart'), readFileSync(bridge), { flag: 'wx' });
    writeFileSync(resolve(debugDir, 'entry.dart'), "import '../main.dart' as app;\nimport 'bridge.dart';\nFuture<void> main() async { installEveryoneCodeIosBridge(); await Future.sync(app.main); }\n", { flag: 'wx' });
    session.timer = setTimeout(() => { session.stopping = true; this.#log(session, 'TIMEOUT：运行时限已到；停止实际进程，远程业务结果须另核对\n'); this.#kill(session); }, request.timeoutMs);
    if (device.simulator && device.state !== 'Booted') {
      await this.#short(session, '/usr/bin/xcrun', ['simctl', 'boot', device.id]);
      await this.#short(session, '/usr/bin/xcrun', ['simctl', 'bootstatus', device.id, '-b']);
    }
    if (session.stopping) return this.#patch(session, { state: 'stopped', connection: 'disconnected', message: '启动期间已停止；设备/业务副作用需核对' });
    const argv = ['run', '--debug', '--machine', '--track-widget-creation', '-d', device.id, '--target=' + relative(app, resolve(debugDir, 'entry.dart')).replaceAll('\\', '/')];
    this.#log(session, `flutter ${argv.join(' ')}\n`);
    const child = this.#spawn(session, this.config.flutterBin, argv, app); const decoder = new StringDecoder('utf8'); let pending = '';
    const line = (input: string) => {
      try {
        const messages = JSON.parse(input);
        if (Array.isArray(messages)) for (const message of messages) {
          const params = record(message.params);
          if (message.event === 'app.debugPort' && (typeof params.wsUri === 'string' || typeof params.baseUri === 'string')) session.address = String(params.wsUri ?? params.baseUri);
          if (message.event === 'app.started') this.#patch(session, { state: 'running', message: 'iOS 应用已由 Flutter 启动；读取实际画面/Widget/请求', connection: 'starting' });
        }
      } catch { /* non-machine diagnostic, redacted below */ }
      this.#log(session, input + '\n');
    };
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', chunk => {
      try { pending += decoder.write(chunk); while (pending.includes('\n')) { const n = pending.indexOf('\n'); line(pending.slice(0, n)); pending = pending.slice(n + 1); } if (pending.length > 32000) { pending = ''; this.#log(session, '[oversized log omitted]\n'); } }
      catch { this.#kill(session); }
    });
    await new Promise<void>(accept => child.once('close', (code) => {
      clearTimeout(session.timer); session.vm?.close();
      try { if (pending) line(pending + decoder.end()); if (session.status.state !== 'unknown') this.#patch(session, { state: session.stopping || code === 0 ? 'stopped' : 'failed', connection: 'disconnected', ...(code !== null ? { exitCode: code } : {}), message: session.stopping ? '运行进程已停止；设备应用与已发业务请求结果仍需核对' : code === 0 ? 'Flutter 运行已结束' : 'IOS_RUN_FAILED：查看日志；核对 Xcode、依赖、设备权限和签名后显式新建运行' }); } finally { accept(); }
    }));
  }
  #spawn(session: Session, executable: string, argv: string[], cwd: string) {
    const child = spawn(executable, argv, { cwd, shell: false, detached: process.platform !== 'win32', windowsHide: true, env: toolEnvironment(session.status.sessionId), stdio: ['ignore', 'pipe', 'pipe'] }); session.child = child;
    child.once('error', () => { try { this.#patch(session, { state: 'failed', connection: 'disconnected', message: 'TOOL_START_FAILED：检查 Runner 工具路径/权限，保留原会话后重试' }); } catch { /* persistence already reported unknown */ } });
    return child;
  }
  #short(session: Session, executable: string, args: string[]) {
    return new Promise<void>((accept, reject) => {
      if (session.stopping) return reject(new Error('START_CANCELLED'));
      const child = this.#spawn(session, executable, args, session.root); let output = '';
      for (const stream of [child.stdout, child.stderr]) stream?.on('data', data => { output = (output + String(data)).slice(-10000); });
      child.once('error', reject); child.once('close', code => { this.#log(session, output); if (code === 0) accept(); else reject(new Error('SIMULATOR_BOOT_FAILED：检查 Xcode/iOS runtime 和原设备状态')); });
    });
  }
  #kill(session: Session) { if (!session.child?.pid) return; try { process.kill(-session.child.pid, 'SIGKILL'); } catch { /* process already closed; never kill a persisted old PID */ } }
  async #connect(session: Session) {
    if (session.vm && !session.vm.closed && session.isolate) return { vm: session.vm, isolate: session.isolate };
    if (!session.address || !['starting', 'running'].includes(session.status.state)) throw new Error('DEBUG_NOT_READY：等待 iOS debug 启动；签名/断线请看日志');
    const vm = await VmService.connect(session.address);
    try {
      const info = await vm.call('getVM'); if (info.operatingSystem !== 'ios') throw new Error('NOT_IOS_VM：拒绝 Android/浏览器/Tester 冒充 iOS');
      for (const candidate of (Array.isArray(info.isolates) ? info.isolates.slice(0, 20) : [])) {
        if (typeof candidate.id !== 'string') continue;
        const isolate = await vm.call('getIsolate', { isolateId: candidate.id });
        if (!Array.isArray(isolate.extensionRPCs) || !isolate.extensionRPCs.includes('ext.everyonecode.interact')) continue;
        const version = await vm.call('ext.everyonecode.version', { isolateId: candidate.id });
        if (version.schemaVersion !== 1 || version.target !== 'ios' || version.debugOnly !== true) throw new Error('UNSUPPORTED_IOS_BRIDGE');
        session.vm = vm; session.isolate = candidate.id; this.#patch(session, { connection: 'connected' }); return { vm, isolate: candidate.id };
      }
      throw new Error('IOS_BRIDGE_NOT_READY');
    } catch (error) { vm.close(); throw error; }
  }
  async control(id: string, input: unknown): Promise<unknown> {
    const envelope = iosControlSchema.parse(input); const operation = envelope.operation; const previous = this.#queues.get(id) ?? Promise.resolve();
    const work = previous.catch(() => {}).then(async () => {
      const session = this.#get(id);
      if (operation.action !== 'tap' && operation.action !== 'text') return this.#control(session, operation);
      const digest = createHash('sha256').update(JSON.stringify(operation)).digest('hex'); const existing = session.operations.find(item => item.id === envelope.operationId);
      if (existing) { if (existing.digest !== digest || existing.state !== 'completed') throw new Error('INTERACTION_UNKNOWN_OR_CONFLICT：保留原操作并核对设备/真实后端，禁止重放'); return this.status(id); }
      if (session.operations.some(item => item.state !== 'completed')) throw new Error('INTERACTION_UNKNOWN：原业务结果未知；核对设备/后端，停止原会话后再显式运行');
      if (session.mode !== 'run' || !session.inspection?.nodes.some(node => node.runtimeId === operation.runtimeId)) throw new Error('STALE_WIDGET：先切回交互模式并重新选择当前实例');
      if (session.operations.length >= 1000) throw new Error('INTERACTION_LIMIT：保存本次证据并停止会话');
      const intent: Session['operations'][number] = { id: envelope.operationId, digest, state: 'pending' }; session.operations.push(intent);
      this.#patch(session, { interaction: { operationId: envelope.operationId, kind: operation.action, state: 'pending' } });
      try { const result = await this.#control(session, operation); intent.state = 'completed'; this.#patch(session, { interaction: { operationId: envelope.operationId, kind: operation.action, state: 'completed' } }); return { ...result as object, interaction: session.status.interaction }; }
      catch (error) { intent.state = 'unknown'; this.#patch(session, { interaction: { operationId: envelope.operationId, kind: operation.action, state: 'unknown' } }); throw error; }
    }); this.#queues.set(id, work);
    try { return await work; } finally { if (this.#queues.get(id) === work) this.#queues.delete(id); }
  }
  async #control(session: Session, operation: IosAction): Promise<unknown> {
    if (operation.action === 'stop') {
      if (session.status.state === 'unknown') throw new Error('RESULT_UNKNOWN：重启后先人工核对 Runner 原进程/设备，禁止按旧 PID 终止或重放');
      if (terminal(session.status.state)) return this.status(session.status.sessionId);
      session.stopping = true; this.#patch(session, { state: 'stopping', message: '已请求停止，等待实际进程退出；业务请求不能假定撤销' });
      if (session.vm && session.isolate && !session.vm.closed) await session.vm.call('ext.flutter.exit', { isolateId: session.isolate }).catch(() => {});
      this.#kill(session); return this.status(session.status.sessionId);
    }
    const { vm, isolate } = await this.#connect(session);
    if (operation.action === 'inspect') {
      if (operation.runtimeId && !session.inspection?.nodes.some(node => node.runtimeId === operation.runtimeId)) throw new Error('STALE_WIDGET：刷新当前会话树后选择实例');
      const result = await inspectIosVm(vm, isolate, session.status.sessionId, operation.mode, operation.runtimeId); session.mode = operation.mode;
      // Rewrite creation URIs to paths inside the exact uploaded snapshot; never disclose Apple paths.
      const nodes = result.nodes.map(node => {
        if (!node.location) return node;
        try { const path = fileURLToPath(node.location.file); inside(session.root, path); return { ...node, location: { ...node.location, file: relative(session.root, path).replaceAll('\\', '/') } }; }
        catch { return { runtimeId: node.runtimeId, label: node.label, ...(node.parent ? { parent: node.parent } : {}) }; }
      });
      session.inspection = { ...result, nodes }; return session.inspection;
    }
    if (operation.action === 'tap' || operation.action === 'text') {
      if (session.mode !== 'run') throw new Error('SELECT_MODE：先切回交互模式，再显式触发真实业务操作');
      if (!session.inspection?.nodes.some(node => node.runtimeId === operation.runtimeId)) throw new Error('STALE_WIDGET：先读取当前 Widget 树');
      await vm.call('ext.everyonecode.interact', { isolateId: isolate, id: operation.runtimeId, kind: operation.action, ...(operation.action === 'text' ? { value: operation.value } : {}) });
      return this.status(session.status.sessionId); // Text/body never written to journal/log.
    }
    let png: string; let source: 'simctl' | 'flutter-inspector';
    if (session.status.simulator) {
      const path = resolve(session.root, 'frame.png'); await run('/usr/bin/xcrun', ['simctl', 'io', session.status.deviceId, 'screenshot', '--type=png', path], { timeout: 15000, maxBuffer: 10000, env: toolEnvironment(session.status.sessionId) });
      png = readFileSync(noLinks(session.root, path)).toString('base64');
      // Fit ordinary high-density simulator frames into the existing IPC string budget.
      for (const dimension of [600, 400]) { if (png.length <= 960000) break; await run('/usr/bin/sips', ['-Z', String(dimension), path], { timeout: 10000, maxBuffer: 10000, env: toolEnvironment(session.status.sessionId) }); png = readFileSync(noLinks(session.root, path)).toString('base64'); }
      source = 'simctl';
    } else {
      // Recent physical iOS does not support flutter screenshot. Use the real Flutter render subtree.
      const tree = widgetTree((await vm.call('ext.flutter.inspector.getRootWidgetSummaryTree', { isolateId: isolate, objectGroup: 'everyonecode-ios-frame' })).result);
      try { const result = await vm.call('ext.flutter.inspector.screenshot', { isolateId: isolate, id: tree.nodes[0]?.runtimeId, width: '320', height: '480', maxPixelRatio: '1' }); if (typeof result.result !== 'string') throw new Error('FRAME_UNAVAILABLE'); png = result.result; source = 'flutter-inspector'; }
      finally { await vm.call('ext.flutter.inspector.disposeGroup', { isolateId: isolate, objectGroup: 'everyonecode-ios-frame' }); }
    }
    if (!Buffer.from(png, 'base64').subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('INVALID_FRAME_PNG');
    return iosFrameSchema.parse({ schemaVersion: 1, sessionId: session.status.sessionId, capturedAt: new Date().toISOString(), source, png });
  }
  close() { for (const session of this.#sessions.values()) { session.stopping = true; clearTimeout(session.timer); session.vm?.close(); this.#kill(session); } this.#lock.close(); }
}
