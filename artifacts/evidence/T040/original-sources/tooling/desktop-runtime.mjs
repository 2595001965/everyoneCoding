import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export const windowsElectronBaseline = Object.freeze({
  version: '44.7.0',
  archiveSha256: 'eee30dc8fa1f5ea95490e59f44e46ea68dd24c6e93d22facf70fe5c2d4c2665c',
  executableSha256: '2529b494f4123f152bce346051f7bd855ef95006424a561953cf17c49a3d1ba8',
});

// Load only the desktop runtime location. Other private .env values are not
// implicitly injected into every test, fixture, SDK or build process.
export function configureDesktopRuntime(root, env = process.env) {
  const envPath = resolve(root, '.env');
  const configured = env.ELECTRON_OVERRIDE_DIST_PATH || (existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')).ELECTRON_OVERRIDE_DIST_PATH : undefined);
  if (!configured) return null;
  if (!isAbsolute(configured)) throw new Error('ELECTRON_OVERRIDE_DIST_PATH must be an absolute directory. Run pnpm setup:desktop-runtime.');
  let directory = resolve(configured);
  const expected = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).devDependencies.electron;
  const versionFile = resolve(directory, 'version');
  if (!existsSync(versionFile) || readFileSync(versionFile, 'utf8').trim().replace(/^v/, '') !== expected) throw new Error(`Electron runtime must match the pinned ${expected}. Run pnpm setup:desktop-runtime.`);
  // Store apps can redirect LOCALAPPDATA into their private package cache.
  // Publish the actual path so an independent Windows terminal can reuse it.
  directory = realpathSync.native(directory);
  const executable = resolve(directory, process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  if (!existsSync(executable)) throw new Error('Configured Electron executable is missing. Run pnpm setup:desktop-runtime.');
  env.ELECTRON_OVERRIDE_DIST_PATH = directory;
  return { directory, executable, version: expected };
}
