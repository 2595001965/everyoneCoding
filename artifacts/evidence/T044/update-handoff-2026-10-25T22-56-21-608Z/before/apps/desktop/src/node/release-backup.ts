import { cp, mkdir, readdir, lstat } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { durableJson, sha256 } from './release-state.js';

// Called only while all product stores and request hosts are stopped, or before
// any of them open on a version transition. This copy stays private on disk.
export async function backupUserData(userData: string, version: string) {
  const target = resolve(userData, 'release/backups', new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID());
  await mkdir(target, { recursive: true });
  let bytes = 0; const files: { path: string; sha256: string }[] = [];
  async function copy(path: string) {
    const rel = relative(userData, path);
    if (isAbsolute(rel) || rel.startsWith('..')) throw Error('备份路径越界');
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || stat.nlink > 1 && stat.isFile()) throw Error('备份拒绝链接文件；保留原资料并核对路径');
    if (stat.isDirectory()) { for (const entry of await readdir(path)) await copy(resolve(path, entry)); return; }
    if (!stat.isFile() || (bytes += stat.size) > 2 * 1024 ** 3 || files.length >= 20000) throw Error('备份超过 2 GiB/20000 文件；先按公开资料导出流程备份');
    if (/\.sqlite$/i.test(path)) {
      const db = new DatabaseSync(path, { readOnly: true });
      try { if (db.prepare('PRAGMA quick_check').get()!.quick_check !== 'ok') throw Error('资料库完整性检查失败；保留原库与日志'); } finally { db.close(); }
    }
    const destination = resolve(target, rel); await mkdir(resolve(destination, '..'), { recursive: true }); await cp(path, destination, { errorOnExist: true, force: false });
    const digest = await sha256(path);
    if (await sha256(destination) !== digest) throw Error('备份字节核对失败；当前资料保留');
    files.push({ path: rel.replaceAll('\\', '/'), sha256: digest });
  }
  for (const name of ['storage', 'workbench', 'agents', 'providers', 'secrets', 'auth']) {
    try { await copy(resolve(userData, name)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  await durableJson(resolve(target, 'backup.json'), { schemaVersion: 1, version, createdAt: new Date().toISOString(), private: true, sourceCodeIncluded: false, files, bytes });
  return target;
}
