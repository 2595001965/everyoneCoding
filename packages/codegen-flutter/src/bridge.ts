import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, delimiter, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { access, realpath, readFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fail, array, object, literal, text, integer, timestampSchema } from '@everyonecode/contracts';
import { CodegenUnavailable } from '@everyonecode/codegen-core';
const execute = promisify(execFile);
const sdkCache = new Map<string, Promise<{ root: string; dart: string }>>();
const bridgeCache = new Map<string, Record<string, unknown>>();
export const bridgeRoot = fileURLToPath(new URL('../../../tooling/dart', import.meta.url));
export const bridgeSourceFiles = ['bin/bridge.dart', 'pubspec.yaml', 'pubspec.lock'] as const;
const digest = text(64, 64, /^[a-f0-9]{64}$/);
export const nativeBridgeManifestSchema = object({ format: literal('everyonecode.dart-native-bridge'), schemaVersion: literal(1), platform: literal('win32-x64'), builtAt: timestampSchema,
  compiler: object({ dart: literal('3.13.5'), flutter: literal('3.47.7'), flutterRevision: literal('abaf9c523780a608bd46686fd5e53740a07077f8') }),
  sources: array(object({ path: text(1, 100), sha256: digest }), 3), sourceHash: digest, executable: object({ path: literal('bridge.exe'), sha256: digest, bytes: integer(1) }) });
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
export async function verifiedNativeBridge(base = bridgeRoot, required = /(?:^|[\\/])node_modules[\\/]tooling[\\/]dart[\\/]?$/.test(base)) {
  for (const directory of required ? [resolve(base, 'native')] : [resolve(base, 'native'), resolve(base, '.dart_tool/native')]) {
    let info; try { info = await lstat(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
    try {
      if (!info.isDirectory() || info.isSymbolicLink() || !samePath(await realpath(base), resolve(base)) || !samePath(await realpath(directory), directory)) throw Error('Bridge directory is redirected');
      const manifestPath = resolve(directory, 'manifest.json'), manifestInfo = await lstat(manifestPath);
      if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || manifestInfo.size > 65536) throw Error('Bridge manifest is unavailable');
      const manifest = nativeBridgeManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
      if (JSON.stringify(manifest.sources.map(source => source.path)) !== JSON.stringify(bridgeSourceFiles) || hash(JSON.stringify(manifest.sources)) !== manifest.sourceHash) throw Error('Bridge source manifest differs');
      for (const source of manifest.sources) {
        const path = resolve(base, source.path), sourceInfo = await lstat(path);
        if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink() || !samePath(await realpath(path), path) || sourceInfo.size > 1048576 || hash(await readFile(path)) !== source.sha256) throw Error('Bridge source changed: ' + source.path);
      }
      const executable = resolve(directory, manifest.executable.path), executableInfo = await lstat(executable);
      if (!executableInfo.isFile() || executableInfo.isSymbolicLink() || !samePath(await realpath(executable), executable) || executableInfo.size !== manifest.executable.bytes || executableInfo.size > 67108864 || hash(await readFile(executable)) !== manifest.executable.sha256) throw Error('Bridge executable changed');
      return { executable, manifest, manifestPath };
    } catch { throw new CodegenUnavailable('Dart 原生分析桥的来源、锁文件或二进制校验失败；保留项目资料并重新安装匹配版本，不能回退到开发缓存。'); }
  }
  if (required) throw new CodegenUnavailable('安装包缺少经过校验的 Dart 原生分析桥；保留项目资料并重新安装匹配版本。');
  return undefined;
}
export async function sdk() {
  let root = process.env.EVERYONECODE_FLUTTER_SDK;
  if (!root) for (const folder of (process.env.PATH ?? '').split(delimiter)) { try { await access(resolve(folder, 'flutter.bat')); root = resolve(folder, '..'); break; } catch { /* SDK absent */ } }
  if (!root) throw new CodegenUnavailable('Flutter SDK 未找到；安装固定 Flutter 3.47.7 / Dart 3.13.5，设置 EVERYONECODE_FLUTTER_SDK 或 PATH 后重启客户端');
  const sdkRoot = await realpath(root!);
  if (!sdkCache.has(sdkRoot)) sdkCache.set(sdkRoot, (async () => {
    const dart = resolve(sdkRoot, 'bin/cache/dart-sdk/bin/dart.exe');
    const result = await execute(dart, ['--version'], { timeout: 5000, windowsHide: true, maxBuffer: 32768, env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: dirname(dart) } });
    if (!/Dart SDK version: 3\.13\.5\b/.test(result.stdout + result.stderr)) fail('CONFLICT', '$.sdk', 'Dart SDK 与固定基线 3.13.5 不符，请核对 SDK');
    const version = await import('node:fs/promises').then(fs => fs.readFile(resolve(sdkRoot, 'bin/cache/flutter.version.json'), 'utf8'));
    const metadata = JSON.parse(version);
    if (metadata.frameworkVersion !== '3.47.7' || metadata.frameworkRevision !== 'abaf9c523780a608bd46686fd5e53740a07077f8') fail('CONFLICT', '$.sdk', 'Flutter 版本/提交与固定基线 3.47.7 不符');
    return { root: sdkRoot, dart };
  })());
  try { return await sdkCache.get(sdkRoot)!; } catch (error) { sdkCache.delete(sdkRoot); throw error; }
}
export async function bridge(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const native = await verifiedNativeBridge(); let dart: string | undefined;
  if (!native) {
    dart = (await sdk()).dart;
    await access(resolve(bridgeRoot, '.dart_tool/package_config.json')).catch(() => { throw new CodegenUnavailable('Dart 开发分析桥依赖未安装；在 tooling/dart 执行固定锁 dart pub get --enforce-lockfile'); });
  }
  const sourceHash = native?.manifest.sourceHash ?? hash(Buffer.concat(await Promise.all(bridgeSourceFiles.map(path => readFile(resolve(bridgeRoot, path))))));
  const cacheKey = hash(JSON.stringify([sourceHash, native?.manifest.executable.sha256 ?? dart, input]));
  const cached = bridgeCache.get(cacheKey); if (cached) return cached;
  const value = await new Promise<Record<string, unknown>>((accept, reject) => {
    const child = spawn(native?.executable ?? dart!, native ? [] : ['--packages=' + resolve(bridgeRoot, '.dart_tool/package_config.json'), resolve(bridgeRoot, 'bin/bridge.dart')], { cwd: bridgeRoot, windowsHide: true, shell: false, env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA, APPDATA: process.env.APPDATA, USERPROFILE: process.env.USERPROFILE, PATH: dart ? dirname(dart) : resolve(process.env.SystemRoot ?? 'C:/Windows', 'System32') } });
    let stdout = ''; let stderr = ''; const timer = setTimeout(() => child.kill(), 15000);
    child.stdout.on('data', data => { stdout += data; if (stdout.length > 4000000) child.kill(); }); child.stderr.on('data', data => { stderr += data; if (stderr.length > 16000) child.kill(); });
    child.once('error', error => { clearTimeout(timer); reject(error); }); child.once('close', code => { clearTimeout(timer); try { const result = JSON.parse(stdout); if (result.schemaVersion !== 1 || !result.ok || code !== 0) throw new Error(result.error ?? stderr ?? 'Dart bridge failed'); accept(result.value); } catch (error) { reject(error); } });
    child.stdin.end(JSON.stringify({ schemaVersion: 1, ...input }));
  });
  bridgeCache.set(cacheKey, value); if (bridgeCache.size > 2000) bridgeCache.delete(bridgeCache.keys().next().value!);
  return value;
}
export async function format(content: string) { return (await bridge({ action: 'format', content })).content as string; }
export async function locate(content: string, _path: string, id: string) { const result = await bridge({ action: 'locate', content, id }); if (!Number.isSafeInteger(result.line) || Number(result.line) < 1) throw new Error('Invalid Dart source location'); return { line: result.line as number }; }
