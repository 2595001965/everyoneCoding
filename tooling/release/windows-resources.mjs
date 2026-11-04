import { mkdir, readFile, cp, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createRequire } from 'node:module';
import { root } from '../process.mjs';
import { stageDartBridge } from './dart-bridge.mjs';

export async function stageProductionDependencies(desktopDirectory, appDirectory) {
  const packages = new Map();
  async function dependency(name, parent) {
    const require = createRequire(resolve(parent, 'package.json'));
    let directory = (require.resolve.paths(name) ?? []).map(path => resolve(path, name)).find(path => existsSync(resolve(path, 'package.json')));
    if (!directory) throw Error('Cannot locate production dependency ' + name);
    directory = await realpath(directory);
    const manifest = JSON.parse(await readFile(resolve(directory, 'package.json')));
    if (packages.has(name)) { if (packages.get(name).version !== manifest.version) throw Error('Conflicting production dependency versions: ' + name); return; }
    packages.set(name, { version: manifest.version, source: relative(root, directory).replaceAll('\\', '/') });
    const destination = resolve(appDirectory, 'node_modules', name); await mkdir(destination, { recursive: true });
    if (name.startsWith('@everyonecode/')) {
      await cp(resolve(directory, 'package.json'), resolve(destination, 'package.json'));
      await cp(resolve(directory, 'dist'), resolve(destination, 'dist'), { recursive: true });
      // This is runtime code, not an acceptance fixture or a whole source tree.
      if (name === '@everyonecode/runtime') {
        await mkdir(resolve(destination, 'native'), { recursive: true });
        await cp(resolve(directory, 'native/windows-job.ps1'), resolve(destination, 'native/windows-job.ps1'));
      }
    } else await cp(directory, destination, { recursive: true, filter: path => !['node_modules', '.git', 'test', 'tests', 'docs'].includes(path.split(/[\\/]/).at(-1)) });
    for (const name of Object.keys(manifest.dependencies ?? {})) await dependency(name, directory);
  }
  const desktop = JSON.parse(await readFile(resolve(desktopDirectory, 'package.json')));
  for (const name of Object.keys(desktop.dependencies)) await dependency(name, desktopDirectory);
  return packages;
}

export async function stageSharedResources(appDirectory, evidenceDirectory) {
  for (const name of ['react-web', 'flutter-app', 'flutter-files.json']) await cp(resolve(root, 'templates', name), resolve(appDirectory, 'node_modules/templates', name), { recursive: true,
    filter: path => !['node_modules', '.dart_tool', 'build', 'ephemeral', '.gradle', '.DS_Store', 'local.properties'].includes(path.split(/[\\/]/).at(-1)) });
  const dartBridge = await stageDartBridge(resolve(appDirectory, 'node_modules/tooling/dart'), evidenceDirectory);
  await mkdir(resolve(appDirectory, 'node_modules/tooling/android'), { recursive: true });
  await cp(resolve(root, 'tooling/android/run-tool.ps1'), resolve(appDirectory, 'node_modules/tooling/android/run-tool.ps1'));
  return dartBridge;
}
