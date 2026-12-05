import { createHash } from 'node:crypto';
import { hasProjectImportExtension, projectImportFileLimit, ValidationError } from '@atlas/contracts';
import type { ProjectBuildSummary, SourceFile } from '@atlas/contracts';

type ImportFile = Pick<SourceFile, 'path' | 'text'>;
export type ProjectMetadata = Pick<ProjectBuildSummary, 'projectId' | 'projectName'>;

const invalidSegment = /[\\/:\x00-\x1f\x7f]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPathSegment(value: string): boolean {
  return value.length > 0 && value !== '.' && value !== '..' && !invalidSegment.test(value);
}

function packageName(text: string | undefined): string {
  if (text === undefined) return '';
  try {
    const manifest: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (isRecord(manifest) && typeof manifest.name === 'string') return manifest.name;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return '';
}

export function readProjectImport(value: unknown): { files: ImportFile[]; project: ProjectMetadata } {
  if (!isRecord(value)) throw new ValidationError('project', '应为包含目录名称和文件的对象');
  const { name, files } = value;
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || !isPathSegment(name)) {
    throw new ValidationError('name', '目录名称无效');
  }
  if (!Array.isArray(files) || files.length === 0 || files.length > projectImportFileLimit) {
    throw new ValidationError('files', `应包含 1 至 ${projectImportFileLimit} 个文件`);
  }

  const paths = new Set<string>();
  const importedFiles = files.map((file: unknown, index): ImportFile => {
    if (!isRecord(file)) throw new ValidationError(`files[${index}]`, '应为包含路径和文本的对象');
    const { path, text } = file;
    if (typeof path !== 'string' || path.length > 4096 || !path.split('/').every(isPathSegment) || !hasProjectImportExtension(path)) {
      throw new ValidationError(`files[${index}].path`, '应为目录内的相对源码或 JSON 文件路径');
    }
    if (paths.has(path)) throw new ValidationError(`files[${index}].path`, '文件路径重复');
    if (typeof text !== 'string') throw new ValidationError(`files[${index}].text`, '应为文件文本');
    paths.add(path);
    return { path, text };
  });

  const manifest = importedFiles.find(file => file.path === 'package.json');
  const digest = createHash('sha256').update(JSON.stringify([name, packageName(manifest?.text)])).digest('hex');
  return { files: importedFiles, project: { projectId: `project-${digest}`, projectName: name } };
}
