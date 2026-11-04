import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { createStableId } from '../packages/domain/dist/index.js';
import { RemoteBuildClient, nodeTransport, downloadArtifact } from '../packages/remote-build/dist/client.js';
import { snapshotDirectory } from '../packages/remote-build/dist/desktop.js';
import { root } from './process.mjs';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/remote-build-external'); await mkdir(evidence, { recursive: true });
let fileEnv = {}; try { fileEnv = parseEnv(await readFile(resolve(root, '.env'), 'utf8')); } catch { /* optional local configuration */ }
const url = process.env.MACOS_RUNNER_URL ?? fileEnv.MACOS_RUNNER_URL; const token = process.env.MACOS_RUNNER_TOKEN ?? fileEnv.MACOS_RUNNER_TOKEN;
const checks = []; let failure; let capabilities; let status;
if (!url || !token) checks.push({ name: 'authenticated-macOS-Xcode-simulator-build-artifact', result: 'not_run', reason: 'MACOS_RUNNER_URL and MACOS_RUNNER_TOKEN are not configured; no Apple build or artifact has been verified' });
else {
  try {
    const client = new RemoteBuildClient(nodeTransport(url, token)); capabilities = await client.capabilities();
    if (capabilities.platform !== 'darwin' || !capabilities.xcodeVersion || !capabilities.flutterVersion || !capabilities.kinds.includes('flutter-ios')) throw new Error('Configured Runner does not expose verified macOS/Xcode/Flutter simulator build capability');
    const params = { schemaVersion: 1, clientJobId: createStableId(), kind: 'flutter-ios', projectDir: '.', timeoutMs: 900000 };
    const snapshot = snapshotDirectory(resolve(root, 'templates/flutter-app'));
    // Write the id before the request can be accepted. Never automatically retry this script's submit.
    await writeFile(resolve(evidence, 'remote-intent.json'), JSON.stringify({ params, source: 'templates/flutter-app', state: 'unknown' }, null, 2));
    const first = await client.submit(params, snapshot); const duplicate = await client.submit(params, snapshot);
    if (duplicate.runnerJobId !== first.runnerJobId) throw new Error('Repeated key created a second runner job');
    let offset = 0; let log = '';
    for (let i = 0; i < 480; i++) {
      status = await client.status(params.clientJobId); const chunk = await client.logs(params.clientJobId, offset); offset = chunk.nextOffset; log += chunk.text;
      await writeFile(resolve(evidence, 'macOS-build.log'), log.replaceAll(token, '[redacted]'));
      await writeFile(resolve(evidence, 'macOS-status.json'), JSON.stringify(status, null, 2));
      if (!['queued', 'running'].includes(status.state)) break;
      await new Promise(r => setTimeout(r, 2000));
    }
    if (status?.state !== 'succeeded' || !status.artifacts.length) throw new Error('Native build did not finish with a verified artifact; inspect saved status and log using the original job ID');
    for (const artifact of status.artifacts) { const bytes = await downloadArtifact(url, token, params.clientJobId, artifact); await writeFile(resolve(evidence, artifact.sha256 + '.artifact'), bytes); }
    checks.push({ name: 'authenticated-macOS-Xcode-simulator-build-artifact', result: 'passed', clientJobId: params.clientJobId, runnerJobId: status.runnerJobId });
  } catch (error) { failure = error; checks.push({ name: 'authenticated-macOS-Xcode-simulator-build-artifact', result: 'failed', reason: String(error).replaceAll(token, '[redacted]') }); }
}
checks.push({ name: 'configured-device-signing-and-physical-install', result: 'not_run', reason: 'Separate signing identity and device acceptance required; simulator output is not a signed-device acceptance' });
await writeFile(resolve(evidence, 'remote-build-external.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: checks.every(c => c.result === 'passed') ? 'passed' : 'incomplete', nativeApple: capabilities?.platform === 'darwin', capabilities, status, checks }, null, 2));
if (failure) process.exitCode = 1; else if (process.argv.includes('--strict-external') && checks.some(c => c.result !== 'passed')) process.exitCode = 2;
console.log(`T029 external: ${failure ? 'failed' : checks.some(c => c.result !== 'passed') ? 'incomplete' : 'passed'}`);
