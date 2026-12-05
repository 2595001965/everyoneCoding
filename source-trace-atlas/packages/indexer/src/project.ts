import { createHash } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { SourceFile } from '@atlas/contracts';

export const indexerVersion = '3';
export const installedProbesFile = fileURLToPath(import.meta.resolve('@atlas/probes'));

export interface ProjectSource {
  ast: ts.SourceFile;
  file: SourceFile;
}

function slashPath(path: string): string {
  return path.split(sep).join('/');
}

export function stableId(prefix: string, ...parts: (string | number | boolean)[]): string {
  const digest = createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
  return `${prefix}-${digest}`;
}

function stableOptions(value: unknown, projectDirectory: string): unknown {
  if (Array.isArray(value)) return value.map(item => stableOptions(item, projectDirectory));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== 'configFile' && key !== 'configFilePath')
      .sort(([left], [right]) => left < right ? -1 : Number(left > right))
      .map(([key, item]) => [key, stableOptions(item, projectDirectory)]));
  }
  return typeof value === 'string' && isAbsolute(value)
    ? slashPath(relative(projectDirectory, value))
    : value;
}

function requireNoDiagnostics(diagnostics: readonly ts.Diagnostic[], projectDirectory: string): void {
  if (diagnostics.length === 0) return;
  const message = ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => name,
    getCurrentDirectory: () => projectDirectory,
    getNewLine: () => '\n',
  }).trimEnd();
  throw new Error(`无法解析 TypeScript 项目\n${message}`);
}

export function readProject(tsconfigPath: string) {
  const configPath = resolve(tsconfigPath);
  const projectDirectory = dirname(configPath);
  const raw = ts.readConfigFile(configPath, ts.sys.readFile);
  if (raw.error) requireNoDiagnostics([raw.error], projectDirectory);

  const config = ts.parseJsonConfigFileContent(raw.config, ts.sys, projectDirectory, undefined, configPath);
  requireNoDiagnostics(config.errors, projectDirectory);
  const program = ts.createProgram({
    rootNames: config.fileNames,
    options: { ...config.options, noEmit: true },
    projectReferences: config.projectReferences,
  });
  requireNoDiagnostics(program.getOptionsDiagnostics(), projectDirectory);

  const sources: ProjectSource[] = [];
  for (const ast of program.getSourceFiles()) {
    const nativePath = relative(projectDirectory, ast.fileName);
    if (ast.isDeclarationFile || program.isSourceFileFromExternalLibrary(ast) || isAbsolute(nativePath)) continue;
    const path = slashPath(nativePath);
    if (path.startsWith('../') || path.split('/').includes('node_modules')) continue;
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)) continue;
    requireNoDiagnostics(program.getSyntacticDiagnostics(ast), projectDirectory);
    sources.push({ ast, file: { fileId: stableId('file', path), path, text: ast.text } });
  }
  sources.sort((left, right) => left.file.path < right.file.path ? -1 : Number(left.file.path > right.file.path));

  const fingerprint = JSON.stringify({
    indexerVersion,
    compilerVersion: ts.version,
    compilerOptions: stableOptions(config.options, projectDirectory),
    sources: sources.map(({ file }) => [file.path, file.text]),
  });
  const buildId = `build-${createHash('sha256').update(fingerprint).digest('hex')}`;
  return { buildId, sources, checker: program.getTypeChecker(), probesFile: installedProbesFile };
}
