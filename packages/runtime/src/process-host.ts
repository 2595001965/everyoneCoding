import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import type { JobPlan } from './protocol.js';
import type { ProcessCallbacks, ProcessResult } from './process.js';
export function superviseProcess(command: JobPlan['commands'][number], callbacks: ProcessCallbacks): { done: Promise<ProcessResult>; stop: () => void; hasTargetResult: () => boolean } {
  if (process.platform !== 'win32') throw new Error('Windows Job Object executor requires Windows; no unverified platform fallback');
  let failure: string | undefined; let exitCode: number | undefined;
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const helper = fileURLToPath(new URL('../native/windows-job.ps1', import.meta.url));
  // Exact allowlist: no inherited Provider/OAuth credentials, NODE_OPTIONS, Electron flags or shell profiles.
  const env: NodeJS.ProcessEnv = { SystemRoot: systemRoot, WINDIR: systemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PATH: [dirname(command.executable), resolve(systemRoot, 'System32'), resolve(systemRoot, 'System32/WindowsPowerShell/v1.0')].join(';') };
  // Git identity/credential helper reads the OS user's configuration, independently of product login.
  // Never inherit Git credential/token overrides, tracing, SSH commands or Provider keys.
  if (/[/\\]git\.exe$/i.test(command.executable)) {
    env.USERPROFILE = process.env.USERPROFILE; env.HOME = process.env.USERPROFILE;
    env.GIT_TERMINAL_PROMPT = '0'; env.GCM_INTERACTIVE = 'never';
  }
  const config = Buffer.from(JSON.stringify({ ...command, parentPid: process.pid }), 'utf8').toString('base64');
  const child = spawn(resolve(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Spec', config], { shell: false, windowsHide: true, env });
  // The trusted helper creates containment before starting the target. Native source is never supplied by a project.
  const startedAt = performance.now(); let lastPing = startedAt, lastWrite = startedAt, maxPingGap = 0, callbackMaxMs = 0; let helperSignal: string | null = null;
  const ping = () => {
    const now = performance.now(); maxPingGap = Math.max(maxPingGap, now - lastPing); lastPing = now;
    if (!child.stdin.destroyed) child.stdin.write('\n', () => { lastWrite = performance.now(); });
  };
  child.stdin.on('error', () => {}); ping(); const heartbeat = setInterval(ping, 500);
  const lines = createInterface({ input: child.stdout });
  const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
  lines.on('line', line => {
    const callbackAt = performance.now();
    try {
      const [type, a, b, c] = line.split('|');
      if (type === 'L' && (a === 'stdout' || a === 'stderr') && b) callbacks.log(a, decoders[a].write(Buffer.from(b, 'base64')));
      else if (type === 'R' && a && b && c) callbacks.resource(Number(a), Number(b), Number(c));
      else if (type === 'X') { exitCode = Number(a); if (Number.isSafeInteger(exitCode)) callbacks.resultPending?.(exitCode); }
      else if (type === 'E') failure = 'Windows containment or process launch failed; recheck the tool and directory';
    } catch { failure = 'Process event persistence failed; inspect the saved state before retrying'; child.kill(); }
    finally { callbackMaxMs = Math.max(callbackMaxMs, performance.now() - callbackAt); }
  });
  child.stderr.on('data', () => { failure = 'Windows process helper failed; inspect the trusted host installation'; });
  const done = new Promise<ProcessResult>(accept => {
    let finished = false; let drain: ReturnType<typeof setTimeout> | undefined;
    const finish = (code: number | null) => {
      if (finished) return; finished = true; clearInterval(heartbeat); clearTimeout(drain);
      // The helper has exited; its Job Object handles have been closed by the
      // OS. A descendant retaining a redirected pipe must not keep this client
      // waiting forever for ChildProcess.close after a verified process exit.
      for (const stream of ['stdout', 'stderr'] as const) {
        const tail = decoders[stream].end(); if (tail) try { callbacks.log(stream, tail); } catch { failure = 'Process event persistence failed'; }
      }
      lines.close(); child.stdout.destroy(); child.stderr.destroy(); child.stdin.destroy();
      const now = performance.now();
      const hostDiagnostic = { helperPid: child.pid ?? 0, helperExitCode: code, helperSignal, targetResultObserved: Number.isSafeInteger(exitCode), targetExitCode: Number.isSafeInteger(exitCode) ? exitCode! : null, heartbeatMaxGapMs: Math.round(Math.max(maxPingGap, now - lastPing)), heartbeatLastWriteAgeMs: Math.round(now - lastWrite), callbackMaxMs: Math.round(callbackMaxMs), elapsedMs: Math.round(now - startedAt) };
      // Helper exit codes describe containment/guardian state. They never become
      // target exit codes unless the independent X packet agrees with OS exit.
      accept(failure ? { reason: failure, hostDiagnostic } : exitCode !== undefined && Number.isSafeInteger(exitCode) && code === exitCode ? { exitCode, hostDiagnostic } : { reason: 'Process helper stopped without a verified target result; inspect logs and recovery policy', hostDiagnostic });
    };
    child.once('error', () => { failure = 'Process helper could not start'; });
    child.once('exit', (code, signal) => { helperSignal = signal; clearInterval(heartbeat); drain = setTimeout(() => finish(code), 1000); });
    child.once('close', code => finish(code));
  });
  return { done, stop: () => { if (child.exitCode === null) child.kill(); }, hasTargetResult: () => Number.isSafeInteger(exitCode) };
}
