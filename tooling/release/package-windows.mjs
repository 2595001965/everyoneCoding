import { mkdir, readFile, writeFile, readdir, cp, rename, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, dirname, relative, join } from 'node:path';
import { root, run } from '../process.mjs';
import { windowsElectronBaseline } from '../desktop-runtime.mjs';
import { inspectPublicPayload } from './public-payload.mjs';
import { loadScope, readReceipts, validateReceipt, fingerprint, checkInputs } from './scope.mjs';
import { runCheck } from './run-check.mjs';
import { stageProductionDependencies, stageSharedResources } from './windows-resources.mjs';
import { verifyStagedResources } from './windows-resource-check.mjs';
import { verifyStagedCompilation, verifyStagedRuntimeSources } from './compiled-payload.mjs';

const args = process.argv.slice(2);
const options = new Map();
for (let index = 0; index < args.length; index += 2) {
  if (!['--version', '--output-root'].includes(args[index]) || !args[index + 1] || options.has(args[index])) throw Error('Usage: package:windows [--version major.minor.patch] [--output-root absolute-directory]');
  options.set(args[index], args[index + 1]);
}
const version = options.get('--version') ?? JSON.parse(await readFile(resolve(root, 'package.json'))).version;
if (!/^\d+\.\d+\.\d+$/.test(version) || version.split('.').some(n => Number(n) > 65535)) throw Error('Version components must be integers <=65535');
const defaultOutputRoot = resolve(root, 'artifacts/releases');
const requestedOutputRoot = options.get('--output-root') ?? defaultOutputRoot;
if (options.has('--output-root') && !/^(?:[A-Za-z]:[\\/]|\\\\)/.test(requestedOutputRoot)) throw Error('Release output root must be an absolute Windows path');
await mkdir(requestedOutputRoot, { recursive: true });
const outputRoot = await realpath(resolve(requestedOutputRoot));
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 packaging host required');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const releaseScope = await loadScope();
const buildCheck = releaseScope.checks.find(check => check.id === 'engineering.build');
let buildReceipt = (await readReceipts(releaseScope))['engineering.build'];
if (buildReceipt?.result !== 'passed') {
  buildReceipt = await runCheck(releaseScope, buildCheck);
  if (buildReceipt.result !== 'passed') throw Error('Packaging requires a verified current build; inspect the scoped engineering.build receipt');
}
async function assertCurrentBuild() {
  await validateReceipt(releaseScope, buildCheck, buildReceipt);
  if ((await fingerprint(checkInputs(buildCheck))).sha256 !== buildReceipt.sourceHash) throw Error('Source changed during packaging; preserve artifacts and rebuild before distribution');
}
const output = resolve(outputRoot, `${version}-${stamp}`);
const stage = resolve(output, 'win-unpacked');
await mkdir(output);await mkdir(stage);
await writeFile(resolve(output, 'output-location.json'), JSON.stringify({ defaultOutputRoot, requestedOutputRoot, resolvedOutputRoot: outputRoot, output, uniqueDirectoryCreated: true, existingOutputOverwritten: false }, null, 2));
const require = createRequire(import.meta.url);
const electron = process.env.ELECTRON_OVERRIDE_DIST_PATH ?? dirname(require('electron'));
const hash = b => createHash('sha256').update(b).digest('hex');
const runtimeSourcePaths = ['tooling/dart/bin/bridge.dart', 'tooling/dart/pubspec.yaml', 'tooling/dart/pubspec.lock', 'tooling/dart/run-flutter.ps1', 'tooling/android/run-tool.ps1', 'packages/runtime/native/windows-job.ps1'];
const runtimeSourceInputs = await Promise.all(runtimeSourcePaths.map(async source => ({ source, sha256: hash(await readFile(resolve(root, source))) })));
if (hash(await readFile(resolve(electron, 'electron.exe'))) !== windowsElectronBaseline.executableSha256) throw Error('Pinned Electron executable hash mismatch');
await cp(electron, stage, { recursive: true, filter: p => !['resources', 'debug.log', 'project-env-before.txt', 'everyonecode-runtime.json'].includes(p.split(/[\\/]/).at(-1)) });
await rename(resolve(stage, 'electron.exe'), resolve(stage, 'EveryoneCode.exe'));
const app = resolve(stage, 'resources/app'); await mkdir(app, { recursive: true });
const desktopPath = resolve(root, 'apps/desktop'); const desktop = JSON.parse(await readFile(resolve(desktopPath, 'package.json')));
await cp(resolve(desktopPath, 'dist'), resolve(app, 'dist'), { recursive: true });
await writeFile(resolve(app, 'package.json'), JSON.stringify({ name: desktop.name, version, type: 'module', main: desktop.main, description: 'EveryoneCode Windows internal desktop build', author: 'EveryoneCode', dependencies: desktop.dependencies }, null, 2));
const packages = await stageProductionDependencies(desktopPath, app);
// The existing adapters resolve resources relative to their installed package.
// Preserve that layout without deployment symlinks or development path rewrites.
const dartBridge = await stageSharedResources(app, resolve(output, 'native-build'));
for (const source of dartBridge.sources) if (runtimeSourceInputs.find(input => input.source === 'tooling/dart/' + source.path)?.sha256 !== source.sha256) throw Error('Dart compiler source differs from the initial packaging source snapshot');
const runtimeSourceBindings = runtimeSourceInputs.map(input => ({ ...input, path: input.source === 'packages/runtime/native/windows-job.ps1' ? 'resources/app/node_modules/@everyonecode/runtime/native/windows-job.ps1' : 'resources/app/node_modules/' + input.source }));
const nativeResourceVerification = await verifyStagedResources(app, resolve(output, 'native-validation'));
await assertCurrentBuild();
const stagedCompilationArtifacts = await verifyStagedCompilation(stage, buildReceipt.compilationArtifacts, packages);
const runtimeResourceSourceVerification = await verifyStagedRuntimeSources(root, stage, runtimeSourceBindings);
const fileList = [];
async function tree(path) { for (const d of await readdir(path, { withFileTypes: true })) { const p = join(path, d.name); if (d.isSymbolicLink()) throw Error('Deployment symlink rejected'); if (d.isDirectory()) await tree(p); else fileList.push(relative(stage, p).replaceAll('\\', '/')); } }
await tree(stage);
if (fileList.some(p => /(?:^|\/)\.env(?:$|\.)|(?:^|\/)artifacts\//i.test(p))) throw Error('Private or development content entered package');
const payloadSafety = await inspectPublicPayload(stage, Object.entries(process.env).filter(([key, value]) => /KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL/.test(key) && value.length >= 8).map(([, value]) => value));
await writeFile(resolve(output, 'public-payload-check.json'), JSON.stringify(payloadSafety, null, 2));
const nativePaths = ['resources/app/node_modules/@everyonecode/runtime/native/windows-job.ps1', 'resources/app/node_modules/tooling/dart/native/bridge.exe', 'resources/app/node_modules/tooling/dart/native/manifest.json', 'resources/app/node_modules/tooling/dart/bin/bridge.dart', 'resources/app/node_modules/tooling/dart/pubspec.yaml', 'resources/app/node_modules/tooling/dart/pubspec.lock', 'resources/app/node_modules/tooling/dart/run-flutter.ps1', 'resources/app/node_modules/tooling/android/run-tool.ps1'];
const nativeResources = await Promise.all(nativePaths.map(async path => ({ path, sha256: hash(await readFile(resolve(stage, path))) })));
const sourceBuild = { scopeId: releaseScope.id, scopeVersion: releaseScope.version, sourceVersion: releaseScope.productVersion, artifactVersion: version, buildEvidence: buildReceipt.evidence, sourceHash: buildReceipt.sourceHash, compilationArtifacts: buildReceipt.compilationArtifacts, stagedCompilationArtifacts, nativeResources, dartBridge, nativeResourceVerification, runtimeSourceBindings, runtimeResourceSourceVerification };
await writeFile(resolve(output, 'source-build.json'), JSON.stringify(sourceBuild, null, 2));
await writeFile(resolve(output, 'release-scope.json'), JSON.stringify({ id: releaseScope.id, version: releaseScope.version, includedPlatforms: releaseScope.includedPlatforms, suspendedPlatforms: releaseScope.suspendedPlatforms, resumeCondition: releaseScope.resumeCondition, publication: 'not_run', signing: 'unsigned-internal' }, null, 2));
await writeFile(resolve(output, 'production-dependencies.json'), JSON.stringify(Object.fromEntries(packages), null, 2));
const payloadHashes = await Promise.all(fileList.map(async path => ({ path, sha256: hash(await readFile(resolve(stage, path))) })));
await writeFile(resolve(output, 'payload-sha256.json'), JSON.stringify(payloadHashes, null, 2));
const escape = path => path.replaceAll('$', '$$').replaceAll('/', '\\');
if (fileList.some(p => /["\r\n]/.test(p))) throw Error('Invalid installer path');
const directories = [...new Set(fileList.flatMap(p => { const parts = p.split('/'); return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')); }))].sort((a, b) => b.length - a.length);
// NSIS's default recursive install-directory deletion also deletes user files.
// Remove only the exact payload; unknown files and their parent dirs survive.
const removal = ['!macro customRemoveFiles', '  SetOutPath "$TEMP"', ...fileList.map(p => `  Delete "$INSTDIR\\${escape(p)}"`), '  Delete "$INSTDIR\\install-ready.json"', '  Delete "$INSTDIR\\Uninstall EveryoneCode.exe"', ...directories.map(p => `  RMDir "$INSTDIR\\${escape(p)}"`), '  RMDir "$INSTDIR"', '!macroend', ''];
const include = resolve(output, 'preserve-user-files.nsh'); await writeFile(include, removal.join('\n'));
const builderRequire = createRequire(require.resolve('electron-builder'));
const libraryRequire = createRequire(builderRequire.resolve('app-builder-lib'));
const { getMakeNsisPath } = libraryRequire('./toolsets/windows.js');
const compiler = await getMakeNsisPath('1.2.1');
// The vendor's Windows entry point is a .cmd that sets NSISDIR and invokes this
// executable. Invoke the same native binary directly without a shell wrapper.
if (compiler.path.endsWith('makensis.cmd')) { compiler.env = { ...compiler.env, NSISDIR: resolve(dirname(compiler.path), 'windows') }; compiler.path = resolve(dirname(compiler.path), 'windows/makensis.exe'); }
const config = { schemaVersion: 1, version, product: 'EveryoneCode', channel: 'internal', platform: 'win32-x64', electronVersion: windowsElectronBaseline.version, electronBuilderVersion: '26.18.0', nsisToolset: '3.12 / bundle 1.2.1 (vendor SHA256 verified)', compiler: compiler.path, userDataDeletion: false, recursiveInstallDirectoryDeletion: false, publish: false, signing: 'unsigned-internal' };
const configFile = resolve(output, 'builder.json'); await writeFile(configFile, JSON.stringify(config, null, 2));
const result = await run(compiler.path, ['/INPUTCHARSET', 'UTF8', '/V3', `/DOUTPUT_FILE=${resolve(output, `EveryoneCode-${version}-setup.exe`)}`, `/DPAYLOAD_DIR=${stage}`, `/DAPP_VERSION=${version}`, `/DREMOVAL_SCRIPT=${include}`, resolve(root, 'tooling/release/installer.nsi')], { env: { ...process.env, ...compiler.env }, echo: false, timeout: 1200000 });
await writeFile(resolve(output, 'package.log'), result.output);
if (result.exitCode !== 0) { console.error(result.output.slice(-8000)); process.exit(result.exitCode); }
const file = `EveryoneCode-${version}-setup.exe`, bytes = await readFile(resolve(output, file));
// A Low-labelled checkout produces Low-labelled executables. Windows starts
// those installers at Low integrity even from a normal user terminal, denying
// HKCU writes. Mark only the executable that this build just produced as a
// normal per-user program; never change directory labels, DACLs or input files.
const integrity = await run(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/icacls.exe'), [resolve(output, file), '/setintegritylevel', 'M'], { echo: false, timeout: 30000 });
await writeFile(resolve(output, 'artifact-integrity.log'), integrity.output);
if (integrity.exitCode !== 0 || hash(await readFile(resolve(output, file))) !== hash(bytes)) throw Error('Cannot prepare the generated installer for normal user execution; preserve the build and inspect artifact-integrity.log');
await assertCurrentBuild();
if (JSON.stringify(await verifyStagedCompilation(stage, buildReceipt.compilationArtifacts, packages)) !== JSON.stringify(stagedCompilationArtifacts)) throw Error('Staged compiled output changed during installer creation');
if (JSON.stringify(await verifyStagedRuntimeSources(root, stage, runtimeSourceBindings)) !== JSON.stringify(runtimeResourceSourceVerification)) throw Error('Runtime resource source changed during installer creation');
const finalPayload = await inspectPublicPayload(stage, Object.entries(process.env).filter(([key, value]) => /KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL/.test(key) && value.length >= 8).map(([, value]) => value));
const expectedPayload = new Map(payloadHashes.map(file => [file.path, file.sha256]));
if (finalPayload.files.length !== expectedPayload.size || finalPayload.files.some(file => expectedPayload.get(file.path) !== file.sha256)) throw Error('Payload changed during installer creation; distribution refused');
sourceBuild.finalValidation = { result: 'passed', recordedAt: new Date().toISOString(), sourceAndCompiledRechecked: true, runtimeResourceSourcesRechecked: true, runtimeResourceSourceFiles: runtimeSourceBindings.length, stagedCompilationFiles: stagedCompilationArtifacts.length, payloadFiles: finalPayload.files.length };
await writeFile(resolve(output, 'source-build.json'), JSON.stringify(sourceBuild, null, 2));
const manifest = { schemaVersion: 1, product: 'EveryoneCode', platform: 'win32-x64', version, channel: 'internal', file, sha256: hash(bytes), bytes: bytes.length, signing: 'unsigned-internal', createdAt: new Date().toISOString() };
await writeFile(resolve(output, 'update.json'), JSON.stringify(manifest, null, 2));
await writeFile(resolve(root, 'artifacts/evidence/T044/latest-package.json'), JSON.stringify({ output, stage, manifest, dependencies: packages.size, files: fileList.length }, null, 2));
console.log(JSON.stringify({ output, manifest, dependencies: packages.size, files: fileList.length }));
