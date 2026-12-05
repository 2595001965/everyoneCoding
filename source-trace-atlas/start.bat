@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "node_modules\tsx\package.json" (
    node -e "console.error('\u8bf7\u5148\u8fd0\u884c npm ci \u5b89\u88c5\u4f9d\u8d56\u3002')"
    popd
    exit /b 1
)
if not exist "node_modules\electron\package.json" (
    node -e "console.error('\u8bf7\u5148\u8fd0\u884c npm ci \u5b89\u88c5 Electron\u3002')"
    popd
    exit /b 1
)
node --import tsx scripts\windows.ts start %*
set "result=%errorlevel%"
popd
exit /b %result%
