import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { SourceFile } from '@atlas/contracts';
import { indexerVersion, installedProbesFile, stableId } from './project.js';
import type { ProjectSource } from './project.js';

type FolderFile = Pick<SourceFile, 'path' | 'text'>;

export class FolderIndexError extends Error {}

const root = '/project';
const libraryRoot = '/typescript-lib';
const libraryDirectory = dirname(ts.getDefaultLibFilePath({}));
const fastifyRoot = `${root}/node_modules/fastify`;
const probesScope = `${root}/node_modules/@atlas`;
const probesRoot = `${probesScope}/probes`;
const probesFile = `${probesRoot}/src/index.ts`;
const fastifyManifest = fileURLToPath(import.meta.resolve('fastify/package.json'));
const fastifyDirectory = dirname(fastifyManifest);
const { version: fastifyVersion } = JSON.parse(readFileSync(fastifyManifest, 'utf8')) as { version: string };
const tsconfigPath = `${root}/tsconfig.json`;
const jsconfigPath = `${root}/jsconfig.json`;
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const defaultConfig = {
  compilerOptions: { allowJs: true, jsx: 'preserve', module: 'esnext', moduleResolution: 'bundler' },
};

interface DirectoryEntries {
  files: string[];
  directories: string[];
}

// Use TypeScript's own glob rules for tsconfig include, exclude and files.
const { matchFiles } = ts as typeof ts & {
  matchFiles(
    path: string, extensions: readonly string[], excludes: readonly string[] | undefined,
    includes: readonly string[], caseSensitive: boolean, currentDirectory: string, depth: number | undefined,
    getEntries: (path: string) => DirectoryEntries, realpath: (path: string) => string,
  ): string[];
};

function normalize(path: string): string {
  return posix.resolve(root, path.replaceAll('\\', '/'));
}

class FolderFiles implements ts.ParseConfigHost {
  readonly useCaseSensitiveFileNames = true;
  private readonly files = new Map<string, string>();
  private readonly directories = new Map<string, DirectoryEntries>([[root, { files: [], directories: [] }]]);

  constructor(files: readonly FolderFile[]) {
    for (const { path, text } of files) {
      const absolute = `${root}/${path}`;
      this.files.set(absolute, text.replace(/^\ufeff/, ''));
      this.ensureDirectory(posix.dirname(absolute)).files.push(posix.basename(absolute));
    }
  }

  private ensureDirectory(path: string): DirectoryEntries {
    const existing = this.directories.get(path);
    if (existing) return existing;
    const created = { files: [], directories: [] };
    this.directories.set(path, created);
    this.ensureDirectory(posix.dirname(path)).directories.push(posix.basename(path));
    return created;
  }

  private installedFile(path: string): string | undefined {
    if (path === probesFile) return installedProbesFile;
    if (path === `${probesRoot}/package.json`) return join(dirname(installedProbesFile), '..', 'package.json');
    const name = posix.basename(path);
    const directory = posix.dirname(path);
    if (directory === libraryRoot && /^lib(?:\.[a-z0-9.]+)?\.d\.ts$/.test(name)) return join(libraryDirectory, name);
    if (directory === fastifyRoot && (name === 'package.json' || name === 'fastify.d.ts')) return join(fastifyDirectory, name);
    if (directory === `${fastifyRoot}/types` && /^[a-z0-9-]+\.d\.ts$/.test(name)) return join(fastifyDirectory, 'types', name);
  }

  fileExists = (path: string): boolean => {
    const absolute = normalize(path);
    const installed = this.installedFile(absolute);
    return this.files.has(absolute) || (installed !== undefined && ts.sys.fileExists(installed));
  };

  readFile = (path: string): string | undefined => {
    const absolute = normalize(path);
    const installed = this.installedFile(absolute);
    return this.files.get(absolute) ?? (installed ? ts.sys.readFile(installed) : undefined);
  };

  readDirectory: ts.ParseConfigHost['readDirectory'] = (path, extensions, excludes, includes, depth) =>
    matchFiles(path, extensions, excludes, includes, true, root, depth,
      directory => this.directories.get(normalize(directory)) ?? { files: [], directories: [] }, normalize);

