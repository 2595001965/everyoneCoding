import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import type { JobPlan } from './protocol.js';
export interface ProcessCallbacks { log(stream: 'stdout' | 'stderr', text: string): void; resource(pid: number, cpuMs: number, rssBytes: number): void; resultPending?: (observedExitCode: number) => void }
export interface ProcessResult { exitCode?: number; reason?: string }
export function controlledProcess(command: JobPlan['commands'][number], callbacks: ProcessCallbacks): { done: Promise<ProcessResult>; stop: () => void; hasTargetResult: () => boolean } {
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
  const ping = () => { if (!child.stdin.destroyed) child.stdin.write('\n', () => {}); };
  child.stdin.on('error', () => {}); ping(); const heartbeat = setInterval(ping, 500);
  const lines = createInterface({ input: child.stdout });
  const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
  lines.on('line', line => {
    try {
      const [type, a, b, c] = line.split('|');
      if (type === 'L' && (a === 'stdout' || a === 'stderr') && b) callbacks.log(a, decoders[a].write(Buffer.from(b, 'base64')));
      else if (type === 'R' && a && b && c) callbacks.resource(Number(a), Number(b), Number(c));
      else if (type === 'X') { exitCode = Number(a); if (Number.isSafeInteger(exitCode)) callbacks.resultPending?.(exitCode); }
      else if (type === 'E') failure = 'Windows containment or process launch failed; recheck the tool and directory';
    } catch { failure = 'Process event persistence failed; inspect the saved state before retrying'; child.kill(); }
  });
  child.stderr.on('data', () => { failure = 'Windows process helper failed; inspect the trusted host installation'; });
  const done = new Promise<ProcessResult>(accept => {
    child.once('error', () => { failure = 'Process helper could not start'; });
    child.once('close', code => { clearInterval(heartbeat); lines.close();
      accept(failure ? { reason: failure } : exitCode !== undefined && Number.isSafeInteger(exitCode) && code === exitCode ? { exitCode } : { reason: 'Process helper stopped without a verified target result; inspect logs and recovery policy' }); });
  });
  return { done, stop: () => { if (child.exitCode === null) child.kill(); }, hasTargetResult: () => Number.isSafeInteger(exitCode) };
}
