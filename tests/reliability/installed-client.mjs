import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { chromium } from 'playwright';
import { run } from '../../tooling/process.mjs';

export async function resumeInstalledClient(options) {
  const {executablePath,env,cwd,evidence,label}=options;
  const ps=resolve(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const probe=await run(ps,['-NoProfile','-NonInteractive','-Command','$rows=@(Get-CimInstance Win32_Process -Filter "Name=\'EveryoneCode.exe\'"|Where-Object {$_.ExecutablePath -eq $env:EC_RESUME_EXE -and $_.CommandLine -notlike "*--type=*"}|Select-Object ProcessId,ExecutablePath,CommandLine);ConvertTo-Json -InputObject $rows -Compress'],{cwd,env:{...env,EC_RESUME_EXE:executablePath},echo:false});
  assert.equal(probe.exitCode,0);const candidates=JSON.parse(probe.output.trim());
  if(!candidates.length)return launchInstalledClient(options);
  assert.equal(candidates.length,1,'Resume only one exact existing test process');const processInfo=candidates[0];
  assert.equal(/--inspect|--no-sandbox/.test(processInfo.CommandLine),false);
  const [port,suffix]=String(await readFile(resolve(env.EVERYONECODE_USER_DATA,'DevToolsActivePort'))).trim().split(/\r?\n/);
  const browser=await chromium.connectOverCDP(`ws://127.0.0.1:${Number(port)}${suffix}`,{timeout:30000});
  const pages=browser.contexts().flatMap(context=>context.pages()).filter(page=>page.url()==='everyonecode://app/index.html');assert.equal(pages.length,1);
  const page=pages[0];await page.getByRole('status').filter({hasText:'工作台已读取'}).waitFor();
  const status=await page.evaluate(()=>window.everyonecode.release({action:'status'}));assert.equal(status.packaged,true);
  await writeFile(resolve(evidence,label+'-resumed-process.json'),JSON.stringify({pid:processInfo.ProcessId,processInfo,status,mainDebugger:false,existingProcessReused:true},null,2));
  let closing;function close(){return closing??=(async()=>{
    const wait=run(ps,['-NoProfile','-NonInteractive','-Command','$ErrorActionPreference="Stop";$p=Get-Process -Id ([int]$env:EC_RESUME_PID);if($p.Path -ne $env:EC_RESUME_EXE){throw "Native image changed"};[void]$p.Handle;[IO.File]::WriteAllText($env:EC_RESUME_READY,"opened");if(-not $p.WaitForExit(600000)){throw "Normal close timed out"};[pscustomobject]@{pid=[int]$env:EC_RESUME_PID;exitCode=$p.ExitCode;image=$env:EC_RESUME_EXE}|ConvertTo-Json -Compress'],{cwd,env:{...env,EC_RESUME_PID:String(processInfo.ProcessId),EC_RESUME_EXE:executablePath,EC_RESUME_READY:resolve(evidence,label+'-exit-handle.ready')},echo:false,timeout:620000});
    const deadline=Date.now()+15000;while(Date.now()<deadline){try{await readFile(resolve(evidence,label+'-exit-handle.ready'));break;}catch(error){if(error.code!=='ENOENT')throw error;}await new Promise(accept=>setTimeout(accept,100));}
    await browser.close();console.log('NATIVE_CLOSE_READY '+JSON.stringify({pid:processInfo.ProcessId,executablePath,userData:env.EVERYONECODE_USER_DATA,label}));
    const result=await wait;await writeFile(resolve(evidence,label+'-native-exit.json'),JSON.stringify(result,null,2));assert.equal(result.exitCode,0);assert.equal(JSON.parse(result.output.trim()).exitCode,0);
  })();}
  return {page,close,process:()=>({pid:processInfo.ProcessId}),observed:processInfo};
}

// This driver starts the installed binary at its actual installation path.
// Only the renderer CDP is attached. No Node inspector, preload injection,
// main-process evaluator, dialog override, or lifecycle replacement is used.
// Native file dialogs and Close are operated in the real Windows UI.
export async function launchInstalledClient({ executablePath, env, cwd, evidence, label }) {
  const nativeEnv = { ...env }; delete nativeEnv.EVERYONECODE_AUTOMATED; delete nativeEnv.ELECTRON_RUN_AS_NODE;
  const nativeLog = resolve(nativeEnv.EVERYONECODE_USER_DATA, 'release', `${label}-${Date.now()}-native.log`);await mkdir(dirname(nativeLog),{recursive:true});
  const logHandle=await open(nativeLog,'wx');const started=Date.now();
  const child = spawn(executablePath, ['--remote-debugging-port=0'], { env: nativeEnv, cwd, shell: false, windowsHide: false, stdio: ['ignore', logHandle.fd, logHandle.fd] });
  const spawned=new Promise((accept,reject)=>{child.once('spawn',accept);child.once('error',reject);});
  let output = '', exited = false, exitCode, browser;
  const exit = new Promise(accept => child.once('exit', code => { exited = true; exitCode = code; accept(code); }));
  const file = name => resolve(evidence, `${label}-${name}`);
  async function until(work, name, timeout = 30000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (exited) throw Error(`Installed client exited before ${name}: ${exitCode}`);
      const result = await work(); if (result) return result;
      await new Promise(accept => setTimeout(accept, 100));
    }
    throw Error(`Installed client timed out waiting for ${name}`);
  }
  let closing;
  function close() {
    return closing ??= (async () => {
      await browser?.close();
      if (!exited) console.log('NATIVE_CLOSE_READY ' + JSON.stringify({ pid: child.pid, executablePath, userData: nativeEnv.EVERYONECODE_USER_DATA, label }));
      let timer;
      const code = await Promise.race([exit, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Close the exact installed test client normally; native process is still running')), 600000); })]).finally(() => clearTimeout(timer));
      output=await readFile(nativeLog,'utf8');await writeFile(file('native-output.log'), output);
      await writeFile(file('native-exit.json'), JSON.stringify({ pid: child.pid, executablePath, exitCode: code, mainDebugger: false, rendererDisconnectedBeforeClose: true, processKilled: false }, null, 2));
      assert.equal(code, 0, 'Installed client must exit normally');
    })();
  }
  try {
    await Promise.all([spawned,logHandle.close()]);
    const endpoint = await until(async () => {output=await readFile(nativeLog,'utf8');return output.includes('EveryoneCode desktop ready') && output.match(/^DevTools listening on (ws:\/\/[^\r\n]+)$/m)?.[1];}, 'native readiness and renderer CDP',120000);
    assert.equal(new URL(endpoint).hostname, '127.0.0.1');
    browser = await chromium.connectOverCDP(endpoint, { timeout: 30000 });
    const page = await until(() => browser.contexts().flatMap(context => context.pages()).find(page => page.url() === 'everyonecode://app/index.html'), 'existing installed renderer');
    await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
    assert.deepEqual(await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, bridge: typeof window.everyonecode })), { require: 'undefined', process: 'undefined', bridge: 'object' });
    const script = '$ErrorActionPreference="Stop"; $main=Get-CimInstance Win32_Process -Filter ("ProcessId="+$env:EC_ACCEPT_PID); if($main.ExecutablePath -ne $env:EC_ACCEPT_EXE){throw "Native image path mismatch"}; $children=@(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$env:EC_ACCEPT_PID) | Where-Object {$_.CommandLine -like "*--type=renderer*"}); [pscustomobject]@{main=$main|Select-Object ProcessId,ExecutablePath,CommandLine;renderers=@($children|Select-Object ProcessId,ExecutablePath,CommandLine)}|ConvertTo-Json -Depth 4 -Compress';
    const probe = await run(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { cwd, env: { ...nativeEnv, EC_ACCEPT_PID: String(child.pid), EC_ACCEPT_EXE: executablePath }, echo: false, timeout: 30000 });
    assert.equal(probe.exitCode, 0); const observed = JSON.parse(probe.output.trim());
    assert.equal(observed.main.ExecutablePath.toLowerCase(), executablePath.toLowerCase());
    assert.equal(/--inspect|--no-sandbox/.test(observed.main.CommandLine), false);
    assert.equal(observed.renderers.length, 1);
    const renderer = observed.renderers[0]; assert.equal(renderer.ExecutablePath.toLowerCase(), executablePath.toLowerCase());
    assert.match(renderer.CommandLine, /--enable-sandbox(?:\s|$)/); assert.equal(/--no-sandbox|--disable-web-security/.test(renderer.CommandLine), false);
    assert.ok(renderer.CommandLine.toLowerCase().includes(resolve(dirname(executablePath), 'resources/app').toLowerCase()), 'Renderer must load this installed application');
    const status = await page.evaluate(() => window.everyonecode.release({ action: 'status' })); assert.equal(status.packaged, true);
    await writeFile(file('native-launch.json'), JSON.stringify({ pid: child.pid, executablePath, cwd, startupMs:Date.now()-started,nativeLog,mainDebugger: false, rendererCDP: true, relocated: false, dialogOverrides: false, nodeIntegrationAvailable: false, observed, status }, null, 2));
    return { page, close, process: () => child, observed };
  } catch (error) {
    await logHandle.close().catch(()=>{});
    output=await readFile(nativeLog,'utf8');await writeFile(file('launch-failure.json'), JSON.stringify({ error: String(error), executablePath, pid: child.pid, exitCode, nativeLog,output }, null, 2));
    await browser?.close().catch(() => {}); child.unref(); throw error;
  }
}
