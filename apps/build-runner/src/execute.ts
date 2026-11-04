import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readdirSync, lstatSync, copyFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { redactBuildText } from '@everyonecode/remote-build';
import type { BuildParams, BuildKind } from '@everyonecode/remote-build/protocol';
import { BuildStore, noLinks } from './store.js';
import type { BuildSnapshotLike } from './store.js';
export interface RunnerConfig {
  runnerId: string; workspaceRoot: string; token: string; macOSOnly: boolean;
  flutterBin: string; xcodebuildBin: string; maxConcurrent: number; pollIntervalMs: number;
}
export interface ExecutionHandle {
  cancel(): void; done: Promise<{ code: number | null; signal: NodeJS.Signals | null }>; timedOut(): boolean; cancelled(): boolean;
}
export function commandFor(kind: BuildKind, params: BuildParams, config: RunnerConfig) {
  const timeoutMs = params.timeoutMs ?? 3600000; if (timeoutMs > 7200000) throw new Error('TIMEOUT_EXCEEDED');
  if (kind === 'xcode-archive') {
    if (!params.scheme) throw new Error('MISSING_SCHEME');
    if (!params.projectDir.endsWith('.xcworkspace') || params.exportMethod) throw new Error('INVALID_XCODE_PARAMS');
    return { executable: config.xcodebuildBin, argv: ['archive', '-workspace', params.projectDir, '-scheme', params.scheme, '-configuration', params.configuration ?? 'Release', '-destination', 'generic/platform=iOS', '-archivePath', 'build/EveryoneCode.xcarchive', ...(params.extraArgs ?? [])], timeoutMs };
  }
  if (params.scheme || params.extraArgs?.length || params.configuration) throw new Error('INVALID_FLUTTER_PARAMS');
  if (kind === 'flutter-ios' && params.exportMethod) throw new Error('INVALID_FLUTTER_PARAMS');
  return { executable: config.flutterBin, argv: ['build', kind === 'flutter-ios-release' ? 'ipa' : 'ios', ...(kind === 'flutter-ios-release' ? ['--release', '--export-method', params.exportMethod ?? 'development'] : ['--simulator', '--debug']), ...(params.flavor ? ['--flavor', params.flavor] : [])], timeoutMs };
}
export function toolEnvironment(id: string) {
  const result: NodeJS.ProcessEnv = { EVERYONECODE_RUNNER_JOB: id };
  for (const key of ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL', 'DEVELOPER_DIR', 'SDKROOT', 'FLUTTER_ROOT', 'PUB_CACHE', 'JAVA_HOME', 'ANDROID_HOME', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']) if (process.env[key]) result[key] = process.env[key];
  return result;
}
// Uploaded projects are executable input. Only a configured development runner may run them.
// Each build has an exclusive snapshot and process group; API credentials are not inherited.
export function executeBuild(kind: BuildKind, params: BuildParams, snapshot: BuildSnapshotLike,
  store: BuildStore, config: RunnerConfig, onLog: (text: string) => void): ExecutionHandle {
  if (config.macOSOnly && process.platform !== 'darwin') throw new Error('UNSUPPORTED_PLATFORM');
  const plan = commandFor(kind, params, config); const base = store.snapshotDir(params.clientJobId);
  BuildStore.writeSnapshot(base, snapshot);
  const projectDir = noLinks(base, resolve(base, params.projectDir));
  if (kind !== 'xcode-archive' && !lstatSync(projectDir).isDirectory()) throw new Error('INVALID_PROJECT_DIR');
  const cwd = kind === 'xcode-archive' ? base : projectDir;
  let current: ChildProcess | undefined; let cancelled = false; let timedOut = false;
  const terminate = () => {
    if (!current?.pid) return;
    if (process.platform !== 'win32') { try { process.kill(-current.pid, 'SIGKILL'); } catch { /* group already exited */ } }
    else { const killer = spawn('taskkill.exe', ['/pid', String(current.pid), '/t', '/f'], { shell: false, windowsHide: true, stdio: 'ignore' }); killer.on('error', () => {}); }
  };
  const run = (executable: string, argv: string[], at: string) => new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((accept, reject) => {
    if (cancelled || timedOut) return accept({ code: null, signal: 'SIGKILL' });
    const child = spawn(executable, argv, { cwd: at, env: toolEnvironment(params.clientJobId), shell: false, windowsHide: true, detached: process.platform !== 'win32' }); current = child;
    const decoder = new StringDecoder('utf8'); let carry = ''; let privateKey = false;
    const line = (value: string) => {
      if (/-----BEGIN .*PRIVATE KEY-----/.test(value)) privateKey = true;
      if (privateKey) { if (/-----END .*PRIVATE KEY-----/.test(value)) privateKey = false; return onLog('[private key redacted]\n'); }
      onLog(redactBuildText(value.replaceAll(config.token, '[redacted]')));
    };
    const flush = (final = false) => {
      while (carry.includes('\n')) { const end = carry.indexOf('\n') + 1; line(carry.slice(0, end)); carry = carry.slice(end); }
      if (carry.length > 32768) { carry = ''; onLog('[oversized log line omitted]\n'); }
      if (final && carry) { line(carry); carry = ''; }
    };
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', (chunk: Buffer) => { try { carry += decoder.write(chunk); flush(); } catch (error) { terminate(); reject(error); } });
    child.once('error', reject);
    child.once('exit', () => { if (process.platform !== 'win32') terminate(); });
    child.once('close', (code, signal) => { try { carry += decoder.end(); flush(true); current = undefined; accept({ code, signal }); } catch (error) { reject(error); } });
  });
  const timer = setTimeout(() => { timedOut = true; terminate(); }, plan.timeoutMs);
  const done = (async () => {
    try {
      onLog(`Starting ${kind}; timeout=${plan.timeoutMs}ms\n`);
      const result = await run(plan.executable, plan.argv, cwd);
      if (result.code !== 0 || cancelled || timedOut) return result;
      const artifactDir = store.artifactsDir(params.clientJobId); mkdirSync(artifactDir, { recursive: true }); noLinks(dirname(artifactDir), artifactDir);
      const bundleDir = kind === 'xcode-archive' ? resolve(base, 'build') : kind === 'flutter-ios' ? resolve(cwd, 'build/ios/iphonesimulator') : resolve(cwd, 'build/ios/ipa');
      try { noLinks(base, bundleDir); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('MISSING_ARTIFACT: build tool exited zero without the expected output directory'); throw error; }
      const names = readdirSync(bundleDir).filter(name => kind === 'flutter-ios-release' ? name.endsWith('.ipa') : kind === 'flutter-ios' ? name.endsWith('.app') : name === 'EveryoneCode.xcarchive');
      if (!names.length || names.length > 20) throw new Error('MISSING_ARTIFACT: build tool exited zero without the expected output');
      for (const name of names) {
        const source = noLinks(base, resolve(bundleDir, name));
        if (kind === 'flutter-ios-release') { if (!lstatSync(source).isFile()) throw new Error('INVALID_ARTIFACT'); copyFileSync(source, resolve(artifactDir, name)); }
        else {
          if (!lstatSync(source).isDirectory()) throw new Error('INVALID_ARTIFACT');
          const packed = await run('/usr/bin/ditto', ['-c', '-k', '--keepParent', source, resolve(artifactDir, name + '.zip')], base);
          if (packed.code !== 0 || cancelled || timedOut) return packed;
        }
      }
      onLog('Build outputs collected; hashes are verified by the runner.\n'); return result;
    } finally { clearTimeout(timer); terminate(); }
  })();
  return { cancel() { cancelled = true; terminate(); }, done, timedOut: () => timedOut, cancelled: () => cancelled };
}
