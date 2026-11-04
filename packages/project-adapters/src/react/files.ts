import { open, readdir, lstat, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { fail } from '@everyonecode/contracts';
import { sourcePath } from '../protocol.js';
export const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export function inside(root: string, path: string) { const r = relative(root, path); return !isAbsolute(r) && r !== '..' && !r.startsWith('..\\') && !r.startsWith('../'); }
export const ignored = new Set(['.git', '.everyonecode', 'node_modules', 'dist', 'build', 'coverage', '.next', '.cache', 'Pods', '.dart_tool', '.gradle']);
export async function checkedRoot(path: string) { if (!isAbsolute(path) || (await lstat(path)).isSymbolicLink() || await realpath(path) !== resolve(path)) fail('CONFLICT', '$.root', '源码根不可为链接或已变化路径；重新选择真实目录'); if (!(await lstat(path)).isDirectory()) fail('INVALID_VALUE', '$.root', '选择目录'); return path; }
export async function checkedFile(root: string, path: string) {
  sourcePath.parse(path); if (path === '.') fail('INVALID_VALUE', '$.path', '选择具体源码文件');
  let cursor = root; await checkedRoot(root);
  for (const part of path.split('/')) { cursor = resolve(cursor, part); if (!inside(root, cursor) || (await lstat(cursor)).isSymbolicLink() || !inside(root, await realpath(cursor))) fail('CONFLICT', '$.path', '源码链接越界或目标变化：' + path); }
  return cursor;
}
export async function boundedRead(path: string, max = 1048576) {
  const file = await open(path, 'r'); try { const stat = await file.stat(); if (!stat.isFile() || stat.size > max) fail('LIMIT_EXCEEDED', '$.file', '文件超出读取上限：' + path.slice(-200));
    // Retaining a small subarray of a max-sized allocation pinned 4 MiB per
    // tiny file (20 GiB at 5000 files). Size by the observed file, plus one byte
    // to detect growth without returning silently truncated content.
    const bytes = Buffer.alloc(stat.size + 1); let size = 0;
    while (size < bytes.length) { const r = await file.read(bytes, size, bytes.length - size, null); if (!r.bytesRead) break; size += r.bytesRead; }
    if (size > stat.size) fail('LIMIT_EXCEEDED', '$.file', '文件读取期间增长，拒绝截断结果');
    return bytes.subarray(0, size);
  } finally { await file.close(); }
}
export async function scan(root: string, signal: AbortSignal, progress: (message: string) => void, exclude: (path: string) => boolean = () => false) {
  await checkedRoot(root); const files: { path: string; bytes: Buffer }[] = []; let count = 0; let total = 0;
  async function walk(folder: string, depth: number) {
    if (depth > 30) fail('LIMIT_EXCEEDED', '$.source', '目录深度超过 30；选择更小的源码范围');
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      signal.throwIfAborted(); if (++count > 10000) fail('LIMIT_EXCEEDED', '$.source', '源码目录超过 10000 项；排除依赖/生成目录或选择子应用'); if (ignored.has(entry.name)) continue;
      const absolute = resolve(folder, entry.name); const path = relative(root, absolute).replaceAll('\\', '/'); sourcePath.parse(path);
      if (exclude(path)) continue;
      if (entry.isSymbolicLink()) fail('CONFLICT', '$.source', '分析拒绝符号链接/目录联接：' + path);
      if (entry.isDirectory()) await walk(absolute, depth + 1);
      else if (entry.isFile()) { const bytes = await boundedRead(await checkedFile(root, path), 4 * 1048576); total += bytes.length; if (files.length >= 5000 || total > 32 * 1048576) fail('LIMIT_EXCEEDED', '$.source', '源码超过 5000 文件/32 MiB；选择较小范围'); files.push({ path, bytes }); if (files.length % 25 === 0) progress('已读取 ' + files.length + ' 个源码文件'); }
      else fail('INVALID_VALUE', '$.source', '不支持的特殊文件：' + path);
    }
  }
  await walk(root, 0); return files;
}
export function utf8(bytes: Buffer) { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { fail('INVALID_VALUE', '$.source', '分析文件必须为 UTF-8；原文件保留'); } }
