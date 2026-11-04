import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cpus, totalmem, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { analyze } from '../../packages/project-adapters/dist/react/index.js';
import { root } from '../../tooling/process.mjs';
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T044/benchmark'); await mkdir(out, { recursive: true });
const source = await mkdtemp(resolve(root, 'artifacts/runtime/T044-5000-'));
await mkdir(resolve(source, 'src')); await mkdir(resolve(source, 'node_modules')); await mkdir(resolve(source, 'dist'));
await writeFile(resolve(source, 'package.json'), JSON.stringify({ name: 'index-benchmark', dependencies: { react: '19.3.0', vite: '8.3.4' }, scripts: { dev: 'vite' } }));
for (let start = 0; start < 4999; start += 50) await Promise.all(Array.from({ length: Math.min(50, 4999 - start) }, (_, i) => writeFile(resolve(source, `src/file${start + i}.ts`), `export const value${start + i} = ${start + i};\n`)));
await writeFile(resolve(source, 'node_modules/ignored.ts'), 'not parsed'); await writeFile(resolve(source, 'dist/ignored.js'), 'not parsed');
const before = process.resourceUsage(), runs = [];
let previous;
for (const kind of ['full', 'one-file-incremental']) {
  if (previous) await writeFile(resolve(source, 'src/file2500.ts'), 'export const value2500 = 9999;\n');
  const start = performance.now(), cpu = process.cpuUsage();
  const report = await analyze(source, { previous });
  assert.equal(report.files.length, 5000); assert.ok(report.files.every(f => !f.path.startsWith('node_modules/') && !f.path.startsWith('dist/')));
  if (previous) assert.equal(report.files.filter(f => f.hash !== previous.files.find(p => p.path === f.path).hash).length, 1);
  runs.push({ kind, elapsedMs: performance.now() - start, fileCount: report.files.length, bytes: report.files.reduce((n, f) => n + f.bytes, 0), cpu: process.cpuUsage(cpu), memory: process.memoryUsage(), revision: report.revision });
  assert.ok(process.memoryUsage().arrayBuffers < 256 * 1048576, 'Small 5000-file workload must not retain maximum-size buffers per file'); previous = report;
}
const result = { result: 'passed', measuredAt: new Date().toISOString(), source, hardware: { cpu: cpus()[0].model, logicalCpus: cpus().length, totalMemoryBytes: totalmem(), os: release(), arch: process.arch }, runtime: process.version, scope: 'real React/TypeScript source analyzer, 4999 small TS modules + package.json; dependency/build dirs excluded', limitations: ['Two runs in one process with warm filesystem cache; not a cold disk or production workload distribution', 'Incremental input uses the existing previous-report API; current adapter rescans/reparses sources', 'No numeric indexing-time acceptance threshold was specified in the PRD; records baseline only'], runs, resourceUsageBefore: before, resourceUsageAfter: process.resourceUsage() };
await writeFile(resolve(out, 'index-benchmark.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
