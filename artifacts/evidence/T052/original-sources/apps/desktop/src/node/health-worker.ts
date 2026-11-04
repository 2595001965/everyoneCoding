import { parentPort } from 'node:worker_threads';
import { createHealth } from '@everyonecode/engineering';
parentPort?.postMessage(createHealth('desktop', [
  { name: '本地后台', status: 'passed', detail: `Node ${process.versions.node} · ${process.platform}/${process.arch} · 独立诊断线程` },
  { name: '桌面运行时', status: 'passed', detail: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}` }
]));
