import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const exec = promisify(execFile);
export async function deviceHealth(adb, device, evidence, label) {
  const shell = async args => (await exec(adb, ['-s', device, 'shell', ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })).stdout;
  const started = Date.now(), end = started + 120000, observations = []; let boot;
  do { boot = (await shell(['getprop', 'sys.boot_completed'])).trim(); observations.push({elapsedMs:Date.now()-started,boot}); if (boot === '1') break; await new Promise(r => setTimeout(r, 1000)); } while (Date.now() < end);
  const bootElapsedMs = Date.now() - started;
  await writeFile(resolve(evidence,label+'-boot-observations.json'),JSON.stringify({timeoutMs:120000,elapsedMs:bootElapsedMs,observations},null,2));
  assert.equal(boot, '1', 'Own emulator must finish boot before native UI verification');
  assert.ok(bootElapsedMs <= 120000, 'Boot completion must be observed within the unchanged 120-second limit');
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
    await writeFile(resolve(evidence, label + '-last-anr.txt'), await shell(['dumpsys', 'activity', 'lastanr']));
    await writeFile(resolve(evidence, label + '-cpuinfo.txt'), await shell(['dumpsys', 'cpuinfo']));
    throw new Error('System UI ANR observed on isolated AVD; trial is failed, no Wait recovery applied');
  }
  assert.ok(!(xml.includes('System UI') && xml.includes('responding')), 'System UI ANR remains visible');
  assert.ok(!xml.includes('keeps stopping'), 'Native crash dialog remains visible');
  await writeFile(resolve(evidence, label + '-healthy-native-ui.xml'), xml);
  const bootId = (await shell(['cat', '/proc/sys/kernel/random/boot_id'])).trim();
  assert.match(bootId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const lastAnr = await shell(['dumpsys', 'activity', 'lastanr']);
  await writeFile(resolve(evidence, label + '-last-anr.txt'), lastAnr);
  assert.ok(isEmptyLastAnr(lastAnr), 'The current cold boot must have no recorded ANR; a hidden or dismissed dialog is not a healthy result');
  const bootAnimation = (await shell(['getprop', 'init.svc.bootanim'])).trim();
  assert.equal(bootAnimation, 'stopped', 'Boot animation must actually be stopped');
  const systemUiPid = (await shell(['pidof', 'com.android.systemui'])).trim(); assert.match(systemUiPid, /^\d+(?: \d+)*$/);
  const result = { bootId, bootAnimation, systemUiPid, currentBootLastAnrEmpty: true, bootTimeoutMs:120000,bootWaitMs:bootElapsedMs,bootCompleted: true, systemUiAnrVisible: false, crashDialogVisible: false, observedSystemUiWaitRecovery: recovered };
  await writeFile(resolve(evidence, label + '-health.json'), JSON.stringify(result, null, 2)); return result;
}

export function isEmptyLastAnr(raw) { const lines = raw.replaceAll('\r', '').split('\n').map(line => line.trim()).filter(Boolean); return lines.length === 2 && lines[0] === 'ACTIVITY MANAGER LAST ANR (dumpsys activity lastanr)' && ['(nothing)', '<no ANR has occurred since boot>'].includes(lines[1]); }
