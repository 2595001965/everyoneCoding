import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureDesktopRuntime } from './desktop-runtime.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
configureDesktopRuntime(root);
export function pnpmCommand() {
  const entry = process.env.npm_execpath;
  if (entry && /\.(?:c?js|mjs)$/.test(entry) && existsSync(entry)) return [process.execPath, entry];
  if (entry && entry.endsWith('.exe') && existsSync(entry)) return [entry];
  for (const folder of (process.env.PATH || '').split(delimiter)) {
    const executable = resolve(folder, process.platform === 'win32' ? 'pnpm.exe' : 'pnpm');
    if (existsSync(executable)) return [executable];
    // npm's Windows shim has a corresponding JS entry; avoid invoking cmd.exe.
    const script = resolve(folder, 'node_modules/pnpm/bin/pnpm.cjs');
    if (existsSync(script)) return [process.execPath, script];
  }
  throw new Error('pnpm 12.6.0 is unavailable; install the pinned package manager');
}

export function start(command, args, options = {}) {
  return spawn(command, args, { cwd: root, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options });
}
export async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    await new Promise(accept => {
      const task = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      task.once('error', accept); task.once('close', accept);
    });
  } else child.kill('SIGTERM');
}
export function run(command, args, { timeout = 180000, cwd = root, env = process.env, echo = true, onOutput } = {}) {
  return new Promise(accept => {
    const child = start(command, args, { cwd, env });
    let output = ''; let timedOut = false; let finished = false; let drain;
    const timer = setTimeout(() => { timedOut = true; void stop(child); }, timeout);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; if (echo) process.stdout.write(chunk); onOutput?.(output); });
    child.once('error', error => { output += error.code || 'Process spawn error'; });
    const finish = (code, signal, lingeringPipes = false) => {
      if (finished) return; finished = true; clearTimeout(timer); clearTimeout(drain);
      if (lingeringPipes) { child.stdout.destroy(); child.stderr.destroy(); }
      accept({ command: [command, ...args], exitCode: timedOut ? 124 : code ?? 1, signal, output, ...(lingeringPipes ? { lingeringPipes: true } : {}) });
    };
    // On Windows a descendant can inherit a pipe after the verified root has
    // exited. Retain its actual OS exit code after a bounded output drain.
    child.once('exit', (code, signal) => { drain = setTimeout(() => finish(code, signal, true), 1000); });
    child.once('close', (code, signal) => finish(code, signal));
  });
}
export function nativeProbe(command, args) {
  // SDK detection and version inspection only. Never interpolate user data into a shell.
  return spawnSync(command, args, { encoding: 'utf8', timeout: 10000, windowsHide: true, shell: false });
}
