import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { discover } from '../packages/mobile-runtime/dist/android/environment.js';
import { configureAndroidEnvironment } from './android/environment.mjs';
import { safeEvidencePath, assertWorkspacePath } from './release/scope.mjs';
configureAndroidEnvironment(resolve('.'));
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T028/external'); await mkdir(evidence, { recursive: true });
const environment = await discover();
const missing = [!environment.sdk && 'Android SDK', !environment.adb && 'ADB', !environment.java && 'JDK', !environment.devices.some(device => device.state === 'device') && '已授权且就绪的 Android 设备/模拟器'].filter(Boolean);
// Discovery never grants an acceptance pass. The task requires actual generated/imported samples,
// source selection, business requests, reconnection and a native release artifact inspection.
const names = ['generated-sample-native-run', 'imported-sample-native-run', 'desktop-device-selection-to-Dart', 'real-form-request-and-backend-result', 'device-disconnect-and-reconnect', 'native-build-failure-and-permission-recovery', 'debug-APK-hash-and-install-target', 'release-APK-without-debug-bridge'];
let checks = names.map(name => ({ name, result: 'not_run', reason: missing.length ? 'Missing: ' + missing.join(', ') : 'Environment discovered; execute the documented native sample acceptance and retain evidence before marking passed' }));
const proofPath = resolve(process.env.EVERYONECODE_ANDROID_NATIVE_EVIDENCE ?? 'artifacts/evidence/T028/native-acceptance.json');
async function hashFile(path) { const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest('hex'); }
let proofValidation, verifiedProof;
try {
  const proof = JSON.parse(await readFile(safeEvidencePath(proofPath), 'utf8'));
  if (proof.format !== 'everyonecode.android-native-acceptance' || proof.schemaVersion !== 1 || proof.nativeAndroid !== true || proof.sandboxed !== true || proof.result !== 'passed') throw new Error('Native/sandboxed acceptance attestation is incomplete');
  if (!Array.isArray(proof.files) || proof.files.length < 15 || !Array.isArray(proof.sources) || proof.sources.length < 100) throw new Error('Native artifact/source manifests are missing');
  for (const required of ['packages/mobile-runtime/src/android/service.ts', 'packages/mobile-runtime/src/android/context.ts', 'packages/mobile-runtime/src/android/pages.ts', 'apps/desktop/src/renderer/features/devices/android-panel.tsx', 'templates/flutter-app/dev-bridge/bridge.dart', 'tooling/android/run-tool.ps1']) if (!proof.sources.some(source => source.path === required)) throw new Error('Missing native consumer source fingerprint: ' + required);
  for (const source of proof.sources) {
    const file = assertWorkspacePath(source.path); const rel = relative(resolve('.'), file);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../')) throw new Error('Source fingerprint escapes workspace');
    if (await hashFile(file) !== source.sha256) throw new Error('Native acceptance source is stale: ' + source.path);
  }
  for (const artifact of proof.files) if (await hashFile(safeEvidencePath(artifact.path)) !== artifact.sha256) throw new Error('Native artifact changed or unavailable: ' + artifact.path);
  for (const name of names) if (!proof.checks?.some(check => check.name === name && check.result === 'passed' && Array.isArray(check.evidence) && check.evidence.length > 0 && check.evidence.every(path => proof.files.some(file => file.path === path)))) throw new Error('Missing native evidence for ' + name);
  checks = proof.checks.filter(check => names.includes(check.name)); proofValidation = { result: 'passed', path: proofPath, recordedAt: proof.recordedAt, files: proof.files.length, sources: proof.sources.length, mode: 'validated recorded native acceptance; discovery is not a test pass' };
  verifiedProof = proof;
} catch (error) {
  if (error.code !== 'ENOENT' || error.path !== proofPath) { proofValidation = { result: 'failed', path: proofPath, reason: String(error) }; checks = names.map(name => ({ name, result: 'not_run', reason: 'Native evidence is incomplete/stale: ' + String(error) })); }
}
const passed = checks.length === names.length && checks.every(check => check.result === 'passed');
const scenarios = passed ? checks.map(check => ({ name: check.name, result: 'passed', mock: false, evidence: check.evidence.map(path => relative(resolve('.'), safeEvidencePath(path)).replaceAll('\\', '/')) })) : [];
await writeFile(resolve(evidence, 'android-external.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: passed ? 'passed' : 'incomplete', releaseReady: false, nativeAcceptanceReady: passed, nativeAndroid: passed, environment, checks, scenarios, ...(verifiedProof ? { proofSources: verifiedProof.sources, proofFiles: verifiedProof.files } : {}), ...(proofValidation ? { proofValidation } : {}) }, null, 2));
console.log(passed ? 'Recorded native Android acceptance and current source/artifact hashes verified' : 'Native Android acceptance incomplete; discovery/configuration is not a pass');
if (!passed && process.argv.includes('--strict-external')) process.exitCode = 2;
