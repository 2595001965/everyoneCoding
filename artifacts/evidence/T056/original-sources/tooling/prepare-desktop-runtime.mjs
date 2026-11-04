import { createRequire } from 'node:module';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, mkdir, mkdtemp, realpath } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { windowsElectronBaseline as baseline } from './desktop-runtime.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
async function hash(path) {
  const value = createHash('sha256');
  for await (const chunk of createReadStream(path)) value.update(chunk);
  return value.digest('hex');
}
async function optional(path) {
  try { return await readFile(path, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}
try {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This setup command supports the Windows x64 desktop baseline.');
  const version = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).devDependencies.electron;
  if (version !== baseline.version) throw new Error('The Electron pin changed; verify and update the official runtime checksums before setup.');
  if (!process.env.LOCALAPPDATA) throw new Error('LOCALAPPDATA is unavailable; no runtime or project configuration was changed.');
  const envFile = resolve(root, '.env');
  const originalEnv = await optional(envFile);
  const require = createRequire(import.meta.url);
  const electronRequire = createRequire(require.resolve('electron/package.json'));
  const { downloadArtifact } = electronRequire('@electron/get');
  const archive = await downloadArtifact({ version, artifactName: 'electron', platform: 'win32', arch: 'x64', checksums: electronRequire('./checksums.json') });
  if (await hash(archive) !== baseline.archiveSha256) throw new Error('Official Electron archive SHA256 mismatch; configuration was not changed.');
  const cache = resolve(process.env.LOCALAPPDATA, 'EveryoneCode/Development/Electron');
  await mkdir(cache, { recursive: true });
  const directory = await realpath(await mkdtemp(join(cache, `${version}-win32-x64-`)));
  const { extract } = electronRequire('@electron-internal/extract-zip');
  await extract(archive, { dir: directory });
  const executable = resolve(directory, 'electron.exe');
  if (await hash(executable) !== baseline.executableSha256 || (await readFile(resolve(directory, 'version'), 'utf8')).trim().replace(/^v/, '') !== version) throw new Error('Extracted Electron does not match the pinned runtime; configuration was not changed.');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const probe = spawnSync(executable, ['--version'], { cwd: directory, env, windowsHide: true, shell: false, encoding: 'utf8', timeout: 30000 });
  if (probe.error || probe.status !== 0 || probe.stdout.trim() !== `v${version}`) throw new Error(`Pinned native Electron did not start (exit ${probe.status ?? probe.error?.code}); configuration was not changed. Runtime retained at ${directory}`);
  if (await optional(envFile) !== originalEnv) throw new Error('.env changed during setup; preserving the concurrent edit.');
  const newline = originalEnv.includes('\r\n') ? '\r\n' : '\n';
  const setting = `ELECTRON_OVERRIDE_DIST_PATH=${JSON.stringify(directory.replaceAll('\\', '/'))}`;
  const nextEnv = /^\s*(?:export\s+)?ELECTRON_OVERRIDE_DIST_PATH\s*=/m.test(originalEnv)
    ? originalEnv.replace(/^\s*(?:export\s+)?ELECTRON_OVERRIDE_DIST_PATH\s*=.*$/gm, setting)
    : originalEnv + (originalEnv && !originalEnv.endsWith('\n') ? newline : '') + setting + newline;
  if (originalEnv) await writeFile(resolve(directory, 'project-env-before.txt'), originalEnv, { flag: 'wx', mode: 0o600 });
  await writeFile(envFile, nextEnv, { mode: 0o600 });
  const receipt = { recordedAt: new Date().toISOString(), version, directory, archiveSha256: baseline.archiveSha256, executableSha256: baseline.executableSha256, nativeProbe: { exitCode: probe.status, version: probe.stdout.trim() }, sandboxChanged: false, configuration: '.env: ELECTRON_OVERRIDE_DIST_PATH only', otherEnvironmentValuesPreserved: true };
  await writeFile(resolve(directory, 'everyonecode-runtime.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
