import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, realpath, readdir, readFile, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, basename } from 'node:path';
import { fail } from '@everyonecode/contracts';
import { inspectionSchema, type Inspection, type RunConfig } from './protocol.js';
const execute = promisify(execFile);
export function inside(root: string, path: string) { const r = relative(root, path); return r === '' || !isAbsolute(r) && r !== '..' && !r.startsWith('../') && !r.startsWith('..\\'); }
export async function directory(path: string) {
  if (!isAbsolute(path) || path.includes('\0')) fail('INVALID_VALUE', '$.root', '请选择现有的绝对目录');
  try { const result = await realpath(path); if (!(await stat(result)).isDirectory()) throw new Error(); return result; }
  catch { fail('INVALID_VALUE', '$.root', '目录不可访问；检查磁盘、权限，或重新绑定源码目录'); }
}
export async function workingDirectory(root: string, path: string) {
  const canonical = await directory(resolve(root, path)); if (!inside(root, canonical)) fail('CONFLICT', '$.cwd', '子应用目录越过所选源码根目录（含链接）；修正配置'); return canonical;
}
export async function findTools(): Promise<Record<string, string>> {
  const tools: Record<string, string> = {};
  for (const name of ['node', 'git', 'powershell', 'java', 'adb']) {
    try { const { stdout } = await execute(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/where.exe'), [name + '.exe'], { timeout: 1500, windowsHide: true, maxBuffer: 16384 });
      const path = stdout.trim().split(/\r?\n/)[0]; if (path) tools[name] = await realpath(path); } catch { /* shown as missing */ }
  }
  return tools;
}
async function exists(path: string, type: 'file' | 'directory') { try { const s = await lstat(path); return !s.isSymbolicLink() && (type === 'directory' ? s.isDirectory() : s.isFile()); } catch { return false; } }
export async function inspectProject(root: string, config: RunConfig, tools: Record<string, string>): Promise<Inspection> {
  const diagnostics: string[] = []; const apps: Inspection['apps'] = []; let accessible = true;
  try { if (await directory(root) !== root || (await lstat(root)).isSymbolicLink()) throw new Error(); } catch { accessible = false; diagnostics.push('源码目录不可访问或链接目标变化；重新绑定或恢复磁盘文件。'); }
  let budget = 500;
  async function scan(path: string, depth: number) {
    if (apps.length >= 100 || budget <= 0) return;
    let entries; try { entries = await readdir(path, { withFileTypes: true }); } catch { diagnostics.push('部分目录不可读：' + relative(root, path).slice(0, 500)); return; }
    for (const name of ['package.json', 'pubspec.yaml']) if (entries.some(e => e.name === name && e.isFile())) {
      try { const target = resolve(path, name); if ((await stat(target)).size > 262144) { diagnostics.push('清单超过 256 KiB，未读取：' + relative(root, target)); continue; }
        const source = await readFile(target, 'utf8'); const scripts: { name: string; command: string }[] = []; let appName = basename(path);
        if (name === 'package.json') { const value: unknown = JSON.parse(source); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
          const data = value as Record<string, unknown>; if (typeof data.name === 'string') appName = data.name.slice(0, 200) || appName;
          if (data.scripts && typeof data.scripts === 'object' && !Array.isArray(data.scripts)) for (const [key, val] of Object.entries(data.scripts).slice(0, 50)) if (typeof val === 'string') scripts.push({ name: key.slice(0, 200), command: val.slice(0, 4000) });
        } else { appName = /^name:\s*([^\s#]+)/m.exec(source)?.[1]?.slice(0, 200) ?? appName; }
        apps.push({ path: relative(root, path).replaceAll('\\', '/') || '.', kind: name === 'package.json' ? 'node' : 'flutter', name: appName, scripts,
          dependenciesInstalled: await exists(resolve(path, name === 'package.json' ? 'node_modules' : '.dart_tool/package_config.json'), name === 'package.json' ? 'directory' : 'file') });
      } catch { diagnostics.push('清单无法解析，仅保留源码：' + relative(root, resolve(path, name))); }
    }
    if (depth === 3) return;
    for (const entry of entries) {
      if (--budget < 0) break;
      if (entry.isDirectory() && !entry.isSymbolicLink() && !['node_modules', 'dist', 'build', 'Pods', '.git', '.dart_tool', '.idea', '.gradle'].includes(entry.name) && !entry.name.startsWith('.')) await scan(resolve(path, entry.name), depth + 1);
    }
  }
  if (accessible) await scan(root, 0);
  if (budget <= 0 || apps.length >= 100) diagnostics.push('达到只读扫描上限（深度 3、500 项、100 应用）；可手动配置未列出的子应用。');
  let git: Inspection['git'] = tools.git ? 'not_git' : 'unavailable';
  if (tools.git && accessible) try { const { stdout } = await execute(tools.git, ['-C', root, 'rev-parse', '--is-inside-work-tree'], { windowsHide: true, timeout: 2500 }); if (stdout.trim() === 'true') git = 'repository'; } catch { /* non Git is valid */ }
  const environment: Inspection['environment'] = [];
  for (const name of ['node', 'git'] as const) {
    let message = '工具未安装或不在 PATH'; let available = false;
    if (tools[name]) try { const { stdout } = await execute(tools[name], ['--version'], { timeout: 2500, windowsHide: true, maxBuffer: 16384 }); message = stdout.trim().slice(0, 500); available = Boolean(message); } catch { message = '工具存在但版本探测失败；检查安装'; }
    environment.push({ name, state: available ? 'available' : 'missing', message, repair: name === 'node' ? 'https://nodejs.org/en/download · 安装后重启客户端重新探测' : 'https://git-scm.com/downloads/win · 非 Git 项目可继续使用目录' });
  }
  let flutter = 'Flutter SDK 未找到'; let flutterState: 'available' | 'missing' = 'missing';
  if (tools.powershell) try {
    const { stdout } = await execute(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/where.exe'), ['flutter.bat'], { windowsHide: true, timeout: 1500 });
    const flutterPath = await realpath(stdout.trim().split(/\r?\n/)[0]!);
    // Fixed trusted version probe. No project commands/config are evaluated. Flutter's Windows launcher is a batch file.
    const source = "& '" + flutterPath.replaceAll("'", "''") + "' --suppress-analytics --version --machine";
    const result = await execute(tools.powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], { timeout: 5000, windowsHide: true, maxBuffer: 32768 });
    const version = JSON.parse(result.stdout); if (typeof version.frameworkVersion === 'string') { flutter = 'Flutter ' + version.frameworkVersion + ' / Dart ' + String(version.dartSdkVersion); flutterState = 'available'; }
  } catch { /* no SDK or failed probe remains missing */ }
  environment.push({ name: 'flutter', state: flutterState, message: flutter.slice(0, 900), repair: 'https://docs.flutter.dev/install · 按工程基线安装 SDK 后重启；原生构建仍需单独验证' });
  const sdk = process.env.ANDROID_SDK_ROOT ?? process.env.ANDROID_HOME; let android = false; let androidMessage = '缺少 JDK / Android SDK / adb';
  if (sdk && tools.java && tools.adb && await exists(sdk, 'directory')) try {
    await execute(tools.java, ['-version'], { timeout: 2500, windowsHide: true, maxBuffer: 16384 });
    await execute(tools.adb, ['version'], { timeout: 2500, windowsHide: true, maxBuffer: 16384 }); android = true; androidMessage = 'JDK、SDK 目录与 adb 可用；设备、许可证及原生构建尚未验证';
  } catch { androidMessage = '工具已配置，版本探测失败；检查 JDK、SDK 与 PATH'; }
  environment.push({ name: 'android', state: android ? 'available' : 'missing', message: androidMessage, repair: 'https://docs.flutter.dev/platform-integration/android/setup · 配置 JDK、SDK、adb；设备运行由移动任务验收' });
  environment.push({ name: 'remote_macos', state: process.env.MACOS_RUNNER_URL ? 'unverified' : 'missing', message: process.env.MACOS_RUNNER_URL ? '已配置 Runner 地址，认证与 Xcode 能力尚未验证' : '未配置认证 macOS/Xcode Runner', repair: '按 docs/engineering/environment-dependencies.md 配置；T029 接通认证与真实能力验证' });
  const needed = new Set(config.services.flatMap(s => s.requires));
  if (apps.some(a => a.kind === 'node')) needed.add('node'); if (apps.some(a => a.kind === 'flutter')) { needed.add('flutter'); needed.add('android'); needed.add('remote_macos'); }
  if (!apps.length && accessible) diagnostics.push('未发现受支持的应用清单；可以手动设置运行组合，目录不会自动执行或安装。');
  for (const app of apps) if (!app.dependenciesInstalled) diagnostics.push(app.path + '：依赖目录未就绪；检查锁文件，手动配置并审核安装命令后在任务终端执行。');
  return inspectionSchema.parse({ root, exists: accessible, git, apps, diagnostics: diagnostics.slice(0, 100), environment, missing: environment.filter(e => needed.has(e.name) && e.state !== 'available').map(e => e.name) });
}
