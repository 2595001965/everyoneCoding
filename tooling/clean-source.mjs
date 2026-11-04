import { mkdir, mkdtemp, readdir, readFile, writeFile, lstat, realpath, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, relative, dirname, isAbsolute, delimiter } from 'node:path';
import { createHash } from 'node:crypto';

export const cleanDirectories = ['apps', 'packages', 'templates', 'tooling', 'tests', 'docs', '.github'];
export const cleanRootFiles = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'eslint.config.mjs', '.npmrc', '.env.example', '.gitignore', 'README.md'];
const omittedNames = new Set(['node_modules', 'dist', 'build', '.dart_tool', 'artifacts', '.gradle', '.git', 'Pods', 'ephemeral', '.cache', '.idea', '.vscode', '.ssh', '.aws', '.azure', '.codex', '.agents', '.credentials', '.secrets', 'coverage', 'userData', 'backups', 'local.properties', 'Generated.xcconfig', 'flutter_export_environment.sh', '.DS_Store', '.netrc', '.pypirc', 'id_rsa', 'id_ed25519']);
export function omitCleanPath(name) {
  return omittedNames.has(name) || name !== '.env.example' && (name === '.env' || name.startsWith('.env.') || name.endsWith('.env')) || /\.(?:sqlite3?(?:-wal|-shm)?|db|dump|bak|pem|key|p12|pfx|jks|keystore|mobileprovision|tsbuildinfo)$/i.test(name);
}
const hash = value => createHash('sha256').update(value).digest('hex');
const pathEqual = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const inside = (base, path) => { const value = relative(base, path); return !isAbsolute(value) && value !== '..' && !value.startsWith('../') && !value.startsWith('..\\'); };
async function regularDirectory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || !pathEqual(await realpath(path), resolve(path))) throw Error('Clean copy directory is redirected or not a normal directory');
}
export async function createCleanDirectory(sourceRoot, profile = process.env.USERPROFILE) {
  if (process.platform !== 'win32' || !profile || !/^[Cc]:[\\/]/.test(profile) || !isAbsolute(profile) || profile.length > 100) throw Error('Clean verification requires an existing short private C: user-profile directory');
  await regularDirectory(profile); const base = resolve(profile, 'EC-Clean');
  if (inside(sourceRoot, base) || inside(base, sourceRoot)) throw Error('Clean copy must be independent of the source workspace');
  await mkdir(base, { recursive: true }); await regularDirectory(base);
  const destination = await mkdtemp(resolve(base, 'run-')); await regularDirectory(destination);
  if (destination.length > 130 || !inside(base, destination)) throw Error('Clean target path exceeds the isolated short-path boundary');
  return destination;
}
export function checkCleanNpmConfig(source) {
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || /^\s*[#;]/.test(line)) continue;
    const match = /^\s*(registry|strict-peer-dependencies|engine-strict|save-exact)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) throw Error('Clean copy rejects unreviewed npm configuration or credential-bearing configuration');
    if (match[1] === 'registry') { const url = new URL(match[2]); if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /\$|`/.test(match[2])) throw Error('Clean npm registry must be HTTPS without credentials or substitutions'); }
    else if (!['true', 'false'].includes(match[2])) throw Error('Clean npm boolean configuration is invalid');
  }
}
export async function copyCleanSources(sourceRoot, destination, { directories = cleanDirectories, rootFiles = cleanRootFiles } = {}) {
  sourceRoot = resolve(sourceRoot); destination = resolve(destination); await regularDirectory(sourceRoot); await regularDirectory(destination);
  if (inside(sourceRoot, destination) || inside(destination, sourceRoot)) throw Error('Clean destination overlaps the original workspace');
  const copied = [], omitted = [];
  async function file(source, info) {
    const name = relative(sourceRoot, source).replaceAll('\\', '/'), target = resolve(destination, name);
    if (!inside(sourceRoot, source) || !inside(destination, target)) throw Error('Clean source path escapes its boundary');
    if (!info.isFile() || info.isSymbolicLink() || !pathEqual(await realpath(source), source)) throw Error('Clean source file is not regular or is redirected: ' + name);
    const handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); let bytes;
    try {
      const opened = await handle.stat(), current = await lstat(source);
      if (!opened.isFile() || current.isSymbolicLink() || opened.ino !== info.ino || current.ino !== info.ino || current.size !== info.size || current.mtimeMs !== info.mtimeMs) throw Error('Clean source changed before copying: ' + name);
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    if (name === '.npmrc' || name.endsWith('/.npmrc')) checkCleanNpmConfig(bytes.toString('utf8'));
    if (/^-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/m.test(bytes.toString('utf8'))) throw Error('Clean source contains private-key material: ' + name);
    await mkdir(dirname(target), { recursive: true }); await regularDirectory(dirname(target)); await writeFile(target, bytes, { flag: 'wx' });
    const after = await lstat(source); if (after.isSymbolicLink() || after.ino !== info.ino || after.size !== info.size || after.mtimeMs !== info.mtimeMs || hash(await readFile(source)) !== hash(bytes)) throw Error('Clean source changed during copying: ' + name);
    copied.push({ path: name, sha256: hash(bytes) });
  }
  async function visit(source) {
    const info = await lstat(source), name = relative(sourceRoot, source).replaceAll('\\', '/');
    if (info.isSymbolicLink()) throw Error('Clean copy rejects source symlink or junction: ' + name);
    if (info.isDirectory()) { if (!pathEqual(await realpath(source), source)) throw Error('Clean source ancestor is redirected'); for (const entry of (await readdir(source, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) { const child = resolve(source, entry.name); if (omitCleanPath(entry.name)) { omitted.push(relative(sourceRoot, child).replaceAll('\\','/')); continue; } await visit(child); } }
    else await file(source, info);
  }
  for (const path of [...directories, ...rootFiles]) { const source = resolve(sourceRoot, path); if (!inside(sourceRoot, source)) throw Error('Source selection escapes workspace'); await visit(source); }
  return { copied, omitted };
}
export function cleanEnvironment(source, { electronDirectory, sdk = {}, nodeExecutable = process.execPath, pnpm = [], evidenceDirectory } = {}) {
  if (!electronDirectory || !isAbsolute(electronDirectory)) throw Error('A verified Electron directory is required');
  const allowed = ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'ComSpec', 'PATHEXT', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];
  const env = {}; for (const key of allowed) if (typeof source[key] === 'string') env[key] = source[key];
  for (const [key,value] of Object.entries(sdk)) if (['ANDROID_SDK_ROOT','ANDROID_HOME','ANDROID_USER_HOME','ANDROID_EMULATOR_HOME','ANDROID_AVD_HOME','JAVA_HOME','EVERYONECODE_FLUTTER_SDK'].includes(key)) { if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0')) throw Error('Clean SDK configuration must use explicit absolute directories'); env[key] = value; }
  const system = source.SystemRoot ?? 'C:/Windows';
  env.PATH = [...new Set([dirname(nodeExecutable), ...pnpm.filter(path=>isAbsolute(path)).map(path=>dirname(path)), resolve(system,'System32'), resolve(system,'System32/WindowsPowerShell/v1.0')])].join(delimiter);
  env.ELECTRON_OVERRIDE_DIST_PATH = electronDirectory; env.NODE_USE_SYSTEM_CA = '1'; env.NODE_USE_ENV_PROXY = '1'; env.CI = 'true';
  if (evidenceDirectory) env.EVERYONECODE_EVIDENCE_DIR = evidenceDirectory;
  return env;
}
