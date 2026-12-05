// 只读项目，构建存入内存；不启动浏览器，不改动被测文件。
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createApiApp } from '../apps/api/src/index.js';
import { readLocalProject } from '../apps/api/src/local-project.js';

const args = process.argv.slice(2);
const target = args.find(arg => arg !== '--paced');
const path = target ? resolve(target) : fileURLToPath(new URL('../apps/web/src/', import.meta.url));
const intervalMs = args.includes('--paced') ? 1500 : 0;
const origin = 'http://127.0.0.1:9101';
const { files } = await readLocalProject({ path }, AbortSignal.timeout(30_000));
const app = createApiApp({ dbPath: ':memory:', localProjectOrigin: () => origin, liveProject: { path, name: '基准' } });
try {
  const times: number[] = [];
  let buildId = '', cold = 0;
  for (let i = 0; i <= 12; i++) {
    if (i && intervalMs) await wait(intervalMs);
    const start = performance.now();
    const r = await app.inject({ method: 'POST', url: '/api/projects/live', headers: { host: new URL(origin).host, origin } });
    const elapsed = performance.now() - start;
    if (r.statusCode !== 200) throw new Error(r.body);
    if (!i) { buildId = r.json().buildId; cold = elapsed; }
    else { if (r.json().buildId !== buildId) throw new Error('测量期间项目已变化'); times.push(elapsed); }
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ files: files.length, bytes: files.reduce((sum, f) => sum + Buffer.byteLength(f.text), 0),
    buildId, intervalMs, coldMs: +cold.toFixed(2), polls: times.length, medianMs: +((times[5]! + times[6]!) / 2).toFixed(2), p95Ms: +times[11]!.toFixed(2) }));
} finally { await app.close(); }
