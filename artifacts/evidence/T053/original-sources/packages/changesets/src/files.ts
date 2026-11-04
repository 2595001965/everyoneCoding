import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fail } from '@everyonecode/contracts';
export const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export function target(root: string, path: string): string {
  if (!path || path.includes('\\') || /[:\x00-\x1f]/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /^(?:\.git|node_modules|\.everyonecode|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) fail('INVALID_VALUE', '$.path', '使用合法项目相对路径；不能修改 Git、依赖、产品元数据或设备路径');
  const output = resolve(root, path); const rel = relative(root, output);
  if (isAbsolute(rel) || rel.startsWith('..') || !rel) fail('CONFLICT', '$.path', '文件必须位于已绑定的源码根目录内');
  let current = root;
  if (!existsSync(root) || lstatSync(root).isSymbolicLink() || realpathSync(root) !== root) fail('CONFLICT', '$.root', '源码根目录已变化或为链接；重新绑定');
  for (const part of path.split('/')) { current = resolve(current, part); if (existsSync(current) && (lstatSync(current).isSymbolicLink() || lstatSync(current).isFile() && lstatSync(current).nlink > 1)) fail('CONFLICT', '$.path', '链接或硬链接文件拒绝覆盖；先核对真实路径'); }
  return output;
}
export function read(root: string, path: string): string | null {
  const output = target(root, path);
  try { const stat = lstatSync(output); if (!stat.isFile() || stat.size > 700000) fail('LIMIT_EXCEEDED', '$.path', '每个文件最多 700000 字节，目录不能作文件补丁'); return readFileSync(output).toString('base64'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
export const digest = (encoded: string | null) => encoded === null ? null : hash(Buffer.from(encoded, 'base64'));
export function persist(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true }); const temp = path + '.' + randomUUID() + '.tmp'; const fd = openSync(temp, 'wx');
  try { writeFileSync(fd, content); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temp, path);
}
// Check each replacement immediately before atomic rename. Never recursively delete.
export function replace(root: string, path: string, expected: string | null, replacement: string | null) {
  const output = target(root, path);
  if (read(root, path) !== expected) fail('CONFLICT', '$.files.' + path, '文件已被用户或其他进程修改；保留该文件并重新核对差异');
  if (replacement === null) { if (expected !== null) unlinkSync(output); return; }
  mkdirSync(dirname(output), { recursive: true });
  const temp = output + '.' + randomUUID() + '.ec-tmp'; const fd = openSync(temp, 'wx');
  try { writeFileSync(fd, Buffer.from(replacement, 'base64')); fsyncSync(fd); } finally { closeSync(fd); }
  try { if (read(root, path) !== expected) fail('CONFLICT', '$.files.' + path, '文件在应用期间改变；停止覆盖'); renameSync(temp, output); }
  finally { if (existsSync(temp)) unlinkSync(temp); }
}
