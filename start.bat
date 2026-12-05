@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1

if not exist "node_modules\electron\dist\electron.exe" (
  echo [everyonecoding] Installing everyonecoding dependencies...
  set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
  call npm ci --registry=https://registry.npmmirror.com
  if errorlevel 1 goto install_failed
  if not exist "node_modules\electron\dist\electron.exe" goto install_failed
)

set "ELECTRON_RUN_AS_NODE="
start "" "%~dp0node_modules\electron\dist\electron.exe" . %*
set "result=%errorlevel%"
popd
exit /b %result%

:install_failed
>&2 echo [everyonecoding] Could not install Electron. Check the network and try again.
popd
exit /b 1
