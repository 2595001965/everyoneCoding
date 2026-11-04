import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { root, run } from '../process.mjs';
import { configureAndroidEnvironment } from '../android/environment.mjs';
import { sdk, bridgeSourceFiles, nativeBridgeManifestSchema, verifiedNativeBridge } from '../../packages/codegen-flutter/dist/bridge.js';

export async function stageDartBridge(destination, evidenceDirectory) {
  configureAndroidEnvironment(root);
  // A unique ignored build directory keeps packaging from replacing the native
  // bridge that concurrently running development consumers have already read.
  const { dart } = await sdk(), source = resolve(root, 'tooling/dart'), build = resolve(source, '.dart_tool/native-build-' + randomUUID());
  const hash = bytes => createHash('sha256').update(bytes).digest('hex'), sources = [];
  for (const path of bridgeSourceFiles) sources.push({ path, sha256: hash(await readFile(resolve(source, path))) });
  await mkdir(build, { recursive: true }); await mkdir(evidenceDirectory, { recursive: true });
  const temporary = resolve(build, 'temporary'); await mkdir(temporary, { recursive: true });
  const env = { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot, TEMP: temporary, TMP: temporary, USERPROFILE: process.env.USERPROFILE,
    APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: dirname(dart) + ';' + resolve(process.env.SystemRoot ?? 'C:/Windows', 'System32'),
    PUB_CACHE: resolve(root, 'artifacts/tools/dart-pub-cache'), DASH__SUPPRESS_ANALYTICS: 'true', FLUTTER_SUPPRESS_ANALYTICS: 'true', CI: 'true' };
  const steps = [
    ['pub', 'get', '--offline', '--enforce-lockfile'],
    ['analyze'],
    ['compile', 'exe', 'bin/bridge.dart', '--save-debugging-info=' + resolve(build, 'bridge.debug'), '--output=' + resolve(build, 'bridge.exe')]
  ];
  for (let index = 0; index < steps.length; index++) {
    const result = await run(dart, steps[index], { cwd: source, env, echo: false, timeout: 180000 });
    await writeFile(resolve(evidenceDirectory, 'dart-bridge-step-' + index + '.log'), result.output);
    if (result.exitCode !== 0) throw Error('Locked Dart bridge build failed at step ' + index + ' (exit ' + result.exitCode + '); retained build log contains the exact compiler result');
  }
  for (const file of sources) if (hash(await readFile(resolve(source, file.path))) !== file.sha256) throw Error('Dart bridge source changed during native compilation; artifacts retained but packaging refused');
  const executable = await readFile(resolve(build, 'bridge.exe'));
  const manifest = nativeBridgeManifestSchema.parse({ format: 'everyonecode.dart-native-bridge', schemaVersion: 1, platform: 'win32-x64', builtAt: new Date().toISOString(),
    compiler: { dart: '3.13.5', flutter: '3.47.7', flutterRevision: 'abaf9c523780a608bd46686fd5e53740a07077f8' }, sources, sourceHash: hash(JSON.stringify(sources)), executable: { path: 'bridge.exe', sha256: hash(executable), bytes: executable.length } });
  await writeFile(resolve(build, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await mkdir(resolve(destination, 'native'), { recursive: true });
  for (const path of bridgeSourceFiles) { await mkdir(dirname(resolve(destination, path)), { recursive: true }); await cp(resolve(source, path), resolve(destination, path)); }
  for (const path of ['bridge.exe', 'manifest.json']) await cp(resolve(build, path), resolve(destination, 'native', path));
  await cp(resolve(source, 'run-flutter.ps1'), resolve(destination, 'run-flutter.ps1'));
  const verified = await verifiedNativeBridge(destination, true);
  if (!verified || verified.manifest.executable.sha256 !== manifest.executable.sha256) throw Error('Relocated Dart bridge did not retain the compiler artifact');
  return { format: manifest.format, sourceHash: manifest.sourceHash, executable: manifest.executable, sources: manifest.sources };
}
