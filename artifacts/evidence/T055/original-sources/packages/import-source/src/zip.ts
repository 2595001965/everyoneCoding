import { inflateRawSync } from 'node:zlib';
import { mkdir, writeFile, lstat } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fail } from '@everyonecode/contracts';
import { sourcePath } from '@everyonecode/project-adapters/protocol';
import { checkedRoot, inside } from '@everyonecode/project-adapters/react';
export function crc32(bytes: Buffer) { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }
// PKWARE APPNOTE central directory is authoritative; local headers must agree.
// All entries are validated and decompressed before touching the new destination.
export function decodeZip(bytes: Buffer) {
  if (bytes.length > 64 * 1048576 || bytes.length < 22) fail('LIMIT_EXCEEDED', '$.zip', 'ZIP 超过 64 MiB 或不是完整标准 ZIP');
  let end = -1; for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (bytes.readUInt32LE(i) === 0x06054b50 && i + 22 + bytes.readUInt16LE(i + 20) === bytes.length) { end = i; break; }
  if (end < 0) fail('INVALID_VALUE', '$.zip', 'ZIP 中央目录缺失/截断');
  const count = bytes.readUInt16LE(end + 10); const size = bytes.readUInt32LE(end + 12); const start = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) || bytes.readUInt16LE(end + 8) !== count || count === 0xffff || start === 0xffffffff || count > 5000 || start + size !== end) fail('INVALID_VALUE', '$.zip', '不支持多卷/ZIP64/超限 ZIP；请导出普通单卷 ZIP');
  const result: { path: string; directory: boolean; bytes: Buffer }[] = []; const seen = new Set<string>(); const ranges: { start: number; end: number }[] = []; let at = start; let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) fail('INVALID_VALUE', '$.zip', 'ZIP 中央项损坏');
    const flags = bytes.readUInt16LE(at + 8); const method = bytes.readUInt16LE(at + 10); const crc = bytes.readUInt32LE(at + 16); const compressed = bytes.readUInt32LE(at + 20); const expanded = bytes.readUInt32LE(at + 24); const nameLength = bytes.readUInt16LE(at + 28); const extra = bytes.readUInt16LE(at + 30); const comment = bytes.readUInt16LE(at + 32); const disk = bytes.readUInt16LE(at + 34); const mode = bytes.readUInt32LE(at + 38) >>> 16; const offset = bytes.readUInt32LE(at + 42);
    const next = at + 46 + nameLength + extra + comment; if (next > end || disk || flags & 1 || flags & 0x40 || ![0, 8].includes(method) || expanded > 4 * 1048576 || (total += expanded) > 32 * 1048576) fail('INVALID_VALUE', '$.zip', 'ZIP 加密、压缩方式、体积或中央项不受支持');
    const nameBytes = bytes.subarray(at + 46, at + 46 + nameLength); if (!(flags & 0x800) && nameBytes.some(b => b > 127)) fail('INVALID_VALUE', '$.zip', '非 UTF-8 文件名；重新导出启用 UTF-8 的 ZIP');
    let name: string; try { name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes); } catch { fail('INVALID_VALUE', '$.zip', '无效 UTF-8 ZIP 路径'); }
    const directory = name.endsWith('/'); const path = directory ? name.slice(0, -1) : name; sourcePath.parse(path);
    if (path === '.' || path.split('/').some(p => p.toLowerCase() === '.git') || path.split('/').length > 30 || mode && ![0, 0x4000, 0x8000].includes(mode & 0xf000)) fail('CONFLICT', '$.zip', 'ZIP 路径/链接/特殊文件/.git 元数据不允许：' + path);
    if (seen.has(path.toLowerCase())) fail('CONFLICT', '$.zip', 'ZIP 大小写路径碰撞/重复：' + path); seen.add(path.toLowerCase());
    if (offset + 30 > start || bytes.readUInt32LE(offset) !== 0x04034b50) fail('INVALID_VALUE', '$.zip', 'ZIP 本地头缺失');
    const localName = bytes.readUInt16LE(offset + 26); const localExtra = bytes.readUInt16LE(offset + 28); const dataStart = offset + 30 + localName + localExtra; const dataEnd = dataStart + compressed;
    if (dataEnd > start || bytes.readUInt16LE(offset + 6) !== flags || bytes.readUInt16LE(offset + 8) !== method || !bytes.subarray(offset + 30, offset + 30 + localName).equals(nameBytes) || !(flags & 8) && (bytes.readUInt32LE(offset + 14) !== crc || bytes.readUInt32LE(offset + 18) !== compressed || bytes.readUInt32LE(offset + 22) !== expanded)) fail('INVALID_VALUE', '$.zip', 'ZIP 本地/中央头不一致');
    if (ranges.some(r => offset < r.end && dataEnd > r.start)) fail('CONFLICT', '$.zip', 'ZIP 项数据重叠'); ranges.push({ start: offset, end: dataEnd });
    let content: Buffer; try { content = method === 0 ? Buffer.from(bytes.subarray(dataStart, dataEnd)) : inflateRawSync(bytes.subarray(dataStart, dataEnd), { maxOutputLength: Math.max(1, expanded) }); } catch { fail('INVALID_VALUE', '$.zip', 'ZIP 解压失败/超出声明体积'); }
    if (content.length !== expanded || crc32(content) !== crc || directory && expanded !== 0) fail('INVALID_VALUE', '$.zip', 'ZIP CRC/大小校验失败：' + path);
    result.push({ path, directory, bytes: content }); at = next;
  }
  if (at !== end) fail('INVALID_VALUE', '$.zip', 'ZIP 中央目录长度不一致');
  for (const entry of result) for (let path = dirname(entry.path).replaceAll('\\', '/'); path !== '.'; path = dirname(path).replaceAll('\\', '/')) if (result.some(e => !e.directory && e.path.toLowerCase() === path.toLowerCase())) fail('CONFLICT', '$.zip', 'ZIP 文件与目录碰撞');
  return result;
}
export async function extractZip(bytes: Buffer, root: string, signal: AbortSignal, progress: (message: string) => void) {
  const entries = decodeZip(bytes); await checkedRoot(root);
  for (const entry of entries) {
    signal.throwIfAborted(); const target = resolve(root, entry.path); if (!inside(root, target)) fail('CONFLICT', '$.zip', 'ZIP 路径越界');
    const parent = dirname(target); await mkdir(parent, { recursive: true });
    let cursor = root; for (const part of entry.path.split('/').slice(0, -1)) { cursor = resolve(cursor, part); if ((await lstat(cursor)).isSymbolicLink()) fail('CONFLICT', '$.zip', '目标目录被替换为链接；保留已导入部分并检查目录'); }
    if (entry.directory) await mkdir(target, { recursive: true }); else await writeFile(target, entry.bytes, { flag: 'wx' });
    progress('已解压 ' + entry.path.slice(-500));
  }
}
