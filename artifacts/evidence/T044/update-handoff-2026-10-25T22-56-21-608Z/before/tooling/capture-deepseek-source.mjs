import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { root } from './process.mjs';
const dir = resolve(root, 'artifacts/evidence/T063/official');
const { sha } = JSON.parse(await readFile(resolve(dir, 'commit.json')));
const paths = [
  'packages/session/session-persistence-jsonl/src/format.ts',
  'packages/session/session-persistence-jsonl/src/storage.ts',
  'packages/session/session-persistence-jsonl/src/index.ts',
  'packages/session/session-persistence-jsonl/src/zstd.ts',
  'packages/session/session-persistence-jsonl/tests/jsonl.spec.ts',
  'packages/session/session-format-catalog/src/current.ts',
  'packages/skill/skill-filesystem/src/index.ts',
  'packages/skill/skill/src/index.ts',
  'apps/desktop/src/paths.ts', 'package.json',
  'apps/web/tests/fixtures/deepseek-model-label-1017/session.v4.jsonl',
  'packages/experimental/webworker-runtime/tests/fixtures/vfs-example/home/sessions/--dsh-workspace--/preview-showcase/session.v4.jsonl',
  'packages/util/home-paths/src/index.ts', 'LICENSE',
  'snapshots/sdk/bash-tool/session.v4.jsonl', 'snapshots/acp/cancel/session.v4.jsonl',
  'packages/experimental/webworker-runtime/tests/fixtures/vfs-example/workspace/.agents/skills/preview-tour/SKILL.md'
];
const rows = [];
for (const path of paths) {
  const url = `https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/${sha}/${path}`;
  const dest = resolve(dir, path); await mkdir(dirname(dest), { recursive: true });
  // Native PowerShell uses the system certificate/proxy configuration; keep TLS verification enabled.
  if (!process.argv.includes('--existing')) execFileSync('pwsh', ['-NoProfile', '-File', resolve(root, 'tooling/download-deepseek-source.ps1'), '-SourceUrl', url, '-DestinationPath', dest], { windowsHide: true, timeout: 40000 });
  const bytes = await readFile(dest);
  rows.push({ path, url, sha256: createHash('sha256').update(bytes).digest('hex') });
}
await writeFile(resolve(dir, 'sources.json'), JSON.stringify(rows, null, 2));
console.log(JSON.stringify({ commit: sha, sources: rows.length }));
