import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, nativeProbe, pnpmCommand, run } from './process.mjs';
import { loadScope } from './release/scope.mjs';

export async function doctor({ outputDir = resolve(root, 'artifacts/evidence/T001') } = {}) {
  const scope = await loadScope();
  const checks = [{ name: 'node', result: process.versions.node === '24.21.0' ? 'passed' : 'failed', detail: process.version }];
  const [pm, ...prefix] = pnpmCommand();
  const pnpm = await run(pm, [...prefix, '--version'], { echo: false });
  checks.push({ name: 'pnpm', result: pnpm.exitCode === 0 && pnpm.output.trim() === '12.6.0' ? 'passed' : 'failed', detail: pnpm.output.trim(), exitCode: pnpm.exitCode });
  const flutter = process.platform === 'win32'
    ? nativeProbe('pwsh', ['-NoProfile', '-Command', '$f = Get-Command flutter -ErrorAction SilentlyContinue; if (-not $f) { exit 3 }; & $f.Source --suppress-analytics --version --machine; exit $LASTEXITCODE'])
    : nativeProbe('flutter', ['--suppress-analytics', '--version', '--machine']);
  let version;
  try { version = JSON.parse(flutter.stdout); } catch { /* absence is explicitly reported below */ }
  const flutterStatus = version ? version.frameworkVersion === '3.47.7' && version.dartSdkVersion?.startsWith('3.13.5') ? 'passed' : 'failed' : flutter.error?.code === 'ENOENT' || flutter.status === 3 ? 'unavailable' : 'failed';
  checks.push({ name: 'flutter-sdk', result: flutterStatus, detail: version ? `Flutter ${version.frameworkVersion}; Dart ${version.dartSdkVersion}` : 'Flutter/Dart SDK unavailable or version command failed', exitCode: flutter.status });
  for (const name of ['flutter-analyze', 'flutter-test', 'android-build', 'android-device-run']) checks.push({ name, result: 'unavailable', detail: 'Native validation is not executed by doctor; use T024/T028 with the authorized SDK and device' });
  const xcode = process.platform === 'darwin' ? nativeProbe('xcodebuild', ['-version']) : null;
  checks.push({ name: 'macos-xcode', result: xcode?.status === 0 ? 'passed' : 'unavailable', detail: xcode?.status === 0 ? xcode.stdout.trim() : 'No local macOS/Xcode toolchain; remote Runner validation belongs to T029/T030' });
  checks.push({ name: 'ios-build-run-sign', result: 'unavailable', detail: 'No authenticated Runner validation or signed device artifact has been executed' });
  for (const [name, variable] of [['postgresql', 'PLATFORM_DATABASE_URL'], ['apple-runner', 'MACOS_RUNNER_URL'], ['mail', 'SMTP_HOST'], ['google-oauth', 'GOOGLE_CLIENT_ID'], ['github-oauth', 'GITHUB_CLIENT_ID'], ['wechat-oauth', 'WECHAT_APP_ID']]) {
    checks.push({ name, result: 'unavailable', configured: Boolean(process.env[variable]), detail: 'Inherited external verification pending; configured does not mean verified' });
  }
  checks.push({ name: 'real-providers-signing-import-samples', result: 'unavailable', detail: 'Real model calls, Windows signing and five import formats remain pending in their owning tasks' });
  const appleNames = ['macos-xcode', 'ios-build-run-sign', 'apple-runner'];
  const suspendedChecks = checks.filter(c => appleNames.includes(c.name)).map(c => ({ ...c, disposition: 'suspended', scopeId: scope.id, reason: scope.resumeCondition }));
  const currentChecks = checks.filter(c => !appleNames.includes(c.name));
  const result = { recordedAt: new Date().toISOString(), scopeId: scope.id, result: currentChecks.some(c => c.result === 'failed') ? 'failed' : 'incomplete', releaseReady: false, checks: currentChecks, suspendedChecks };
  await mkdir(outputDir, { recursive: true }); await writeFile(resolve(outputDir, 'environment.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}
if (process.argv[1] === resolve(root, 'tooling/doctor.mjs')) {
  const result = await doctor(); console.log(JSON.stringify(result, null, 2)); process.exitCode = result.result === 'failed' ? 1 : 2;
}
