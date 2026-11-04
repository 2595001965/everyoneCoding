import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { configureAndroidEnvironment } from '../../../tooling/android/environment.mjs';
import { sdk } from '../../../packages/codegen-flutter/dist/index.js';
import { discover } from '../../../packages/mobile-runtime/dist/android/environment.js';
import { run } from '../../../tooling/process.mjs';
configureAndroidEnvironment(process.cwd());
const samples = JSON.parse(await readFile('C:/Users/hdl/EveryoneCode-T031/native/current-samples.json', 'utf8')), tool = await sdk(), environment = await discover();
const git = execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve('tooling/android/run-tool.ps1'), '-Mode', 'Flutter', '-SdkRoot', tool.root, '-AndroidRoot', environment.sdk, '-JavaRoot', resolve(environment.java, '../..'), '-GitExe', git, '-ArgumentsBase64', Buffer.from(JSON.stringify(['pub', 'get'])).toString('base64')];
const results = [];
for (const kind of ['generated', 'imported']) {
  const result = await run(resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), args, { cwd: samples[kind].root, echo: false, timeout: 300000 });
  await writeFile(resolve(samples.directory, 'pub-get-' + kind + '.log'), result.output); results.push({ kind, exitCode: result.exitCode }); console.log('Actual Flutter pub get ' + kind + ': ' + result.exitCode); if (result.exitCode !== 0) process.exitCode = 1;
}
await writeFile('artifacts/evidence/T031/android-boot-repair/native-environment.json', JSON.stringify({ recordedAt: new Date().toISOString(), environment, sdk: tool.root, results, sample: samples.directory }, null, 2));
