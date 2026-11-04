import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { run, stop } from '../../../../tooling/process.mjs';

// Packaged executables start their own main module before Playwright's Electron
// wrapper attaches. Observe the actual native process and attach to its existing
// renderer instead of waiting for a wrapper-only "window" event. The inspector
// remains an explicit automation boundary; update-handoff.mjs proves the separate
// real native update without a main debugger or dialog/dispatch replacements.
export async function launchInstalledClient({ executablePath, env, cwd, evidence, label }) {
  const child = spawn(executablePath, ['--inspect=0', '--remote-debugging-port=0'], { env, cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', exited = false, exitCode, inspector, browser;
  const exit = new Promise(accept => child.once('exit', (code, signal) => { exited = true; exitCode = code; accept({ code, signal }); }));
  child.stdout.on('data', chunk => { output += String(chunk); }); child.stderr.on('data', chunk => { output += String(chunk); });
  const spawned = new Promise((accept, reject) => { child.once('spawn', accept); child.once('error', reject); });
  const pending = new Map(); let nextId = 0;
  child.once('exit', () => { for (const operation of pending.values()) operation.reject(Error('Installed process exited during inspector operation')); pending.clear(); });
  const file = name => resolve(evidence, `${label}-${name}`);
  async function until(work, name, timeout = 30000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (exited) throw Error(`Installed process exited before ${name}: ${exitCode}`);
      const result = await work(); if (result) return result;
      await new Promise(accept => setTimeout(accept, 100));
    }
    throw Error(`Installed process timed out waiting for ${name}`);
  }
  function send(method, params) {
    return new Promise((accept, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(`Inspector timed out: ${method}`)); }, 30000);
      pending.set(id, { accept: value => { clearTimeout(timer); accept(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      inspector.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(fn, value) {
    const expression = `(${fn.toString()})(require('electron'), ${value === undefined ? 'undefined' : JSON.stringify(value)})`;
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  }
  async function disconnectInspector() {
    if (!inspector || inspector.readyState === WebSocket.CLOSED) return;
    await new Promise(accept => { const timer = setTimeout(accept, 3000); inspector.addEventListener('close', () => { clearTimeout(timer); accept(); }, { once: true }); inspector.close(); });
  }
  async function close() {
    const ownedWindow = !exited && inspector?.readyState === WebSocket.OPEN ? await evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'everyonecode://app/index.html');
      return window ? { pid: process.pid, handle: window.getNativeWindowHandle().readBigUInt64LE().toString() } : undefined;
    }).catch(() => undefined) : undefined;
    const readyFile = file(`close-handle-${Date.now()}.ready`);
    const powershell = resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const watchScript = '$ErrorActionPreference="Stop"; $target=Get-Process -Id ([int]::Parse($env:EC_ACCEPT_PID)); $path=$target.Path; if($path -ne $env:EC_ACCEPT_EXE){throw "Native process image changed"}; [void]$target.Handle; [IO.File]::WriteAllText($env:EC_ACCEPT_READY,"opened-exact-native-process-handle"); if(-not $target.WaitForExit(30000)){throw "Native process exit timed out"}; $code=$target.ExitCode; if($null -eq $code -or $code -ne 0){throw "Native process did not exit successfully"}; [pscustomobject]@{pid=[int]$env:EC_ACCEPT_PID;path=$path;exitCode=$code;waitForExit=$true}|ConvertTo-Json -Compress';
    const nativeWait = ownedWindow ? run(powershell, ['-NoProfile', '-NonInteractive', '-Command', watchScript], { env: { ...env, EC_ACCEPT_PID: String(child.pid), EC_ACCEPT_EXE: executablePath, EC_ACCEPT_READY: readyFile }, echo: false, timeout: 45000 }) : undefined;
    if (nativeWait) await until(async () => { try { await access(readyFile); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }, 'opened native exit handle', 15000);
    // The packaged Node inspector can retain an exit wait after a client merely
    // disconnects. Stop this test-created inspector server before the actual
    // native close; no app lifecycle handler or exit result is replaced.
    if (!exited && inspector?.readyState === WebSocket.OPEN) await evaluate(() => { setTimeout(() => require('node:inspector').close(), 0); });
    await disconnectInspector(); await browser?.close().catch(() => {});
    if (!exited && ownedWindow) {
      assert.equal(ownedWindow.pid, child.pid);
      const script = '$signature=\'[System.Runtime.InteropServices.DllImport("user32.dll",SetLastError=true)] public static extern uint GetWindowThreadProcessId(System.IntPtr hWnd,out uint processId); [System.Runtime.InteropServices.DllImport("user32.dll",SetLastError=true)] public static extern bool PostMessage(System.IntPtr hWnd,uint msg,System.IntPtr wParam,System.IntPtr lParam);\'; Add-Type -MemberDefinition $signature -Name OwnedClientWindow -Namespace EveryoneCodeAcceptance; $handle=[IntPtr]::new([Int64]::Parse($env:EC_ACCEPT_WINDOW)); $owner=[uint32]0; [void][EveryoneCodeAcceptance.OwnedClientWindow]::GetWindowThreadProcessId($handle,[ref]$owner); if($owner -ne [uint32]::Parse($env:EC_ACCEPT_PID)){throw "Native window ownership changed"}; if(-not [EveryoneCodeAcceptance.OwnedClientWindow]::PostMessage($handle,0x0010,[IntPtr]::Zero,[IntPtr]::Zero)){throw "Native close message failed"}; Write-Output "owned-native-window-close-posted"';
      const nativeClose = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...env, EC_ACCEPT_PID: String(child.pid), EC_ACCEPT_WINDOW: ownedWindow.handle }, echo: false, timeout: 15000 });
      await writeFile(file('native-close.json'), JSON.stringify({ command: nativeClose.command, exitCode: nativeClose.exitCode, output: nativeClose.output, pid: child.pid, mainInspectorDisconnected: true, rendererCDPDisconnected: true }, null, 2));
      assert.equal(nativeClose.exitCode, 0);
    }
    let result;
    if (nativeWait) {
      const observed = await nativeWait;
      await writeFile(file('native-exit.json'), JSON.stringify(observed, null, 2));
      assert.equal(observed.exitCode, 0, 'The opened native process handle must report a successful exit');
      const actual = JSON.parse(observed.output.trim()); assert.equal(actual.exitCode, 0); assert.equal(actual.waitForExit, true);
      result = { code: actual.exitCode };
      // Windows may delay the Node child notification after the native process
      // handle has signalled. Release only these test-owned observer handles.
      child.stdout.destroy(); child.stderr.destroy(); child.unref();
    } else {
      let exitTimer;
      result = await Promise.race([exit, new Promise(accept => { exitTimer = setTimeout(() => accept(undefined), 30000); })]); clearTimeout(exitTimer);
    }
    await writeFile(file('native-output.log'), output);
    if (!result) { await stop(child); throw Error('Installed native process did not exit; test-owned process stopped and evidence preserved'); }
    assert.equal(result.code, 0, 'Installed client must close normally');
  }
  try {
    await spawned;
    const nodeEndpoint = await until(() => output.match(/^Debugger listening on (ws:\/\/[^\r\n]+)$/m)?.[1], 'main inspector');
    const rendererEndpoint = await until(() => output.match(/^DevTools listening on (ws:\/\/[^\r\n]+)$/m)?.[1], 'renderer CDP');
    assert.equal(new URL(nodeEndpoint).hostname, '127.0.0.1'); assert.equal(new URL(rendererEndpoint).hostname, '127.0.0.1');
    inspector = new WebSocket(nodeEndpoint);
    inspector.addEventListener('message', event => {
      const response = JSON.parse(String(event.data)); if (!response.id) return;
      const operation = pending.get(response.id); if (!operation) return; pending.delete(response.id);
      if (response.error) operation.reject(Error(response.error.message)); else operation.accept(response.result);
    });
    await new Promise((accept, reject) => { inspector.addEventListener('open', accept, { once: true }); inspector.addEventListener('error', reject, { once: true }); });
    await send('Runtime.enable', {});
    await until(() => evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.webContents.getURL() === 'everyonecode://app/index.html' && !window.webContents.isLoading())), 'native application window readiness');
    browser = await chromium.connectOverCDP(rendererEndpoint, { timeout: 30000 });
    const page = await until(() => browser.contexts().flatMap(context => context.pages()).find(page => page.url() === 'everyonecode://app/index.html'), 'existing installed renderer');
    const observed = await evaluate(({ app, BrowserWindow }) => ({ appPath: app.getAppPath(), executable: process.execPath, windows: BrowserWindow.getAllWindows().map(window => ({ id: window.id, url: window.webContents.getURL(), preferences: window.webContents.getLastWebPreferences() })), metrics: app.getAppMetrics() }));
    assert.equal(observed.executable.toLowerCase(), executablePath.toLowerCase());
    const main = observed.windows.filter(window => window.url === 'everyonecode://app/index.html'); assert.equal(main.length, 1);
    assert.equal(main[0].preferences.sandbox, true); assert.equal(main[0].preferences.nodeIntegration, false); assert.equal(main[0].preferences.contextIsolation, true);
    await writeFile(file('native-launch.json'), JSON.stringify({ pid: child.pid, executablePath, cwd, mainDebugger: true, rendererCDP: true, relocated: false, observed }, null, 2));
    return { page, evaluate, close, process: () => child };
  } catch (error) {
    const observed = inspector?.readyState === WebSocket.OPEN ? await evaluate(({ app, BrowserWindow }) => ({ appPath: app.getAppPath(), windows: BrowserWindow.getAllWindows().map(window => ({ id: window.id, url: window.webContents.getURL(), loading: window.webContents.isLoading() })) })).catch(e => ({ error: String(e) })) : undefined;
    const targets = browser ? await browser.newBrowserCDPSession().then(cdp => cdp.send('Target.getTargets')).catch(e => ({ error: String(e) })) : undefined;
    await writeFile(file('launch-failure.json'), JSON.stringify({ error: String(error), executablePath, pid: child.pid, exitCode, observed, targets, output }, null, 2));
    await disconnectInspector(); await browser?.close().catch(() => {}); if (!exited) await stop(child); throw error;
  }
}
