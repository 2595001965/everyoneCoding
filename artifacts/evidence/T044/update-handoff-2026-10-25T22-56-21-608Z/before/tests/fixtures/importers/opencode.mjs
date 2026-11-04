import { cp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { importerFixture } from '../importers.mjs';
import { ImportCenter, exchangeAdapter } from '../../../packages/importers/core/dist/index.js';
import { openCodeAdapter } from '../../../packages/importers/opencode/dist/index.js';
export const nativeSample = async () => JSON.parse(await readFile(new URL('./opencode/session.opencode.json', import.meta.url), 'utf8'));
export async function openCodeFixture() {
  const f = await importerFixture();
  await cp(new URL('./opencode/.opencode', import.meta.url), resolve(f.source, '.opencode'), { recursive: true });
  await cp(new URL('./opencode/session.opencode.json', import.meta.url), resolve(f.source, 'session.opencode.json'));
  f.center = new ImportCenter(f.store, [exchangeAdapter, openCodeAdapter]);
  f.file = resolve(f.source, 'session.opencode.json');
  return f;
}
