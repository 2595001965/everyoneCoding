import { readdir, lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fail } from '@everyonecode/contracts';
import { boundedRead, checkedRoot, checkedFile, inside } from '@everyonecode/project-adapters/react';
import { sourcePath } from '@everyonecode/project-adapters/protocol';
import { decodeZip } from '@everyonecode/import-source';
export type FileEntry = { path: string; bytes: Buffer };
export const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
export const digest = (files: FileEntry[]) => hash(JSON.stringify(files.map(f => [f.path, hash(f.bytes)]).sort((a, b) => a[0]!.localeCompare(b[0]!))));
export function sensitivePath(path: string) { return path.split('/').some(p => /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.ssh|\.aws|\.azure|\.kube|credentials?(?:\..*)?|secrets?(?:\..*)?|key\.properties|local\.properties|google-services\.json|GoogleService-Info\.plist)$/i.test(p) || /\.(?:pem|p12|pfx|key|keystore|jks)$/i.test(p)); }
export function secretContent(bytes: Buffer) { return /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})|\bBearer\s+[A-Za-z0-9._-]{12,}|https?:\/\/[^\s"'<>]*[?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|key|secret|password)=[^&\s"'<>]+|(?:["']?(?:api[_-]?key|password|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key)["']?\s*[:=]\s*["'])(?!["']|\$\{|process\.env|REPLACE|YOUR_|<)[^"'\r\n]{4,}|[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s/@]+@/i.test(bytes.toString('utf8')); }
const caches = /^(?:node_modules|dist|build|coverage|\.next|\.cache|\.dart_tool|\.gradle|Pods|\.idea|\.vscode|\.flutter-plugins(?:-dependencies)?|\.DS_Store)$/i;
export async function collect(root: string, signal: AbortSignal, config: { archive?: boolean; skills?: boolean } = {}) {
  await checkedRoot(root); const files: FileEntry[] = [], excluded: { path: string; reason: string }[] = []; let total = 0, count = 0;
  async function walk(folder: string, prefix: string, depth: number) {
    if (depth > 30) fail('LIMIT_EXCEEDED', '$.files', '目录深度超过 30');
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      signal.throwIfAborted(); if (++count > 10000) fail('LIMIT_EXCEEDED', '$.files', '目录超过 10000 项；选择子项目');
      const path = prefix + entry.name; sourcePath.parse(path);
      if (!config.archive && (entry.name.toLowerCase() === '.git' || entry.name.toLowerCase().startsWith('.everyonecode') || caches.test(entry.name) || !config.skills && /^(?:\.agents|\.dsh|skills)$/i.test(entry.name) || sensitivePath(path))) { excluded.push({ path, reason: sensitivePath(path) ? '敏感凭据路径' : '缓存、产品资料或未选可选内容' }); continue; }
      const absolute = await checkedFile(root, path); const stat = await lstat(absolute);
      if (stat.isSymbolicLink() || stat.nlink > 1 && stat.isFile()) fail('CONFLICT', '$.files.' + path, '拒绝链接/硬链接：' + path);
      if (stat.isDirectory()) await walk(absolute, path + '/', depth + 1);
      else if (stat.isFile()) {
        const bytes = await boundedRead(absolute, 4 * 1048576);
        if (!config.archive && secretContent(bytes)) { excluded.push({ path, reason: '检测到凭据内容；整文件排除，未修改原文件' }); continue; }
        total += bytes.length;
        if (files.length >= 5000 || total > 32 * 1048576) fail('LIMIT_EXCEEDED', '$.files.' + path, '超过 5000 文件/32 MiB');
        files.push({ path, bytes });
      } else fail('CONFLICT', '$.files.' + path, '拒绝特殊文件：' + path);
    }
  }
  await walk(root, '', 0); return { files, excluded };
}
export async function loadSource(path: string, kind: 'directory' | 'zip', signal: AbortSignal) {
  if (kind === 'directory') { const result = (await collect(path, signal, { archive: true })).files; if (result.some(f => f.path === '.everyonecode-transfer-incomplete')) fail('CONFLICT', '$.source', '来源含未完成标记；先核对任务日志，不恢复部分导出'); return result; }
  if ((await lstat(path)).isSymbolicLink() || await realpath(path) !== resolve(path)) fail('CONFLICT', '$.zip', '拒绝 ZIP 链接');
  return decodeZip(await boundedRead(path, 64 * 1048576)).filter(f => !f.directory).map(f => ({ path: f.path, bytes: f.bytes }));
}
export async function writeEntry(root: string, file: FileEntry) {
  sourcePath.parse(file.path); await checkedRoot(root); const destination = resolve(root, file.path);
  if (!inside(root, destination)) fail('CONFLICT', '$.path', '导出路径越界：' + file.path);
  await mkdir(dirname(destination), { recursive: true }); await checkedRoot(dirname(destination));
  const handle = await open(destination, 'wx'); try { await handle.writeFile(file.bytes); await handle.sync(); } finally { await handle.close(); }
}
// Standard uncompressed ZIP, UTF-8 names, CRC32. Readable by .NET/Explorer/unzip.
function crc32(bytes: Buffer) { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }
export function encodeZip(files: FileEntry[]) {
  const parts: Buffer[] = [], central: Buffer[] = []; let offset = 0;
  for (const file of files) { sourcePath.parse(file.path); const name = Buffer.from(file.path), crc = crc32(file.bytes), local = Buffer.alloc(30), header = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt32LE(crc, 14); local.writeUInt32LE(file.bytes.length, 18); local.writeUInt32LE(file.bytes.length, 22); local.writeUInt16LE(name.length, 26);
    header.writeUInt32LE(0x02014b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(20, 6); header.writeUInt16LE(0x800, 8); header.writeUInt32LE(crc, 16); header.writeUInt32LE(file.bytes.length, 20); header.writeUInt32LE(file.bytes.length, 24); header.writeUInt16LE(name.length, 28); header.writeUInt32LE(offset, 42);
    parts.push(local, name, file.bytes); central.push(header, name); offset += local.length + name.length + file.bytes.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
export async function writeZip(destination: string, files: FileEntry[]) { await writeFile(destination, encodeZip(files), { flag: 'wx' }); }
