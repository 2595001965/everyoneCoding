import { mkdtemp, mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { validateManifest, validateSnapshot } from '@atlas/contracts';
import type { SourceFile } from '@atlas/contracts';
import { FolderIndexError, readFolderProject } from './folder-project.js';
import { GraphIndexer, GraphInputError } from './graph.js';
import { readProject } from './project.js';

export { FolderIndexError };

function indexProject({ buildId, sources, checker, probesFile }: ReturnType<typeof readProject>, allowDuplicateRoutes = false) {
  const graph = new GraphIndexer(buildId, sources, checker, probesFile, allowDuplicateRoutes);
  graph.scan();
  const snapshot = validateSnapshot({
    schemaVersion: 1,
    buildId,
    files: sources.map(source => source.file),
    nodes: graph.nodes,
    edges: graph.edges,
  }, { allowDuplicateRoutes });
  return { snapshot, manifest: validateManifest(graph.manifest) };
}

export function buildIndex(tsconfigPath: string) {
  return indexProject(readProject(tsconfigPath));
}

export function buildFolderIndex(files: readonly Pick<SourceFile, 'path' | 'text'>[], projectId: string) {
  try {
    return indexProject(readFolderProject(files, projectId), true);
  } catch (error) {
    if (error instanceof GraphInputError) throw new FolderIndexError(error.message, { cause: error });
    throw error;
  }
}

export async function writeIndex(tsconfigPath: string, outputDirectory: string) {
  const { snapshot, manifest } = buildIndex(tsconfigPath);
  const root = resolve(outputDirectory);
  const directory = join(root, snapshot.buildId);
  const snapshotPath = join(directory, 'snapshot.json');
  const manifestPath = join(directory, 'manifest.json');
  const snapshotJson = `${JSON.stringify(snapshot, null, 2)}\n`;
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;

  await mkdir(root, { recursive: true });
  const staging = await mkdtemp(join(root, '.build-'));
  const snapshotTemp = join(staging, 'snapshot.json');
  const manifestTemp = join(staging, 'manifest.json');
  try {
    await writeFile(snapshotTemp, snapshotJson, 'utf8');
    await writeFile(manifestTemp, manifestJson, 'utf8');
    try {
      await rename(staging, directory);
    } catch (cause) {
      const existing = await Promise.allSettled([readFile(snapshotPath, 'utf8'), readFile(manifestPath, 'utf8')]);
      if (existing[0].status !== 'fulfilled' || existing[0].value !== snapshotJson ||
        existing[1].status !== 'fulfilled' || existing[1].value !== manifestJson) {
        throw new Error(`无法发布源码索引 ${directory}`, { cause });
      }
    }
  } finally {
    await Promise.allSettled([unlink(snapshotTemp), unlink(manifestTemp)]);
    await rmdir(staging).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  return { snapshot, manifest, snapshotPath, manifestPath };
}
