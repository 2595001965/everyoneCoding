import { isIgnoredProjectDirectory, isProjectImportFile, projectImportByteLimit, projectImportFileLimit } from '@atlas/contracts';

interface UploadFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

export interface UploadDirectory {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<UploadDirectory | UploadFileHandle>;
}

export interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?(options: { mode: 'read' }): Promise<UploadDirectory>;
}

export interface UploadCandidate {
  path: string;
  getFile(): File | Promise<File>;
}

export async function* enumerateUpload(directory: UploadDirectory, signal: AbortSignal, prefix = ''): AsyncGenerator<UploadCandidate> {
  for await (const entry of directory.values()) {
    signal.throwIfAborted();
    const path = `${prefix}${entry.name}`;
    if (entry.kind === 'directory') {
      if (!isIgnoredProjectDirectory(entry.name)) yield* enumerateUpload(entry, signal, `${path}/`);
    } else if (isProjectImportFile(path)) {
      yield { path, getFile: () => entry.getFile() };
    }
  }
}

export async function readUpload(candidates: Iterable<UploadCandidate> | AsyncIterable<UploadCandidate>, signal: AbortSignal) {
  const selected: { path: string; file: File }[] = [];
  let bytes = 0;
  let hasSource = false;
  for await (const { path, getFile } of candidates) {
    signal.throwIfAborted();
    if (selected.length === projectImportFileLimit) throw uploadTooLarge();
    const file = await getFile();
    bytes += file.size;
    if (bytes > projectImportByteLimit) throw uploadTooLarge();
    selected.push({ path, file });
    hasSource ||= !path.toLowerCase().endsWith('.json');
  }
  if (!hasSource) throw new Error('此文件夹中没有可分析的 TypeScript 或 JavaScript 源码。');
  const sources: { path: string; text: string }[] = [];
  for (const { path, file } of selected) {
    signal.throwIfAborted();
    sources.push({ path, text: await file.text() });
  }
  return sources;
}

function uploadTooLarge(): Error {
  return new Error('文件夹内容超过 10,000 个文件或 32 MiB，请选择更小的项目文件夹。');
}
