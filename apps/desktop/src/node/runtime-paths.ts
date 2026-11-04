import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { lstat, stat, realpath, readFile, mkdir, open, rename } from 'node:fs/promises';
import { resolve, dirname, delimiter } from 'node:path';
import { fail, runtimePathKeys, runtimePathValuesSchema, runtimePathsConfigSchema, runtimePathsRequestSchema, runtimePathsViewSchema, type RuntimePathValues, type RuntimePathsView } from '@everyonecode/contracts';

const execute = promisify(execFile), sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
type Checks = RuntimePathsView['checks'];
type Check = { -readonly [K in keyof Checks[number]]: Checks[number][K] };
async function folder(path: string) { const actual = await realpath(path); if (!(await stat(actual)).isDirectory()) throw Error('目录不存在或不可访问'); return actual; }
async function file(path: string) { if (!(await stat(path)).isFile()) throw Error('必要工具文件不存在'); }
function environment(values: RuntimePathValues, source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATH']) if (source[key]) result[key] = source[key];
  for (const key of runtimePathKeys) if (values[key]) result[key] = values[key];
  return result;
}
export async function checkRuntimePaths(input: unknown, probe = false, source: NodeJS.ProcessEnv = process.env) {
  const requested = runtimePathValuesSchema.parse(input), values: Record<string, string> = {}, checks: Check[] = [];
  for (const key of runtimePathKeys) if (requested[key]) {
    try {
      const path = await folder(requested[key]);
      if (key === 'EVERYONECODE_FLUTTER_SDK') { await file(resolve(path, 'bin/flutter.bat')); await file(resolve(path, 'bin/cache/dart-sdk/bin/dart.exe')); }
      if (key === 'ANDROID_SDK_ROOT' || key === 'ANDROID_HOME') await file(resolve(path, 'platform-tools/adb.exe'));
      if (key === 'JAVA_HOME') { await file(resolve(path, 'bin/java.exe')); await file(resolve(path, 'bin/javac.exe')); }
      values[key] = path; checks.push({ key, state: 'available', message: '目录及必要工具存在；设备、许可证与构建另行验证' });
    } catch { checks.push({ key, state: 'missing', message: '目录或必要工具不存在／不可访问；没有保存或应用此路径' }); }
  }
  const normalized = runtimePathValuesSchema.parse(values);
  if (normalized.ANDROID_HOME && normalized.ANDROID_SDK_ROOT && normalized.ANDROID_HOME.toLowerCase() !== normalized.ANDROID_SDK_ROOT.toLowerCase()) fail('CONFLICT', '$.values', 'ANDROID_HOME 与 ANDROID_SDK_ROOT 必须指向同一 SDK');
  if (probe) for (const check of checks) if (check.state === 'available') {
    const path = normalized[check.key]!;
    const tool = check.key === 'EVERYONECODE_FLUTTER_SDK' ? resolve(path, 'bin/cache/dart-sdk/bin/dart.exe') : check.key === 'JAVA_HOME' ? resolve(path, 'bin/java.exe') : check.key === 'ANDROID_HOME' || check.key === 'ANDROID_SDK_ROOT' ? resolve(path, 'platform-tools/adb.exe') : undefined;
    if (tool) try {
      const result = await execute(tool, [check.key === 'JAVA_HOME' ? '-version' : check.key === 'EVERYONECODE_FLUTTER_SDK' ? '--version' : 'version'], { env: environment(normalized, source), windowsHide: true, timeout: 5000, maxBuffer: 16384 }), version = (result.stdout + result.stderr).trim();
      if (check.key === 'EVERYONECODE_FLUTTER_SDK') { const metadata = JSON.parse(await readFile(resolve(path, 'bin/cache/flutter.version.json'), 'utf8')); if (!/Dart SDK version: 3\.13\.5\b/.test(version) || metadata.frameworkVersion !== '3.47.7' || metadata.frameworkRevision !== 'abaf9c523780a608bd46686fd5e53740a07077f8') throw Error('SDK baseline mismatch'); }
      else if (check.key === 'JAVA_HOME' ? !/\b(?:openjdk|java) version\s+"[0-9]/i.test(version) : !/Android Debug Bridge version\s+[0-9]/.test(version)) throw Error('Wrong tool identity');
      check.message = version.slice(0, 800);
    } catch { check.state = 'missing'; check.message = '工具身份／固定Flutter-Dart基线或版本探测失败／超时；当前配置未改变'; }
  }
  return { values: normalized, checks, valid: checks.every(check => check.state === 'available') };
}
export function applyRuntimePaths(values: RuntimePathValues, target: NodeJS.ProcessEnv = process.env) {
  const input = runtimePathValuesSchema.parse(values), paths: string[] = [];
  for (const key of runtimePathKeys) if (input[key]) target[key] = input[key];
  if (input.EVERYONECODE_FLUTTER_SDK) paths.push(resolve(input.EVERYONECODE_FLUTTER_SDK, 'bin'), resolve(input.EVERYONECODE_FLUTTER_SDK, 'bin/cache/dart-sdk/bin'));
  const sdk = input.ANDROID_SDK_ROOT ?? input.ANDROID_HOME; if (sdk) paths.push(resolve(sdk, 'platform-tools'), resolve(sdk, 'emulator'));
  if (input.JAVA_HOME) paths.push(resolve(input.JAVA_HOME, 'bin'));
  if (paths.length) target.PATH = [...new Set([...paths, ...(target.PATH ?? '').split(delimiter).filter(Boolean)])].join(delimiter);
}
export class RuntimePathsStore {
  readonly path: string;
  #boot: RuntimePathValues = {}; #active: RuntimePathValues = {}; #loaded = false; #writing = false; #startupIssue?: string;
  constructor(readonly profile: string) { this.path = resolve(profile, 'settings/runtime-paths.json'); }
  async #read() {
    let bytes: Buffer;
    try { const info = await lstat(this.path); if (!info.isFile() || info.isSymbolicLink() || info.size > 32768) throw Error('配置文件类型或容量无效'); bytes = await readFile(this.path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { hash: 'none', version: 0, values: {} as RuntimePathValues }; return { hash: 'none', version: 0, values: {} as RuntimePathValues, issue: 'SDK配置不可读取或类型异常；保留原文件，检查权限与文件类型' }; }
    const hash = sha(bytes); try { const config = runtimePathsConfigSchema.parse(JSON.parse(bytes.toString('utf8'))); return { hash, version: config.version, values: config.values }; }
    catch { return { hash, version: 0, values: {} as RuntimePathValues, issue: 'SDK配置格式无效或含未知字段；原文件保留且未加载' }; }
  }
  async startup(target: NodeJS.ProcessEnv = process.env) {
    if (this.#loaded) throw Error('SDK配置只在启动时加载，不允许热重载'); this.#loaded = true;
    const state = await this.#read(); this.#boot = state.values;
    let checks: Checks = [];
    if (!state.issue) try { const checked = await checkRuntimePaths(state.values, true, target); checks = checked.checks; if (checked.valid) applyRuntimePaths(checked.values, target); else this.#startupIssue = '保存的SDK目录或必要工具已缺失／版本不符；本轮未应用客户端路径，请修正并重启'; }
    catch { this.#startupIssue = 'SDK配置存在冲突或检测失败；原设置保留且本轮未应用，请在客户端修正并重启'; }
    const active: Record<string, string> = {}; for (const key of runtimePathKeys) if (target[key]) try { Object.assign(active, runtimePathValuesSchema.parse({ [key]: target[key] })); } catch { this.#startupIssue = '部分继承的SDK环境路径无效；请在客户端设置中核对，不能视为工具已验收'; }
    this.#active = runtimePathValuesSchema.parse(active);
    return this.view(checks);
  }
  async view(checks: Checks = [], message = 'SDK设置仅对本客户端生效；保存或清除后正常退出并重启，不终止当前任务') {
    const state = await this.#read(), restartRequired = JSON.stringify(state.values) !== JSON.stringify(this.#boot);
    const issue = state.issue ?? this.#startupIssue;
    return runtimePathsViewSchema.parse({ schemaVersion: 1, hash: state.hash, version: state.version, values: state.values, active: this.#active, restartRequired, message, checks, ...(issue ? { issue } : {}) });
  }
  async execute(input: unknown, guard: () => void = () => {}) {
    const request = runtimePathsRequestSchema.parse(input); guard();
    if (request.action === 'read') { const view = await this.view(); guard(); return view; }
    if (request.action === 'probe') { const checked = await checkRuntimePaths(request.values, true); guard(); return this.view(checked.checks, checked.valid ? '实际工具探测完成；设备、许可证、原生运行和构建仍需各自验收' : '部分路径或工具探测失败；当前配置未保存或应用'); }
    if (this.#writing) fail('CONFLICT', '$.settings', 'SDK配置正在保存；读取现有记录后重试'); this.#writing = true;
    try {
      const state = await this.#read(); if (state.hash !== request.expectedHash || state.hash === 'none' && state.issue) fail('CONFLICT', '$.expectedHash', 'SDK配置已变化或不可读；未覆盖原文件，请重新读取');
      const checked = await checkRuntimePaths(request.action === 'clear' ? {} : request.values, true); if (!checked.valid) fail('INVALID_VALUE', '$.values', checked.checks.filter(check => check.state !== 'available').map(check => check.key + ' 缺少目录／必要工具或版本身份不符').join('；'));
      const config = runtimePathsConfigSchema.parse({ schemaVersion: 1, version: state.version + 1, values: checked.values });
      await mkdir(dirname(this.path), { recursive: true }); guard();
      const latest = await this.#read(); if (latest.hash !== state.hash) fail('CONFLICT', '$.expectedHash', 'SDK配置在检查期间改变；没有覆盖用户设置');
      if (state.hash !== 'none') { const original = await readFile(this.path); if (sha(original) !== state.hash) fail('CONFLICT', '$.expectedHash', '原配置发生变化；请重新读取'); const backup = await open(resolve(dirname(this.path), 'runtime-paths.before-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.json'), 'wx', 0o600); try { await backup.writeFile(original); await backup.sync(); } finally { await backup.close(); } }
      const temporary = this.path + '.' + randomUUID() + '.pending', handle = await open(temporary, 'wx', 0o600); try { await handle.writeFile(JSON.stringify(config, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
      guard(); if ((await this.#read()).hash !== state.hash) fail('CONFLICT', '$.expectedHash', '保存前原配置变化；保留临时记录，未覆盖用户设置'); await rename(temporary, this.path);
      return this.view(checked.checks, request.action === 'clear' ? '已清除客户端保存的SDK路径；当前任务不变，正常退出并重启后采用系统已有环境' : 'SDK路径已保存；当前任务和进程环境不变，正常退出并重启后生效');
    } finally { this.#writing = false; }
  }
}
// Explicit one-time migration tooling only; the ordinary app never opens a repo
// .env. Parse only whitelisted assignment lines, without evaluating shell text.
export function sdkPathsFromEnvText(source: string): RuntimePathValues {
  const selected: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) { const name = /^\s*(?:export\s+)?([A-Z_]+)\s*=/.exec(line)?.[1]; if (name && runtimePathKeys.some(key => key === name)) { const value = parseEnv(line)[name]; if (value) selected[name] = value; } }
  return runtimePathValuesSchema.parse(selected);
}
