import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { controlDesktop, desktopControlVersion } from './desktop-control.js';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const local = join(root, '.local');
const logPath = join(local, 'windows-desktop.log');

async function startElectron() {
  const executable = createRequire(import.meta.url)('electron') as string;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  await mkdir(local, { recursive: true });
  const log = await open(logPath, 'a');
  try {
    const worker = spawn(executable, [root, ...process.argv.slice(3)], {
      cwd: root,
      detached: true,
      windowsHide: true,
      env,
      stdio: ['ignore', log.fd, log.fd],
    });
    await once(worker, 'spawn');
    worker.unref();
    return worker;
  } finally {
    await log.close();
  }
}

async function replaceLegacyService() {
  console.log('正在关闭旧版后台服务…');
  const stopped = await controlDesktop('stop', { legacyOnly: true });
  if (stopped?.version === desktopControlVersion) return stopped;
  if (stopped && stopped.state !== 'stopped') throw new Error('无法关闭旧版后台服务，请查看 .local/windows-dev.log');

  const deadline = Date.now() + 5_000;
  do {
    const status = await controlDesktop();
    if (!status || status.version === desktopControlVersion) return status;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error('旧版后台服务尚未退出，请查看 .local/windows-dev.log');
}

async function start() {
  let status = await controlDesktop();
  if (status && status.version !== desktopControlVersion) status = await replaceLegacyService();
  const worker = status ? undefined : await startElectron();

  const deadline = Date.now() + 45_000;
  let workerExitedAt: number | undefined;
  while (Date.now() < deadline) {
    if (status?.state === 'running') {
      status = await controlDesktop('activate');
      if (status?.state === 'running') {
        console.log('源码运行图谱桌面窗口已打开');
        console.log(`查询 API ${status.apiOrigin}，订单示例 ${status.ordersOrigin}`);
        return;
      }
    }
    if (status?.state === 'error') throw new Error(`${status.message}，请查看 ${logPath}`);
    if (status?.state === 'stopping' || status?.state === 'stopped') throw new Error('桌面应用正在关闭，请稍后重新启动');
    if (worker && (worker.exitCode !== null || worker.signalCode !== null)) {
      // 同时运行两次启动脚本时，先退出的进程可能是在让位给另一个实例。
      workerExitedAt ??= Date.now();
      if (!status && Date.now() - workerExitedAt >= 2_000) break;
    }
    await delay(200);
    status = await controlDesktop();
  }
  throw new Error(`桌面应用在等待时间内未就绪，请查看 ${logPath}`);
}

try {
  switch (process.argv[2]) {
    case 'start':
      await start();
      break;
    case 'stop': {
      const status = await controlDesktop('stop');
      if (status?.state === 'error') throw new Error(`${status.message}，请查看 ${status.version === desktopControlVersion ? logPath : join(local, 'windows-dev.log')}`);
      if (status && status.state !== 'stopped') throw new Error('桌面应用尚未关闭');
      console.log(status ? '源码运行图谱及本地服务已关闭' : '本目录的源码运行图谱未运行');
      break;
    }
    default:
      throw new Error('请使用项目根目录的 start.bat 或 stop.bat');
  }
} catch (error) {
  console.error(`批处理操作失败，${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
