import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { isIgnoredProjectDirectory, isProjectImportFile, projectImportByteLimit, projectImportFileLimit, ValidationError } from '@atlas/contracts';

export class LocalProjectError extends Error {
  constructor(readonly status: 413 | 422, message: string) {
    super(message);
  }
}

function readAbsolutePath(input: unknown): string {
  const path = typeof input === 'object' && input !== null && 'path' in input ? input.path : undefined;
  if (typeof path !== 'string' || path.length > 4096 || /[\x00-\x1f\x7f]/.test(path) || !isAbsolute(path) ||
    (process.platform === 'win32' && (!/^[A-Za-z]:[\\/]/.test(path) || path.slice(2).includes(':')))) {
    throw new ValidationError('path', '请输入本机文件夹的绝对路径');
  }
  const directory = resolve(path);
  if (directory === parse(directory).root) throw new ValidationError('path', '请选择项目文件夹，不能选择整个磁盘');
  return directory;
}

function tooLarge(): LocalProjectError {
  return new LocalProjectError(413, '文件夹内容超过 10,000 个文件或 32 MiB，请选择更小的项目文件夹。');
}

async function readSourceFile(path: string, byteBudget: number, signal: AbortSignal): Promise<string | undefined> {
  const entry = await lstat(path);
  if (!entry.isFile() || entry.nlink > 1 || relative(path, await realpath(path))) return;
  if (entry.size > byteBudget) throw tooLarge();

  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.nlink > 1 || opened.dev !== entry.dev || opened.ino !== entry.ino || relative(path, await realpath(path))) return;
    if (opened.size > byteBudget) throw tooLarge();
    const buffer = Buffer.allocUnsafe(opened.size);
    let offset = 0;
    while (offset < buffer.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return buffer.subarray(0, offset).toString('utf8');
  } finally {
    await file.close();
  }
}

export async function readLocalProject(input: unknown, signal: AbortSignal, observeDirectory?: (absolute: string) => void) {
  const requested = readAbsolutePath(input);
  try {
    if (!(await lstat(requested)).isDirectory()) throw new LocalProjectError(422, '请选择可读取的本机项目文件夹。');
    const root = await realpath(requested);
    if (root === parse(root).root) throw new LocalProjectError(422, '请选择项目文件夹，不能选择整个磁盘。');
    const name = basename(requested);
    const files: { path: string; text: string }[] = [];
    let bytes = Buffer.byteLength(JSON.stringify({ name, files }));
    const directories = [{ absolute: root, prefix: '' }];

    for (const { absolute, prefix } of directories) {
      signal.throwIfAborted();
      if (relative(absolute, await realpath(absolute))) continue;
      observeDirectory?.(absolute); // 先订阅再枚举，扫描过程中发生的更改留给下一轮。
      for await (const entry of await opendir(absolute)) {
        signal.throwIfAborted();
        const child = join(absolute, entry.name);
        const path = `${prefix}${entry.name}`;
        if (entry.isDirectory() && !isIgnoredProjectDirectory(entry.name)) {
          directories.push({ absolute: child, prefix: `${path}/` });
        } else if (entry.isFile() && isProjectImportFile(path)) {
          const text = await readSourceFile(child, projectImportByteLimit - bytes, signal);
          if (text === undefined) continue;
          const file = { path, text };
          bytes += Buffer.byteLength(JSON.stringify(file)) + Number(files.length > 0);
          if (files.length >= projectImportFileLimit || bytes > projectImportByteLimit) throw tooLarge();
          files.push(file);
        }
      }
    }
    if (!files.some(file => !file.path.toLowerCase().endsWith('.json'))) {
      throw new LocalProjectError(422, '此文件夹中没有可分析的 TypeScript 或 JavaScript 源码。');
    }
    return { name, files };
  } catch (error) {
    if (error instanceof LocalProjectError) throw error;
    if (signal.aborted) throw new LocalProjectError(422, '文件夹读取已中止或超时。');
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new LocalProjectError(422, '找不到文件夹或导入期间文件已移动。请检查路径后重试。');
    if (code === 'EACCES' || code === 'EPERM') throw new LocalProjectError(422, '无法读取所选文件夹。请确认文件读取权限。');
    throw error;
  }
}
