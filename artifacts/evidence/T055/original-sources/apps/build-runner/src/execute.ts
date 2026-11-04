import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { redactBuildText } from '@everyonecode/remote-build';
import type { BuildParams, BuildKind } from '@everyonecode/remote-build/protocol';
import { BuildStore } from './store.js';
import type { BuildSnapshotLike } from './store.js';

export interface RunnerConfig {
  runnerId: string; workspaceRoot: string; token: string; macOSOnly: boolean;
  flutterBin: string; xcodebuildBin: string; maxConcurrent: number; pollIntervalMs: number;
}
export interface ExecutionHandle {
  cancel(): void;
  done: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  timedOut(): boolean;
  cancelled(): boolean;
}

// Build kinds map to fixed, reviewed command shapes. Arbitrary client argv is never interpolated
// into a shell string; every parameter is passed as a separate argv element.
export function commandFor(kind: BuildKind, params: BuildParams, config: RunnerConfig) {
  const timeoutMs = params.timeoutMs ?? 3600000;
  if (timeoutMs > 7200000) throw new Error('TIMEOUT_EXCEEDED');
  if (kind === 'xcode-archive') {
    if (!params.scheme) throw new Error('MISSING_SCHEME');
    return { executable: config.xcodebuildBin, argv: ['archive', '-workspace', params.projectDir, '-scheme', params.scheme, ...(params.configuration ? ['-configuration', params.configuration] : []),
      ...(params.exportMethod ? ['-exportMethod', params.exportMethod] : []), '-archivePath', `build/${params.scheme}.xcarchive`, ...(params.extraArgs ?? [])], timeoutMs };
  }
  const mode = kind === 'flutter-ios-release' ? 'release' : 'debug';
  return { executable: config.flutterBin, argv: ['build', 'ios', '--' + mode, ...(params.flavor ? ['--flavor', params.flavor] : []), ...(params.extraArgs ?? [])], timeoutMs };
}

export function executeBuild(kind: BuildKind, params: BuildParams, snapshot: BuildSnapshotLike,
  store: BuildStore, config: RunnerConfig, onLog: (text: string) => void): ExecutionHandle {
  if (config.macOSOnly && process.platform !== 'darwin') throw new Error('UNSUPPORTED_PLATFORM');
  const snapshotRoot = store.snapshotDir(params.clientJobId);
  const base = resolve(snapshotRoot); const projectDir = resolve(snapshotRoot, params.projectDir);
  if (projectDir !== base && !projectDir.startsWith(base + sep)) throw new Error('INVALID_PROJECT_DIR');
  BuildStore.writeSnapshot(snapshotRoot, { files: snapshot.files });
  mkdirSync(resolve(base, 'build'), { recursive: true });
  const plan = commandFor(kind, params, config);
  // Signing credentials live in the runner environment; they are never sent to, or echoed by, the client.
  const child = spawn(plan.executable, plan.argv, { cwd: projectDir, env: { ...process.env, EVERYONECODE_RUNNER_JOB: params.clientJobId }, shell: false, windowsHide: true });
  let cancelled = false; let timedOut = false; let carry = '';
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, plan.timeoutMs);
  const flush = (final = false) => {
    while (carry.includes('\n') || final && carry) {
      const newline = carry.indexOf('\n'); const count = newline >= 0 ? newline + 1 : carry.length;
      onLog(redactBuildText(carry.slice(0, count))); carry = carry.slice(count);
    }
  };
  const pipe = (chunk: Buffer) => { carry += chunk.toString('utf8'); flush(); };
  child.stdout?.on('data', pipe); child.stderr?.on('data', pipe);
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolveDone => {
    child.on('error', error => { clearTimeout(timer); resolveDone({ code: -1, signal: null }); onLog('runner-error: ' + redactBuildText(error.message)); });
    child.on('close', (code, signal) => { clearTimeout(timer); flush(true); resolveDone({ code, signal }); });
  });
  return { cancel() { cancelled = true; child.kill('SIGKILL'); }, done, timedOut: () => timedOut, cancelled: () => cancelled };
}
export type Execution = ReturnType<typeof executeBuild>;