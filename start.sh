#!/bin/bash
# 启动 everyonecoding（macOS / Linux）。
# 首次运行前会自动安装依赖。

set -e
cd "$(dirname "$0")"

if [ ! -x "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" ] && \
   [ ! -x "node_modules/electron/dist/electron" ]; then
  echo "[everyonecoding] 首次运行，正在安装依赖..."
  npm install
fi

# ELECTRON_RUN_AS_NODE 会让 Electron 以纯 Node 模式启动，界面起不来，必须移除
unset ELECTRON_RUN_AS_NODE

if [ -x "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" ]; then
  exec "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" .
else
  exec "node_modules/electron/dist/electron" .
fi
