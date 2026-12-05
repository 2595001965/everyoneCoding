import { app, BrowserWindow, Menu } from 'electron';
import { startAtlasFromEnvironment } from './atlas.js';
import { createDesktopController } from './desktop-control.js';
import type { DesktopStatus } from './desktop-control.js';

let status: DesktopStatus = { state: 'starting' };
let window: BrowserWindow | undefined;
let controller: ReturnType<typeof createDesktopController> | undefined;
let startup: ReturnType<typeof startAtlasFromEnvironment> | undefined;
let shutdown: Promise<void> | undefined;
let exitCode = 0;

function activate(): void {
  if (status.state !== 'running' || !window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function stop(): Promise<void> {
  if (shutdown) return shutdown;
  status = { state: 'stopping' };
  shutdown = (async () => {
    const atlas = await startup?.catch(() => undefined);
    await atlas?.close();
  })();
  window?.destroy();
  void shutdown.catch(error => {
    exitCode = 1;
    console.error('关闭本地服务失败', error);
  }).finally(async () => {
    try {
      const closeController = await controller?.catch(() => undefined);
      await closeController?.();
    } catch (error) {
      exitCode = 1;
      console.error('关闭桌面控制管道失败', error);
    } finally {
      app.exit(exitCode);
    }
  });
  return shutdown;
}

async function run(): Promise<void> {
  app.on('second-instance', activate);
  app.on('window-all-closed', () => void stop());
  app.on('before-quit', event => {
    event.preventDefault();
    void stop();
  });
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());

  if (process.platform === 'win32') {
    controller = createDesktopController({ getStatus: () => status, activate, stop });
    await controller;
  }
  if (shutdown) return;

  startup = startAtlasFromEnvironment();
  const [{ webOrigin, apiOrigin, ordersOrigin }] = await Promise.all([startup, app.whenReady()]);
  if (shutdown) return;

  Menu.setApplicationMenu(null);
  const desktopWindow = new BrowserWindow({
    title: '源码运行图谱',
    width: 1440,
    height: 960,
    minWidth: 800,
    minHeight: 600,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  window = desktopWindow;
  desktopWindow.once('closed', () => { window = undefined; });
  desktopWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  desktopWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== webOrigin) event.preventDefault();
  });
  desktopWindow.webContents.on('will-redirect', (event, url) => {
    if (new URL(url).origin !== webOrigin) event.preventDefault();
  });

  await desktopWindow.loadURL(webOrigin);
  if (shutdown) return;
  desktopWindow.show();
  status = { state: 'running', webOrigin, apiOrigin, ordersOrigin };
  console.log(`桌面窗口 ${webOrigin}，查询 API ${apiOrigin}，订单示例 ${ordersOrigin}`);
}

if (!app.requestSingleInstanceLock()) {
  app.exit();
} else {
  void run().catch(error => {
    if (shutdown) return;
    exitCode = 1;
    console.error('启动桌面应用失败', error);
    void stop();
  });
}
