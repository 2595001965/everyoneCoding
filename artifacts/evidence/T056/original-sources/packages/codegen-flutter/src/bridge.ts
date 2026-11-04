import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { access, realpath, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fail } from '@everyonecode/contracts';
import { CodegenUnavailable } from '@everyonecode/codegen-core';
const execute = promisify(execFile);
const sdkCache = new Map<string, Promise<{ root: string; dart: string }>>();
const bridgeCache = new Map<string, Record<string, unknown>>();
export const bridgeRoot = fileURLToPath(new URL('../../../tooling/dart', import.meta.url));
export async function sdk() {
  let root = process.env.EVERYONECODE_FLUTTER_SDK;
  if (!root) for (const folder of (process.env.PATH ?? '').split(delimiter)) { try { await access(resolve(folder, 'flutter.bat')); root = resolve(folder, '..'); break; } catch { /* SDK absent */ } }
  if (!root) throw new CodegenUnavailable('Flutter SDK 未找到；安装固定 Flutter 3.47.7 / Dart 3.13.5，设置 EVERYONECODE_FLUTTER_SDK 或 PATH 后重启客户端');
  const sdkRoot = await realpath(root!);
  if (!sdkCache.has(sdkRoot)) sdkCache.set(sdkRoot, (async () => {
    const dart = resolve(sdkRoot, 'bin/cache/dart-sdk/bin/dart.exe');
    const result = await execute(dart, ['--version'], { timeout: 5000, windowsHide: true, maxBuffer: 32768 });
    if (!/Dart SDK version: 3\.13\.5\b/.test(result.stdout + result.stderr)) fail('CONFLICT', '$.sdk', 'Dart SDK 与固定基线 3.13.5 不符，请核对 SDK');
    const version = await import('node:fs/promises').then(fs => fs.readFile(resolve(sdkRoot, 'bin/cache/flutter.version.json'), 'utf8'));
    const metadata = JSON.parse(version);
    if (metadata.frameworkVersion !== '3.47.7' || metadata.frameworkRevision !== 'abaf9c523780a608bd46686fd5e53740a07077f8') fail('CONFLICT', '$.sdk', 'Flutter 版本/提交与固定基线 3.47.7 不符');
    return { root: sdkRoot, dart };
  })());
  try { return await sdkCache.get(sdkRoot)!; } catch (error) { sdkCache.delete(sdkRoot); throw error; }
}
export async function bridge(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { dart } = await sdk();
  const cacheKey = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const cached = bridgeCache.get(cacheKey); if (cached) return cached;
  await access(resolve(bridgeRoot, '.dart_tool/package_config.json')).catch(() => { throw new CodegenUnavailable('Dart 分析桥依赖未安装；在 tooling/dart 执行固定锁 dart pub get --enforce-lockfile'); });
  const executable = resolve(bridgeRoot, '.dart_tool/bridge.exe'); let compiled = false;
  try { await access(executable); const sourceHash = createHash('sha256').update(await readFile(resolve(bridgeRoot, 'bin/bridge.dart'))).update(await readFile(resolve(bridgeRoot, 'pubspec.lock'))).digest('hex'); compiled = (await readFile(resolve(bridgeRoot, '.dart_tool/bridge-source.sha256'), 'utf8')).trim() === sourceHash; } catch { /* use the actual current source with native Dart */ }
  const value = await new Promise<Record<string, unknown>>((accept, reject) => {
    const child = spawn(compiled ? executable : dart, compiled ? [] : ['--packages=' + resolve(bridgeRoot, '.dart_tool/package_config.json'), resolve(bridgeRoot, 'bin/bridge.dart')], { cwd: bridgeRoot, windowsHide: true, shell: false, env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA, APPDATA: process.env.APPDATA, USERPROFILE: process.env.USERPROFILE, PATH: resolve(dart, '..') } });
    let stdout = ''; let stderr = ''; const timer = setTimeout(() => child.kill(), 15000);
    child.stdout.on('data', data => { stdout += data; if (stdout.length > 4000000) child.kill(); }); child.stderr.on('data', data => { stderr += data; if (stderr.length > 16000) child.kill(); });
    child.once('error', reject); child.once('close', code => { clearTimeout(timer); try { const result = JSON.parse(stdout); if (result.schemaVersion !== 1 || !result.ok || code !== 0) throw new Error(result.error ?? stderr ?? 'Dart bridge failed'); accept(result.value); } catch (error) { reject(error); } });
    child.stdin.end(JSON.stringify({ schemaVersion: 1, ...input }));
  });
  bridgeCache.set(cacheKey, value); if (bridgeCache.size > 2000) bridgeCache.delete(bridgeCache.keys().next().value!);
  return value;
}
export async function format(content: string) { return (await bridge({ action: 'format', content })).content as string; }
export async function locate(content: string, _path: string, id: string) { const result = await bridge({ action: 'locate', content, id }); if (!Number.isSafeInteger(result.line) || Number(result.line) < 1) throw new Error('Invalid Dart source location'); return { line: result.line as number }; }
