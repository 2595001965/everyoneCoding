import { mkdir, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { root, run, pnpmCommand } from './process.mjs';
import { configureDesktopRuntime, windowsElectronBaseline } from './desktop-runtime.mjs';
import { configureAndroidEnvironment } from './android/environment.mjs';
import { createCleanDirectory, copyCleanSources, cleanEnvironment } from './clean-source.mjs';

export async function cleanCheck() {
  const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T001/clean-runs', new Date().toISOString().replace(/[:.]/g, '-'))); await mkdir(evidence, { recursive: true });
  const results = []; let destination, manifest, environment;
  try {
    destination = await createCleanDirectory(root);
    manifest = await copyCleanSources(root, destination);
    const runtime = configureDesktopRuntime(root, { ELECTRON_OVERRIDE_DIST_PATH: process.env.ELECTRON_OVERRIDE_DIST_PATH }); if (!runtime) throw Error('Prepare the pinned verified Electron runtime before clean-source verification');
    const runtimeHash = createHash('sha256'); for await (const bytes of createReadStream(runtime.executable)) runtimeHash.update(bytes);
    if (runtimeHash.digest('hex') !== windowsElectronBaseline.executableSha256) throw Error('Pinned Electron executable hash mismatch');
    const sdk = Object.fromEntries(['ANDROID_SDK_ROOT','ANDROID_HOME','ANDROID_USER_HOME','ANDROID_EMULATOR_HOME','ANDROID_AVD_HOME','JAVA_HOME','EVERYONECODE_FLUTTER_SDK'].filter(key=>process.env[key]).map(key=>[key,process.env[key]])); configureAndroidEnvironment(root, sdk);
    const [pm, ...prefix] = pnpmCommand(), env = cleanEnvironment(process.env, { electronDirectory: runtime.directory, sdk, pnpm: [pm, ...prefix], evidenceDirectory: evidence });
    const privateRuntime = resolve(destination, 'artifacts/clean-runtime'); await mkdir(privateRuntime, { recursive: true });
    env.TEMP = env.TMP = privateRuntime;
    const npmConfig = resolve(privateRuntime, 'empty-user.npmrc'), npmGlobalConfig = resolve(privateRuntime, 'empty-global.npmrc'); await writeFile(npmConfig, '', { flag: 'wx' }); await writeFile(npmGlobalConfig, '', { flag: 'wx' });
    // Do not let the user's personal/global npm config reintroduce a private
    // registry token after its environment assignments have been excluded.
    env.NPM_CONFIG_USERCONFIG = npmConfig; env.NPM_CONFIG_GLOBALCONFIG = npmGlobalConfig;
    environment = { inheritedKeys: Object.keys(env).sort(), reusedSdkKeys: Object.keys(sdk), userNpmConfig: 'isolated empty file', globalNpmConfig: 'isolated empty file', hostDependencyCache: 'may be reused by pnpm; node_modules are independently installed from the frozen lock', electron: { directory: runtime.directory, version: runtime.version, executableSha256: windowsElectronBaseline.executableSha256 }, machineBoundary: 'Isolated source/dependency/build/startup verification on the current Windows host with its authorized SDK, CA/proxy and verified Electron runtime; not a clean machine or native platform release acceptance.' };
    await writeFile(resolve(evidence, 'source-copy.json'), JSON.stringify({ destination, ...manifest, environment }, null, 2) + '\n');
    for (const [name, command, args] of [['install', pm, [...prefix, 'install', '--frozen-lockfile', '--reporter=append-only']], ...['lint', 'typecheck', 'build'].map(stage => [stage, process.execPath, ['tooling/workspace.mjs', stage]]), ['desktop-platform-start', process.execPath, ['tests/e2e/dev-smoke.mjs']]]) {
      const result = await run(command, args, { cwd: destination, env, echo: false, timeout: 900000 });
      let output = result.output;
      for (const [key,value] of Object.entries(process.env)) if (/KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL|PROXY/i.test(key) && value.length >= 8) output = output.replaceAll(value,'[REDACTED]');
      await writeFile(resolve(evidence, 'clean-' + name + '.log'), output);
      results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed' });
      if (result.exitCode !== 0) break;
    }
  } catch (error) { results.push({ name: 'clean-source-boundary', result: 'failed', reason: error.message }); }
  const result = results.length === 5 && results.every(stage => stage.result === 'passed') ? 'passed' : 'failed';
  await writeFile(resolve(evidence, 'clean-check.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result, method: 'Exclusive source-only copy, frozen-lock dependency installation, independent engineering checks and actual dev readiness; original workspace is read-only to this verifier', destination, copiedFiles: manifest?.copied ?? [], omittedPaths: manifest?.omitted ?? [], environment, results }, null, 2) + '\n');
  console.log(JSON.stringify({ result, destination, evidence, stages: results.map(({name,result,exitCode})=>({name,result,exitCode})) }));
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await cleanCheck() === 'passed' ? 0 : 1;
