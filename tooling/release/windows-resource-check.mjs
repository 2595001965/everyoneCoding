import { mkdir, mkdtemp, copyFile, unlink, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from '../process.mjs';

export async function verifyStagedResources(appDirectory, evidenceDirectory) {
  const base = resolve(process.env.USERPROFILE, 'EveryoneCode-resource-acceptance'); await mkdir(base, { recursive: true });
  const fixture = await mkdtemp(resolve(base, 'package-probe-')), script = resolve(appDirectory, '.everyonecode-native-resource-check.mjs');
  await mkdir(evidenceDirectory, { recursive: true });
  const reportPath = resolve(evidenceDirectory, 'relocated-product.json'), systemRoot = process.env.SystemRoot ?? 'C:/Windows';
  const env = { SystemRoot: systemRoot, WINDIR: systemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE,
    APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: resolve(systemRoot, 'System32') };
  // The temporary consumer invokes the actual copied production packages. It
  // is removed before the payload manifest/installer is created, and its test
  // database/generated project stay outside the distributed application.
  await copyFile(resolve(root, 'tests/fixtures/relocated-windows-resources.mjs'), script, constants.COPYFILE_EXCL);
  let result;
  try { result = await run(process.execPath, [script, fixture, reportPath], { cwd: appDirectory, env, echo: false, timeout: 120000 }); }
  finally { await unlink(script); }
  await writeFile(resolve(evidenceDirectory, 'command.log'), result.output);
  if (result.exitCode !== 0) throw Error('Actual staged native Job/Dart/template validation failed (exit ' + result.exitCode + '); inspect native-validation/command.log');
  const report = JSON.parse(await readFile(reportPath));
  if (report.result !== 'passed' || !report.noDevelopmentNodeModules || !report.noFlutterSdkOrPubCache || !report.noDevelopmentPackageConfig || report.jobs.length !== 2 || report.jobs[0].job.steps[0].exitCode !== 0 || report.jobs[1].job.steps[0].exitCode !== 7 || !report.generation.files.length) throw Error('Staged native resource evidence is incomplete');
  return { result: 'passed', commandExitCode: result.exitCode, evidence: 'native-validation/relocated-product.json', sha256: createHash('sha256').update(await readFile(reportPath)).digest('hex'),
    nativeBridgeSha256: report.nativeBridge.manifest.executable.sha256, tests: ['actual-JobObject-0-and-7', 'native-Dart-AST-creation-location-format-structure', 'Android-from-zero-generation', 'binary-source-and-missing-bundle-refusal'],
    nativeAndroidExecution: 'not_run', installedNormalEntry: 'not_run', publication: 'not_run' };
}
