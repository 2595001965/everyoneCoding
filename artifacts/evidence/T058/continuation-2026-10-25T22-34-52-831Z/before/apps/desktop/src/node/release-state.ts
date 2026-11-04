import { mkdir, readFile, rename, open, lstat, realpath, copyFile, unlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { redactLog } from '@everyonecode/runtime/redact';
import { updateManifestSchema, type UpdateManifest } from './release-protocol.js';

export async function durableJson(path: string, data: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + '.' + randomUUID() + '.tmp';
  const file = await open(tmp, 'wx', 0o600);
  try { await file.writeFile(JSON.stringify(data, null, 2) + '\n'); await file.sync(); } finally { await file.close(); }
  await rename(tmp, path);
}
export async function sha256(path: string) {
  const h = createHash('sha256'); for await (const b of createReadStream(path)) h.update(b); return h.digest('hex');
}
export function redactDiagnostic(value: unknown): unknown {
  if (typeof value === 'string') return redactLog(value).replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[REDACTED]');
  if (Array.isArray(value)) return value.map(redactDiagnostic);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /secret|password|token|authorization|cookie|credential|api.?key/i.test(k) ? '[REDACTED]' : redactDiagnostic(v)]));
  return value;
}
type Session = { schemaVersion: number; version: string; startedAt: string; clean: boolean; stoppedAt?: string; backupVersion?: string };
export class ReleaseState {
  previous?: Session;
  interrupted = false;
  readonly current: Session;
  #events: { at: string; code: string }[] = [];
  #queue = Promise.resolve();
  constructor(readonly directory: string, readonly version: string) { this.current = { schemaVersion: 1, version, startedAt: new Date().toISOString(), clean: false }; }
  async start() {
    try {
      const events = JSON.parse(await readFile(resolve(this.directory, 'events.json'), 'utf8'));
      if (Array.isArray(events) && events.length <= 200 && events.every(e => typeof e.at === 'string' && typeof e.code === 'string' && /^[a-z0-9-]{1,80}$/.test(e.code))) this.#events = events.map(e => ({ at: e.at, code: e.code }));
    } catch { /* a missing diagnostic log never changes committed product data */ }
    try {
      const value = JSON.parse(await readFile(resolve(this.directory, 'session.json'), 'utf8'));
      if (value.schemaVersion !== 1 || typeof value.clean !== 'boolean' || typeof value.version !== 'string' || value.version.length > 40 || typeof value.startedAt !== 'string' || value.startedAt.length > 60 || value.backupVersion && (typeof value.backupVersion !== 'string' || value.backupVersion.length > 40)) throw Error('Invalid session');
      this.previous = value; this.interrupted = !value.clean;
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { this.interrupted = true; this.current.backupVersion = 'unknown-previous-version'; } }
    if (this.previous?.backupVersion) this.current.backupVersion = this.previous.backupVersion;
    else if (this.previous && this.previous.version !== this.version) this.current.backupVersion = this.previous.version;
    await durableJson(resolve(this.directory, 'session.json'), this.current);
    await this.event(this.interrupted ? 'unclean-start-recovered' : 'start');
  }
  event(code: string) {
    if (!/^[a-z0-9-]{1,80}$/.test(code)) throw Error('Invalid diagnostic event');
    this.#events.push({ at: new Date().toISOString(), code }); this.#events = this.#events.slice(-200);
    this.#queue = this.#queue.catch(() => {}).then(() => durableJson(resolve(this.directory, 'events.json'), this.#events));
    return this.#queue;
  }
  async clean() { await this.event('clean-shutdown'); await durableJson(resolve(this.directory, 'session.json'), { ...this.current, clean: true, stoppedAt: new Date().toISOString() }); }
  async backupComplete() { delete this.current.backupVersion; await durableJson(resolve(this.directory, 'session.json'), this.current); await this.event('version-backup-complete'); }
  diagnostics() { return { schemaVersion: 1, previousInterrupted: this.interrupted, version: this.version, startedAt: this.current.startedAt, events: this.#events }; }
}
export function newerVersion(next: string, current: string) {
  const parse = (v: string) => { if (!/^\d+\.\d+\.\d+$/.test(v)) throw Error('更新版本必须为 major.minor.patch'); return v.split('.').map(Number); };
  const n = parse(next), c = parse(current);
  for (let i = 0; i < 3; i++) if (n[i] !== c[i]) return n[i]! > c[i]!;
  return false;
}
async function regular(path: string, limit: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > limit || resolve(await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) throw Error('更新文件必须是普通文件，不能使用链接或超限文件');
  return stat;
}
export async function stageUpdate(manifestPath: string, current: string, cache: string): Promise<{ manifest: UpdateManifest; executable: string }> {
  await regular(manifestPath, 16000);
  const manifest = updateManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  if (!newerVersion(manifest.version, current)) throw Error('更新版本不高于当前版本；回退需使用兼容版本和备份流程');
  if (basename(manifest.file) !== manifest.file || !/^EveryoneCode-[\d.]+-setup\.exe$/.test(manifest.file) || !/^[a-f0-9]{64}$/.test(manifest.sha256) || !Number.isFinite(Date.parse(manifest.createdAt))) throw Error('更新清单文件名、时间或摘要无效');
  const source = resolve(dirname(manifestPath), manifest.file);
  const stat = await regular(source, 1500000000);
  if (stat.size !== manifest.bytes || await sha256(source) !== manifest.sha256) throw Error('安装包大小或 SHA256 不匹配；保留当前版本并重新取得完整包');
  const header = await open(source, 'r');
  try { const b = Buffer.alloc(2); await header.read(b, 0, 2, 0); if (b.toString() !== 'MZ') throw Error('安装包不是 Windows 可执行文件'); } finally { await header.close(); }
  await mkdir(cache, { recursive: true });
  const executable = resolve(cache, randomUUID() + '.exe');
  await copyFile(source, executable, 1);
  if (await sha256(executable) !== manifest.sha256) { await unlink(executable); throw Error('复制后的更新包校验失败；当前版本保留'); }
  await durableJson(executable + '.json', manifest);
  return { manifest, executable };
}
