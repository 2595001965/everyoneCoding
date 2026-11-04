import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { root, start, stop } from './process.mjs';
import { loadScope, readReceipts } from './release/scope.mjs';
import { runCheck } from './release/run-check.mjs';

if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));
const target = process.argv[2];
if (!['desktop', 'platform'].includes(target)) { console.error('Expected desktop or platform'); process.exit(2); }
// Local development can reuse the verified task SDK without changing global PATH.
const taskSdk = resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
if (target === 'desktop' && !process.env.EVERYONECODE_FLUTTER_SDK && existsSync(resolve(taskSdk, 'bin/cache/flutter.version.json'))) process.env.EVERYONECODE_FLUTTER_SDK = taskSdk;
const scope = await loadScope();
let built = (await readReceipts(scope))['engineering.build'];
if (built?.result !== 'passed') {
  console.log('Preparing current source build; progress and logs are saved in artifacts/evidence/windows-web-android-v1.');
  built = await runCheck(scope, scope.checks.find(c => c.id === 'engineering.build'));
}
if (built.result !== 'passed') process.exit(built.exitCode || 1);
const require = createRequire(import.meta.url);
const children = [];
let stopping = false;
async function shutdown(code) {
  if (stopping) return; stopping = true;
  await Promise.all(children.map(stop)); process.exit(code);
}
function launch(command, args, cwd) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = start(command, args, { cwd, env }); children.push(child);
  child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
  child.once('error', () => { console.error('Development process could not start. Check dependencies and rebuild.'); void shutdown(1); });
  child.once('exit', code => { if (target === 'desktop' && !stopping && (code >>> 0) === 0x80000003) console.error('Electron returned 0x80000003. Run pnpm setup:desktop-runtime to prepare the same pinned runtime in the local application cache, then retry pnpm dev:desktop.'); if (!stopping) void shutdown(code ?? 1); });
}
if (target === 'desktop') {
  try { launch(require('electron'), ['apps/desktop'], root); }
  catch { console.error('Electron unavailable. Run pnpm install and, if needed, its official install.js with NODE_USE_ENV_PROXY=1.'); process.exit(1); }
} else {
  launch(process.execPath, ['apps/platform-api/dist/main.js'], root);
  launch(process.execPath, [resolve(require.resolve('vite/package.json'), '../bin/vite.js')], resolve(root, 'apps/portal'));
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void shutdown(0); });
