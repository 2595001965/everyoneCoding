@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE="
set "EVERYONECODING_DIR=%~dp0."
set "EVERYONECODING_EXE=%EVERYONECODING_DIR%\node_modules\electron\dist\electron.exe"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$ErrorActionPreference = 'Stop'; try { $exe = [IO.Path]::GetFullPath($env:EVERYONECODING_EXE); $session = [Diagnostics.Process]::GetCurrentProcess().SessionId; $procs = @(Get-Process -Name electron -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session -and $_.Path -eq $exe }); if (!$procs.Count) { Write-Host '[everyonecoding] Not running.'; exit 0 }; & $exe $env:EVERYONECODING_DIR --quit-everyonecoding; $deadline = [DateTime]::UtcNow.AddSeconds(15); foreach ($proc in $procs) { if (!$proc.WaitForExit([Math]::Max(0, [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds))) { throw 'Timed out waiting for everyonecoding to quit.' } }; Write-Host '[everyonecoding] Closed.' } catch { [Console]::Error.WriteLine('[everyonecoding] ' + $_.Exception.Message); exit 1 }"
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
