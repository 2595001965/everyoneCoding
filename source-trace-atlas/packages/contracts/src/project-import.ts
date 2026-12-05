export const projectImportFileLimit = 10_000;
export const projectImportByteLimit = 32 * 1024 * 1024;

const ignoredDirectories = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);
const projectFileExtension = /\.(?:[cm]?[jt]s|[jt]sx|json)$/i;

export function isIgnoredProjectDirectory(name: string): boolean {
  return name.startsWith('.') || ignoredDirectories.has(name.toLowerCase());
}

export function hasProjectImportExtension(path: string): boolean {
  return projectFileExtension.test(path);
}

export function isProjectImportFile(path: string): boolean {
  const segments = path.split('/');
  const filename = segments.pop() ?? '';
  return !filename.startsWith('.') && hasProjectImportExtension(filename) &&
    !segments.some(isIgnoredProjectDirectory);
}
