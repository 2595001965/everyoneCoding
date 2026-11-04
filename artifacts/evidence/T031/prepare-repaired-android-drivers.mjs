import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

function replace(code, before, after) { assert.ok(code.includes(before), 'Expected verification step is missing: ' + before.slice(0, 100)); return code.replace(before, after); }
let helper = await readFile('artifacts/evidence/T031/android-device-health-isolated.mjs', 'utf8');
helper = replace(helper, '  const result = { bootTimeoutMs:', `  const bootId = (await shell(['cat', '/proc/sys/kernel/random/boot_id'])).trim();
  assert.match(bootId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const lastAnr = await shell(['dumpsys', 'activity', 'lastanr']);
  await writeFile(resolve(evidence, label + '-last-anr.txt'), lastAnr);
  assert.ok(lastAnr.includes('(nothing)'), 'The current cold boot must have no recorded ANR; a hidden or dismissed dialog is not a healthy result');
  const bootAnimation = (await shell(['getprop', 'init.svc.bootanim'])).trim();
  assert.equal(bootAnimation, 'stopped', 'Boot animation must actually be stopped');
  const systemUiPid = (await shell(['pidof', 'com.android.systemui'])).trim(); assert.match(systemUiPid, /^\\d+(?: \\d+)*$/);
  const result = { bootId, bootAnimation, systemUiPid, currentBootLastAnrEmpty: true, bootTimeoutMs:`);
await writeFile('artifacts/evidence/T031/android-device-health-repaired.mjs', helper, { flag: 'wx' });
for (const kind of ['generated', 'imported']) {
  let code = await readFile('artifacts/evidence/T031/' + (kind === 'generated' ? 'actual-android-current-check.mjs' : 'actual-android-imported-check.mjs'), 'utf8');
  code = replace(code, "'./android-device-health.mjs'", "'./android-device-health-repaired.mjs'");
  code = replace(code, 'await assertFrozen(); let actualSourcesFrozen', "await writeFile(resolve(evidence, 'driver-used.mjs'), await readFile(new URL(import.meta.url), 'utf8')); await writeFile(resolve(evidence, 'helper-used.mjs'), await readFile(new URL('./android-device-health-repaired.mjs', import.meta.url), 'utf8'));\nawait assertFrozen(); let actualSourcesFrozen");
  if (kind === 'generated') {
    code = replace(code, 'const checks = [];', 'const checks = []; const coldBoots = [];');
    code = replace(code, "  await deviceHealth(environment.adb, device, evidence, 'before-run-' + Date.now());", "  const health = await deviceHealth(environment.adb, device, evidence, 'before-run-' + Date.now()); coldBoots.push(health); if (coldBoots.length > 1) assert.notEqual(coldBoots[0].bootId, health.bootId, 'The renamed rerun must use a genuinely new cold boot');");
    code = replace(code, "  await capture('Android-renamed-regenerated-rerun-note-retained.png');", "  await deviceHealth(environment.adb, device, evidence, 'renamed-native-note'); const renamedFrame = await promisify(execFile)(environment.adb, ['-s', device, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, windowsHide: true }); await writeFile(resolve(evidence, 'Android-renamed-native-frame.png'), renamedFrame.stdout);\n  await capture('Android-renamed-regenerated-rerun-note-retained.png');");
    code = replace(code, "await writeFile(resolve(evidence, 'business-process.log'), businessLog); await assertFrozen();", "assert.equal(coldBoots.length, 2); await writeFile(resolve(evidence, 'business-process.log'), businessLog); await assertFrozen();");
    code = replace(code, 'environment, checks, noteId, note:', 'environment, coldBoots, checks, noteId, note:');
  }
  code = replace(code, kind === 'generated' ? "'artifacts/evidence/T031/actual-android'" : "'artifacts/evidence/T031/actual-android-imported'", "'artifacts/evidence/T031/android-boot-repair/" + kind + "-1'");
  await writeFile('artifacts/evidence/T031/actual-android-repaired-' + kind + '-check.mjs', code, { flag: 'wx' });
}
let pub = await readFile('artifacts/evidence/T031/native-pub-get.mjs', 'utf8');
pub = replace(pub, "'artifacts/evidence/T031/native-environment.json'", "'artifacts/evidence/T031/android-boot-repair/native-environment.json'");
await writeFile('artifacts/evidence/T031/native-pub-get-repaired.mjs', pub, { flag: 'wx' });
console.log('Repaired native drivers preserve the original assertions and add distinct cold-boot IDs, boot-animation completion and current-boot ANR records.');
