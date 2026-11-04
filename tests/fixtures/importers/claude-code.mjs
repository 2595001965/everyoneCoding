import { cp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { importerFixture } from '../importers.mjs';
import { ImportCenter, exchangeAdapter } from '../../../packages/importers/core/dist/index.js';
import { claudeCodeAdapter } from '../../../packages/importers/claude-code/dist/index.js';
export const nativeClaude = async (n = 1) => (await readFile(new URL('./claude-code/session-' + n + '.jsonl', import.meta.url), 'utf8')).trimEnd().split('\n').map(JSON.parse);
export async function claudeFixture() {
  const f = await importerFixture();
  for (let n = 1; n <= 2; n++) { const r = await nativeClaude(n); await writeFile(resolve(f.source, r.find(x => x.sessionId).sessionId + '.jsonl'), r.map(x => JSON.stringify(x)).join('\n') + '\n'); }
  await mkdir(resolve(f.source, '.claude/skills/import-memory'), { recursive: true });
  await cp(new URL('./claude-code/installed-skill', import.meta.url), resolve(f.source, '.claude/skills/import-memory'), { recursive: true });
  f.center = new ImportCenter(f.store, [exchangeAdapter, claudeCodeAdapter]); f.file = resolve(f.source, (await nativeClaude())[0].sessionId + '.jsonl');
  return f;
}
