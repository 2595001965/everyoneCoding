import { cp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { importerFixture } from '../importers.mjs';
import { ImportCenter, exchangeAdapter } from '../../../packages/importers/core/dist/index.js';
import { codexAdapter } from '../../../packages/importers/codex/dist/index.js';
export const nativeRollout = async (number = 2) => (await readFile(new URL('./codex/rollout-' + number + '.jsonl', import.meta.url), 'utf8')).trimEnd().split('\n').map(JSON.parse);
export async function codexFixture() {
  const f = await importerFixture();
  for (const file of ['rollout-1.jsonl', 'rollout-2.jsonl', 'skill-installer']) await cp(new URL('./codex/' + file, import.meta.url), resolve(f.source, file), { recursive: true });
  f.center = new ImportCenter(f.store, [exchangeAdapter, codexAdapter]); f.file = resolve(f.source, 'rollout-2.jsonl');
  return f;
}
