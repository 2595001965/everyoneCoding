import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const exec = promisify(execFile);
export async function deviceHealth(adb, device, evidence, label) {
  const shell = async args => (await exec(adb, ['-s', device, 'shell', ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })).stdout;
  const end = Date.now() + 120000; let boot;
  do { boot = (await shell(['getprop', 'sys.boot_completed'])).trim(); if (boot === '1') break; await new Promise(r => setTimeout(r, 1000)); } while (Date.now() < end);
  assert.equal(boot, '1', 'Own emulator must finish boot before native UI verification');
  const readUi = async () => {
    let last = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await shell(['rm', '-f', '/data/local/tmp/EveryoneCodeT031-health.xml']);
        last = await shell(['uiautomator', 'dump', '--compressed', '/data/local/tmp/EveryoneCodeT031-health.xml']);
        const xml = await shell(['cat', '/data/local/tmp/EveryoneCodeT031-health.xml']);
        if (xml.includes('<hierarchy') && xml.includes('<node')) return xml;
      } catch (error) { last += '\n' + String(error); }
      await writeFile(resolve(evidence, label + '-uiautomator-attempt-' + attempt + '.txt'), last); await new Promise(r => setTimeout(r, 1000));
    }
    throw new Error('No actual Android UI hierarchy after bounded retries: ' + last);
  };
  let xml = await readUi(), recovered = false;
  if (xml.includes('System UI') && xml.includes('responding')) {
    await writeFile(resolve(evidence, label + '-observed-SystemUI-ANR.xml'), xml);
    const node = (xml.match(/<node\b[^>]*>/g) ?? []).find(n => /text="Wait"/.test(n) && /package="android"/.test(n));
    const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/); assert.ok(bounds, 'Only observed System UI Wait action may be used; never close the app');
    await shell(['input', 'tap', String(Math.round((Number(bounds[1]) + Number(bounds[3])) / 2)), String(Math.round((Number(bounds[2]) + Number(bounds[4])) / 2))]); recovered = true;
    xml = await readUi();
  }
  assert.ok(!(xml.includes('System UI') && xml.includes('responding')), 'System UI ANR remains visible');
  assert.ok(!xml.includes('keeps stopping'), 'Native crash dialog remains visible');
  await writeFile(resolve(evidence, label + '-healthy-native-ui.xml'), xml);
  const result = { bootCompleted: true, systemUiAnrVisible: false, crashDialogVisible: false, observedSystemUiWaitRecovery: recovered };
  await writeFile(resolve(evidence, label + '-health.json'), JSON.stringify(result, null, 2)); return result;
}