  compilerHost(): ts.CompilerHost {
    return {
      fileExists: this.fileExists,
      readFile: this.readFile,
      getSourceFile: (name, languageVersion) => {
        const text = this.readFile(name);
        return text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
      },
      getDefaultLibFileName: options => `${libraryRoot}/${ts.getDefaultLibFileName(options)}`,
      getDefaultLibLocation: () => libraryRoot,
      getCurrentDirectory: () => root,
      getCanonicalFileName: normalize,
      getNewLine: () => '\n',
      useCaseSensitiveFileNames: () => true,
      directoryExists: path => {
        const absolute = normalize(path);
        return absolute === '/' || absolute === libraryRoot || absolute === `${root}/node_modules` ||
          absolute === fastifyRoot || absolute === `${fastifyRoot}/types` || absolute === probesScope ||
          absolute === probesRoot || absolute === `${probesRoot}/src` || this.directories.has(absolute);
      },
      getDirectories: path => this.directories.get(normalize(path))?.directories ?? [],
      realpath: normalize,
      writeFile: () => {},
    };
  }
}

function checkDiagnostics(diagnostics: readonly ts.Diagnostic[]): void {
  if (!diagnostics.length) return;
  const message = ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => name,
    getCurrentDirectory: () => root,
    getNewLine: () => '\n',
  }).trimEnd();
  throw new FolderIndexError(`无法分析项目\n${message}`);
}

function readConfigs(folder: FolderFiles): ts.ParsedCommandLine[] {
  const configs = new Map<string, ts.ParsedCommandLine>();

  function readConfig(path: string): void {
    if (configs.has(path)) return;
    const raw = path === tsconfigPath && !folder.fileExists(path) ? { config: defaultConfig } :
      ts.readConfigFile(path, folder.readFile);
    if (raw.error) checkDiagnostics([raw.error]);
    const parsed = ts.parseJsonConfigFileContent(raw.config, folder, posix.dirname(path), undefined, path);
    checkDiagnostics(parsed.errors);
    configs.set(path, parsed);
    for (const reference of parsed.projectReferences ?? []) readConfig(ts.resolveProjectReferencePath(reference));
  }

  const entry = folder.fileExists(tsconfigPath) || !folder.fileExists(jsconfigPath) ? tsconfigPath : jsconfigPath;
  readConfig(entry);
  return [...configs.values()];
}

export function readFolderProject(files: readonly FolderFile[], projectId: string) {
  const folder = new FolderFiles(files);
  const configs = readConfigs(folder);
  const primary = configs.find(config => config.fileNames.length);
  const rootNames = [...new Set(configs.flatMap(config => config.fileNames))].sort();
  const program = ts.createProgram({
    rootNames,
    options: { ...primary?.options, noEmit: true, traceResolution: false },
    host: folder.compilerHost(),
  });
  const sources: ProjectSource[] = [];
  for (const ast of program.getSourceFiles()) {
    const path = posix.relative(root, normalize(ast.fileName));
    if (ast.isDeclarationFile || program.isSourceFileFromExternalLibrary(ast) || path.startsWith('../') || path.split('/').includes('node_modules') || !sourceExtension.test(path)) continue;
    checkDiagnostics(program.getSyntacticDiagnostics(ast));
    sources.push({ ast, file: { fileId: stableId('file', path), path, text: ast.text } });
  }
  sources.sort((left, right) => left.file.path < right.file.path ? -1 : Number(left.file.path > right.file.path));
  if (!sources.length) throw new FolderIndexError('未找到可分析的 TypeScript 或 JavaScript 源文件。');

  const fingerprint = createHash('sha256').update(JSON.stringify(['folder-index-2', indexerVersion, ts.version, fastifyVersion, projectId]));
  for (const { path, text } of [...files].sort((left, right) => left.path < right.path ? -1 : Number(left.path > right.path))) {
    fingerprint.update(JSON.stringify([path, text]));
  }
  return { buildId: `build-${fingerprint.digest('hex')}`, sources, checker: program.getTypeChecker(), probesFile };
}
