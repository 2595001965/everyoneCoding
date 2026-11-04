import { mkdir, readFile, writeFile, readdir, cp, rename, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname, relative, join } from 'node:path';
import { root, run } from '../process.mjs';
import { windowsElectronBaseline } from '../desktop-runtime.mjs';

const args = process.argv.slice(2);
const version = args[args.indexOf('--version') + 1] ?? JSON.parse(await readFile(resolve(root, 'package.json'))).version;
if (args.length && (args.length !== 2 || args[0] !== '--version') || !/^\d+\.\d+\.\d+$/.test(version) || version.split('.').some(n => Number(n) > 65535)) throw Error('Usage: package:windows [--version major.minor.patch] (components <=65535)');
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 packaging host required');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(root, 'artifacts/releases', `${version}-${stamp}`);
const stage = resolve(output, 'win-unpacked');
await mkdir(stage, { recursive: true });
const require = createRequire(import.meta.url);
const electron = process.env.ELECTRON_OVERRIDE_DIST_PATH ?? dirname(require('electron'));
const hash = b => createHash('sha256').update(b).digest('hex');
if (hash(await readFile(resolve(electron, 'electron.exe'))) !== windowsElectronBaseline.executableSha256) throw Error('Pinned Electron executable hash mismatch');
await cp(electron, stage, { recursive: true, filter: p => !['resources', 'debug.log', 'project-env-before.txt', 'everyonecode-runtime.json'].includes(p.split(/[\\/]/).at(-1)) });
await rename(resolve(stage, 'electron.exe'), resolve(stage, 'EveryoneCode.exe'));
const app = resolve(stage, 'resources/app'); await mkdir(app, { recursive: true });
const desktopPath = resolve(root, 'apps/desktop'); const desktop = JSON.parse(await readFile(resolve(desktopPath, 'package.json')));
await cp(resolve(desktopPath, 'dist'), resolve(app, 'dist'), { recursive: true });
await writeFile(resolve(app, 'package.json'), JSON.stringify({ name: desktop.name, version, type: 'module', main: desktop.main, description: 'EveryoneCode Windows internal desktop build', author: 'EveryoneCode', dependencies: desktop.dependencies }, null, 2));
const packages = new Map();
async function dependency(name, parent) {
  const parentRequire = createRequire(resolve(parent, 'package.json'));
  let directory = (parentRequire.resolve.paths(name) ?? []).map(p => resolve(p, name)).find(p => existsSync(resolve(p, 'package.json')));
  if (!directory) throw Error('Cannot locate production dependency ' + name);
  directory = await realpath(directory);
  const manifest = JSON.parse(await readFile(resolve(directory, 'package.json')));
  if (packages.has(name)) { if (packages.get(name).version !== manifest.version) throw Error('Conflicting production dependency versions: ' + name); return; }
  packages.set(name, { version: manifest.version, source: relative(root, directory).replaceAll('\\', '/') });
  const destination = resolve(app, 'node_modules', name); await mkdir(destination, { recursive: true });
  if (name.startsWith('@everyonecode/')) {
    await cp(resolve(directory, 'package.json'), resolve(destination, 'package.json'));
    await cp(resolve(directory, 'dist'), resolve(destination, 'dist'), { recursive: true });
  } else {
    await cp(directory, destination, { recursive: true, filter: p => !['node_modules', '.git', 'test', 'tests', 'docs'].includes(p.split(/[\\/]/).at(-1)) });
  }
  for (const dep of Object.keys(manifest.dependencies ?? {})) await dependency(dep, directory);
}
for (const name of Object.keys(desktop.dependencies)) await dependency(name, desktopPath);
// The existing adapters resolve resources relative to their installed package.
// Preserve that layout without deployment symlinks or development path rewrites.
for (const name of ['react-web', 'flutter-app', 'flutter-files.json']) await cp(resolve(root, 'templates', name), resolve(app, 'node_modules/templates', name), { recursive: true, filter: p => !['node_modules', '.dart_tool', 'build', 'ephemeral', '.gradle', '.DS_Store', 'local.properties'].includes(p.split(/[\\/]/).at(-1)) });
for (const name of ['dart', 'android']) await cp(resolve(root, 'tooling', name), resolve(app, 'node_modules/tooling', name), { recursive: true, filter: p => !['node_modules', '.dart_tool', 'build', 'evidence'].includes(p.split(/[\\/]/).at(-1)) });
const fileList = [];
async function tree(path) { for (const d of await readdir(path, { withFileTypes: true })) { const p = join(path, d.name); if (d.isSymbolicLink()) throw Error('Deployment symlink rejected'); if (d.isDirectory()) await tree(p); else fileList.push(relative(stage, p).replaceAll('\\', '/')); } }
await tree(stage);
if (fileList.some(p => /(?:^|\/)\.env(?:$|\.)|(?:^|\/)artifacts\//i.test(p))) throw Error('Private or development content entered package');
await writeFile(resolve(output, 'production-dependencies.json'), JSON.stringify(Object.fromEntries(packages), null, 2));
await writeFile(resolve(output, 'payload-sha256.json'), JSON.stringify(await Promise.all(fileList.map(async path => ({ path, sha256: hash(await readFile(resolve(stage, path))) }))), null, 2));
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
const manifest = { schemaVersion: 1, product: 'EveryoneCode', platform: 'win32-x64', version, channel: 'internal', file, sha256: hash(bytes), bytes: bytes.length, signing: 'unsigned-internal', createdAt: new Date().toISOString() };
await writeFile(resolve(output, 'update.json'), JSON.stringify(manifest, null, 2));
await writeFile(resolve(root, 'artifacts/evidence/T044/latest-package.json'), JSON.stringify({ output, stage, manifest, dependencies: packages.size, files: fileList.length }, null, 2));
console.log(JSON.stringify({ output, manifest, dependencies: packages.size, files: fileList.length }));
