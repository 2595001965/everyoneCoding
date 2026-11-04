import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import './process.mjs';
import { nodeTransport, RemoteBuildClient, snapshotDirectory } from '../packages/remote-build/dist/index.js';
import { iosEnvironmentSchema, iosInspectionSchema, iosStatusSchema, iosFrameSchema } from '../packages/mobile-runtime/dist/ios/protocol.js';
import { createStableId } from '../packages/domain/dist/index.js';
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T030/external'); await mkdir(evidence, { recursive: true });
const checks = []; const file = process.env.EVERYONECODE_IOS_VERIFY_CONFIG; let failure;
const check = (name, result, detail) => checks.push({ name, result, detail });
if (!file) {
  for (const name of ['authenticated-macOS-Xcode-runtime', 'generated-native-run-selection-source', 'imported-native-run-selection-source', 'real-backend-form-and-modify-rerun', 'disconnect-signing-and-build-failure']) check(name, 'not_run', '未配置 EVERYONECODE_IOS_VERIFY_CONFIG；没有可用 Apple Runner，Windows/Android/Flutter Tester 不能代替');
} else {
  // This explicit file is an opt-in to execute these two disposable source samples on the Apple runner.
  // Never discover private keys, edit the user's samples or retry unknown remote mutations.
  try {
    const config = JSON.parse(await readFile(file, 'utf8')); if (!config.runnerUrl || !config.token || !Array.isArray(config.samples) || config.samples.length !== 2 || !['generated', 'imported'].every(kind => config.samples.some(sample => sample.kind === kind))) throw new Error('Configure Runner URL/token and exactly one generated plus one imported sample');
    const send = nodeTransport(config.runnerUrl, config.token, 30000); const client = new RemoteBuildClient(send); const caps = await client.capabilities(); const environment = iosEnvironmentSchema.parse(await send({ method: 'GET', path: '/v1/ios/devices' }));
    if (caps.platform !== 'darwin' || environment.platform !== 'darwin' || !caps.xcodeVersion || !caps.flutterVersion || !environment.devices.length) throw new Error('Real macOS/Xcode/Flutter/iOS target not available');
    check('authenticated-macOS-Xcode-runtime', 'passed', { runnerId: caps.runnerId, platform: caps.platform, xcodeVersion: caps.xcodeVersion, flutterVersion: caps.flutterVersion });
    const journal = [];
    for (const sample of config.samples) {
      const snapshot = snapshotDirectory(sample.root); const sessionId = createStableId(); const intent = { kind: sample.kind, sessionId, result: 'unknown', recordedAt: new Date().toISOString() }; journal.push(intent);
      await writeFile(resolve(evidence, 'native-intents.json'), JSON.stringify(journal, null, 2), { flag: journal.length === 1 ? 'wx' : 'w' });
      const original = await send({ method: 'POST', path: '/v1/ios/sessions', body: { schemaVersion: 1, sessionId, projectDir: sample.projectDir ?? '.', deviceId: sample.deviceId, timeoutMs: 1800000, snapshot } }); iosStatusSchema.parse(original);
      let status;
      for (let attempt = 0; attempt < 600; attempt++) {
        status = iosStatusSchema.parse(await send({ method: 'GET', path: '/v1/ios/sessions/' + sessionId }));
        if (['failed', 'unknown', 'stopped'].includes(status.state)) throw new Error('Native run failed/unknown: ' + status.message);
        if (status.state === 'running') break;
        await new Promise(r => setTimeout(r, 1000));
      }
      if (status.state !== 'running') throw new Error('Native run did not become ready; original session retained');
      const control = operation => send({ method: 'POST', path: '/v1/ios/sessions/' + sessionId + '/control', body: { operationId: createStableId(), operation } });
      const tree = iosInspectionSchema.parse(await control({ action: 'inspect', mode: 'run' }));
      const nodes = tree.nodes.filter(node => node.location?.file === sample.sourcePath); if (!nodes.length) throw new Error('No real Widget creation position in requested uploaded source');
      const selected = iosInspectionSchema.parse(await control({ action: 'inspect', mode: 'select', runtimeId: nodes[0].runtimeId })); if (!selected.selected) throw new Error('Native Widget not selected');
      const frame = iosFrameSchema.parse(await control({ action: 'frame' })); await writeFile(resolve(evidence, sample.kind + '-native.png'), Buffer.from(frame.png, 'base64'));
      await writeFile(resolve(evidence, sample.kind + '-inspection.json'), JSON.stringify(selected, null, 2));
      intent.result = 'ran-and-selected'; await writeFile(resolve(evidence, 'native-intents.json'), JSON.stringify(journal, null, 2));
      check(sample.kind + '-native-run-selection-source', 'passed', { sessionId, deviceId: status.deviceId, simulator: status.simulator, sourcePath: sample.sourcePath, frameSource: frame.source });
      await control({ action: 'stop' });
      for (let n = 0; n < 60; n++) { const state = iosStatusSchema.parse(await send({ method: 'GET', path: '/v1/ios/sessions/' + sessionId })); if (state.state === 'stopped') break; if (n === 59) throw new Error('Stop result unknown; inspect original session before another run'); await new Promise(r => setTimeout(r, 1000)); }
    }
    // These acceptance cases need controlled business/signing/fault evidence from the documented UI steps.
    // This automated subset cannot promote them, even when discovery/run worked.
    check('real-backend-form-and-modify-rerun', 'not_run', '按 ios-runtime-v1.md 在真实 Apple 环境执行表单、持久后端核对、ChangeSet 局部修改与重新运行并保存证据');
    check('disconnect-signing-and-build-failure', 'not_run', '按文档执行真实 Runner 断开、签名缺失及编译失败；协议/Windows 拒绝测试不代替 Apple 故障验收');
  } catch (error) { failure = String(error).replace(/Bearer\s+\S+/gi, '[redacted]'); check('native-execution', 'failed', failure); }
}
const result = failure ? 'failed' : checks.every(item => item.result === 'passed') ? 'passed' : 'incomplete';
await writeFile(resolve(evidence, 'ios-external.json'), JSON.stringify({ task: 'T030', recordedAt: new Date().toISOString(), result, releaseReady: false, checks }, null, 2));
console.log('T030 external acceptance: ' + result);
if (failure) process.exitCode = 1; else if (process.argv.includes('--strict-external') && result !== 'passed') process.exitCode = 2;
