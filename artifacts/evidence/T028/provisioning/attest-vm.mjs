import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { VmService } from '../../../../packages/mobile-runtime/dist/android/vm.js';
const [uriFile, output, expectedPid] = process.argv.slice(2);
const vm = await VmService.connect(await readFile(uriFile, 'utf8'));
try {
  const info = await vm.call('getVM'); assert.equal(info.operatingSystem.toLowerCase(), 'android');
  if (expectedPid) assert.equal(info.pid, Number(expectedPid));
  let bridge;
  for (const isolate of info.isolates) { const details = await vm.call('getIsolate', { isolateId: isolate.id }); if (details.extensionRPCs?.includes('ext.everyonecode.version')) { bridge = await vm.call('ext.everyonecode.version', { isolateId: isolate.id }); break; } }
  assert.equal(bridge?.debugOnly, true); assert.equal(bridge.schemaVersion, 1);
  await writeFile(output, JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', nativeAndroid: true, pid: info.pid, operatingSystem: info.operatingSystem, hostCPU: info.hostCPU, targetCPU: info.targetCPU, architectureBits: info.architectureBits, version: info.version, bridge }, null, 2));
  console.log('Actual Android VM/PID/debug bridge attested');
} finally { vm.close(); }
