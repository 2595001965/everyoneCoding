import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const sdk = process.env.EVERYONECODE_FLUTTER_SDK || resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
const dart = resolve(sdk, 'bin/cache/dart-sdk/bin/dart.exe'); const cwd = resolve(root, 'tooling/dart');
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const temporary = await mkdtemp(resolve(root, 'artifacts/runtime/dart-bridge-'));
const env = { ...process.env, TEMP: temporary, TMP: temporary, DASH__SUPPRESS_ANALYTICS: 'true', FLUTTER_SUPPRESS_ANALYTICS: 'true', PUB_CACHE: resolve(root, 'artifacts/tools/dart-pub-cache') };
for (const args of [['pub', 'get', '--enforce-lockfile'], ['analyze'], ['compile', 'exe', 'bin/bridge.dart', '-o', '.dart_tool/bridge.exe']]) { const result = await run(dart, args, { cwd, env, timeout: 180000 }); if (result.exitCode !== 0) { process.exitCode = result.exitCode; break; } }
if (!process.exitCode) { const fingerprint = createHash('sha256').update(await readFile(resolve(cwd, 'bin/bridge.dart'))).update(await readFile(resolve(cwd, 'pubspec.lock'))).digest('hex'); await writeFile(resolve(cwd, '.dart_tool/bridge-source.sha256'), fingerprint); }
